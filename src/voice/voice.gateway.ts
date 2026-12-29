import { v2, type protos } from '@google-cloud/speech';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import { CategoriesService } from 'src/categories/categories.service';
import { ExpenseExtractor, type VoiceExpense } from './expense-extractor';

type EndReason = 'silence' | 'user' | 'max_duration' | 'irrelevant' | 'error';

type Session = {
  /** the live Speech-to-Text stream: audio in, text out */
  stt: ReturnType<v2.SpeechClient['_streamingRecognize']>;
  timeout: NodeJS.Timeout;
  /** finished sentences so far */
  sentences: string[];
  /** how many of them the current expenses cover */
  covered: number;
  expenses: VoiceExpense[];
  /** sentences in a row that had nothing to do with money spent or received */
  irrelevant: number;
  /** the extractions, one after another */
  work: Promise<void>;
  /** set once the audio is over and only the last text is awaited */
  ending?: EndReason;
};

type SocketData = {
  userId: string;
  /** set while the user is recording */
  session?: Session;
};

type VoiceSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;

// The app stops at 30 s; the extra second lets it end its own session first.
const MAX_SESSION_MS = 31_000;
// Unrelated talk this many sentences in a row ends the session.
const MAX_IRRELEVANT = 2;
// Chirp 3 supports Urdu in the `us` and `eu` multi-regions only.
const LOCATION = 'us';

// Any origin may connect: the access token is the check, and no cookies are used.
@WebSocketGateway({ namespace: 'voice', cors: { origin: '*' } })
export class VoiceGateway implements OnGatewayInit, OnGatewayDisconnect {
  private readonly logger = new Logger(VoiceGateway.name);
  private readonly speech = new v2.SpeechClient({
    apiEndpoint: `${LOCATION}-speech.googleapis.com`,
  });

  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly categories: CategoriesService,
    private readonly extractor: ExpenseExtractor,
  ) {}

  // The global AccessTokenGuard only covers HTTP, so check the token here,
  // before the socket is allowed to connect.
  afterInit(server: Server) {
    server.use((socket: VoiceSocket, next) => {
      this.jwtService
        .verifyAsync<{ sub: string }>(String(socket.handshake.auth.token), {
          secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        })
        .then((payload) => {
          socket.data.userId = payload.sub;
          next();
        })
        .catch(() => next(new Error('Unauthorized')));
    });
  }

  @SubscribeMessage('session.start')
  start(@ConnectedSocket() socket: VoiceSocket) {
    if (socket.data.session) return;

    const stt = this.speech._streamingRecognize();
    const session: Session = {
      stt,
      sentences: [],
      covered: 0,
      expenses: [],
      irrelevant: 0,
      work: Promise.resolve(),
      timeout: setTimeout(
        () => this.end(session, 'max_duration'),
        MAX_SESSION_MS,
      ),
    };
    socket.data.session = session;

    const finish = (reason: EndReason) => {
      if (socket.data.session !== session) return;
      clearTimeout(session.timeout);
      socket.data.session = undefined;
      socket.emit('session.ended', { reason });
    };

    stt.on(
      'data',
      ({
        results,
      }: protos.google.cloud.speech.v2.IStreamingRecognizeResponse) => {
        for (const result of results ?? []) {
          const text = result.alternatives?.[0]?.transcript?.trim();
          if (!text) continue;
          socket.emit(
            result.isFinal ? 'transcript.final' : 'transcript.partial',
            { text },
          );
          if (result.isFinal) {
            session.sentences.push(text);
            session.work = session.work.then(() =>
              this.updateExpenses(socket, session),
            );
          }
        }
      },
    );
    // the last sentence may still be with the model
    stt.on('end', () => {
      void session.work.then(() => {
        const missed = session.covered < session.sentences.length;
        finish(missed ? 'error' : (session.ending ?? 'error'));
      });
    });
    // without a listener, a stream error would take the whole server down
    stt.on('error', (error: Error) => {
      if (socket.connected) this.logger.error(error.message);
      finish('error');
    });

    // the first message is the settings, every one after it is audio
    const project = this.config.getOrThrow<string>('GOOGLE_CLOUD_PROJECT');
    stt.write({
      recognizer: `projects/${project}/locations/${LOCATION}/recognizers/_`,
      streamingConfig: {
        config: {
          explicitDecodingConfig: {
            encoding: 'LINEAR16',
            sampleRateHertz: 16000,
            audioChannelCount: 1,
          },
          model: 'chirp_3',
          languageCodes: ['ur-PK'],
        },
        streamingFeatures: {
          interimResults: true,
          // send text soon after each sentence instead of waiting for a long pause
          endpointingSensitivity: 'ENDPOINTING_SENSITIVITY_SHORT',
        },
      },
    });
  }

  /** ~100 ms of 16 kHz, 16-bit mono PCM. */
  @SubscribeMessage('audio.chunk')
  chunk(@ConnectedSocket() socket: VoiceSocket, @MessageBody() chunk: Buffer) {
    const { session } = socket.data;
    if (!session || session.ending || !Buffer.isBuffer(chunk)) return;
    session.stt.write({ audio: chunk });
  }

  @SubscribeMessage('session.stop')
  stop(
    @ConnectedSocket() socket: VoiceSocket,
    @MessageBody() body?: { reason?: string },
  ) {
    // the app runs its own silence and 30 s timers, so it says which it was
    const reason = body?.reason;
    this.end(
      socket.data.session,
      reason === 'silence' || reason === 'max_duration' ? reason : 'user',
    );
  }

  handleDisconnect(socket: VoiceSocket) {
    clearTimeout(socket.data.session?.timeout);
    socket.data.session?.stt.destroy();
  }

  /** Reads the transcript so far and sends the app the full, current list. */
  private async updateExpenses(socket: VoiceSocket, session: Session) {
    const count = session.sentences.length;
    if (!socket.connected || session.covered === count) return;
    try {
      const { relevant, expenses } = await this.extractor.extract(
        session.sentences,
        session.expenses,
        await this.categories.findAll(),
      );
      session.expenses = expenses;
      session.covered = count;
      socket.emit('transactions', expenses);

      session.irrelevant = relevant ? 0 : session.irrelevant + 1;
      if (session.irrelevant >= MAX_IRRELEVANT) this.end(session, 'irrelevant');
    } catch (error) {
      this.logger.error(`Reading expenses failed: ${String(error)}`);
      // the next sentence retries with the whole transcript
    }
  }

  /** No more audio. Google sends the last text, then the stream's `end` fires. */
  private end(session: Session | undefined, reason: EndReason) {
    if (!session || session.ending) return;
    session.ending = reason;
    session.stt.end();
  }
}
