import { GoogleGenAI } from '@google/genai';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { TransactionType } from 'generated/prisma/enums';

/** One spoken entry: an expense (DEBIT) or income (CREDIT). */
export type VoiceExpense = {
  tempId: string;
  type: TransactionType;
  /** null when it wasn't said; the app asks for it */
  amount: number | null;
  description: string;
  /** exactly one of categoryId / newCategoryName is set */
  categoryId: string | null;
  newCategoryName: string | null;
  datetime: string;
  datetimeSource: 'explicit_time' | 'explicit_date' | 'default_now';
};

type Category = { id: string; name: string };

/** What the model returns. Ids and dates are worked out in code, not by it. */
type Answer = {
  relevant: boolean;
  entries: {
    id: string;
    kind: 'expense' | 'income';
    amount: number | null;
    description: string;
    category: string;
    date: string | null;
    time: string | null;
  }[];
};

const MODEL = 'gemini-3.5-flash-lite';
const TIMEOUT_MS = 8000;
const KARACHI_OFFSET_MS = 5 * 60 * 60 * 1000;

const answerSchema = {
  type: 'object',
  required: ['relevant', 'entries'],
  properties: {
    relevant: { type: 'boolean' },
    entries: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'id',
          'kind',
          'amount',
          'description',
          'category',
          'date',
          'time',
        ],
        properties: {
          id: { type: 'string' },
          kind: { type: 'string', enum: ['expense', 'income'] },
          amount: { type: ['number', 'null'] },
          description: { type: 'string' },
          category: { type: 'string' },
          date: { type: ['string', 'null'], description: 'YYYY-MM-DD' },
          time: { type: ['string', 'null'], description: 'HH:mm, 24-hour' },
        },
      },
    },
  },
};

const instructions = `You turn speech into a list of expenses and income. The speaker is in Pakistan and mixes Urdu and English. The text comes from speech recognition: it may be in Hindi, Urdu or Latin script, and may contain mistakes.

Return every entry in the whole transcript, not only the newest sentence. You also get your previous list: keep the same id for the same entry, correct it if later words change it, and use a new id (t1, t2, ...) for a new one.

- One entry per thing paid for or amount received. Ignore anything where no money changed hands, like a plan or money still owed.
- kind: "income" when money came to the speaker: received, earned, a refund, a gift, or a friend paying or lending them ("mujhe dost se 3400 receive hue", "salary aayi", "Ali ne paise wapas kiye"). "expense" when the speaker paid, spent, sent or gave money ("Ali ko 500 diye"). Look at who gave and who got it.
- amount: a plain number. "dairh sau" = 150, "dhai sau" = 250, "saadhe teen hazaar" = 3500, "sawa lakh" = 125000. The currency is always rupees, even if the text shows ₹ or $. Use null if no amount was said for that entry. Never guess, and never reuse another entry's amount.
- description: short English, the item plus the shop if it was said, like "Burger from KFC". For income, what it was and who it came from if said, like "Received from friend" or "Salary".
- category: copy a name from the category list only if it really describes the entry. Otherwise give a short new English name. Money from or to a person is not "Salary" or "Food" unless they said so; use something like "Friends & Family".
- date: only if a day was said, otherwise null. These already happened, so "kal" is yesterday, "parson" is two days ago, and a date that would be in the future belongs to last year.
- time: only if a clock time was said, otherwise null. Use the meal or part of day to tell AM from PM: "2:30 lunch" is 14:30.
- relevant: false only if the last sentence has nothing to do with spending or receiving money, or with the entries in the list.`;

@Injectable()
export class ExpenseExtractor {
  private readonly ai: GoogleGenAI;

  constructor(config: ConfigService) {
    this.ai = new GoogleGenAI({
      vertexai: true,
      project: config.getOrThrow<string>('GOOGLE_CLOUD_PROJECT'),
      location: 'global',
    });
  }

  /** Reads the whole transcript again, so later words can fix earlier cards. */
  async extract(
    sentences: string[],
    previous: VoiceExpense[],
    categories: Category[],
  ): Promise<{ relevant: boolean; expenses: VoiceExpense[] }> {
    const now = new Date();
    const day = (daysAgo: number) =>
      new Date(now.getTime() + KARACHI_OFFSET_MS - daysAgo * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const clock = new Date(now.getTime() + KARACHI_OFFSET_MS)
      .toISOString()
      .slice(11, 16);

    const response = await this.ai.models.generateContent({
      model: MODEL,
      contents: JSON.stringify({
        today: day(0),
        timeNow: clock,
        yesterday: day(1),
        twoDaysAgo: day(2),
        categories: categories.map((c) => c.name),
        previousList: previous.map(({ tempId, type, amount, description }) => ({
          id: tempId,
          kind: type === 'CREDIT' ? 'income' : 'expense',
          amount,
          description,
        })),
        transcript: sentences,
      }),
      config: {
        systemInstruction: instructions,
        responseMimeType: 'application/json',
        responseJsonSchema: answerSchema,
        abortSignal: AbortSignal.timeout(TIMEOUT_MS),
      },
    });
    const answer = JSON.parse(response.text ?? '') as Answer;

    const ids = new Set<string>();
    const expenses = answer.entries.map((item): VoiceExpense => {
      // the app keys cards by id, so it has to be unique
      let tempId = item.id;
      for (let n = 1; !tempId || ids.has(tempId); n++) tempId = `t${n}`;
      ids.add(tempId);

      const name = item.category.trim() || 'Other';
      const existing = categories.find(
        (c) => c.name.toLowerCase() === name.toLowerCase(),
      );
      const amount = Math.round((item.amount ?? 0) * 100) / 100;
      return {
        tempId,
        type: item.kind === 'income' ? 'CREDIT' : 'DEBIT',
        amount: amount > 0 ? amount : null,
        description: item.description.trim().slice(0, 100),
        categoryId: existing?.id ?? null,
        newCategoryName: existing ? null : name.slice(0, 50),
        ...resolveWhen(item.date, item.time, day(0), now),
      };
    });
    return { relevant: answer.relevant, expenses };
  }
}

/** The date rules: nothing said is now, only a date is midnight, only a time is today. */
function resolveWhen(
  date: string | null,
  time: string | null,
  today: string,
  now: Date,
): Pick<VoiceExpense, 'datetime' | 'datetimeSource'> {
  const when = new Date(`${date ?? today}T${time ?? '00:00'}:00+05:00`);
  if ((!date && !time) || isNaN(when.getTime())) {
    return { datetime: now.toISOString(), datetimeSource: 'default_now' };
  }
  // a time later than now, with no day said, was yesterday's
  if (!date && when > now) when.setUTCDate(when.getUTCDate() - 1);
  return {
    datetime: when.toISOString(),
    datetimeSource: time ? 'explicit_time' : 'explicit_date',
  };
}
