import { GoogleGenAI } from '@google/genai';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type VoiceExpense = {
  tempId: string;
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
  expenses: {
    id: string;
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
  required: ['relevant', 'expenses'],
  properties: {
    relevant: { type: 'boolean' },
    expenses: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'amount', 'description', 'category', 'date', 'time'],
        properties: {
          id: { type: 'string' },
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

const instructions = `You turn speech into a list of expenses. The speaker is in Pakistan and mixes Urdu and English. The text comes from speech recognition: it may be in Hindi, Urdu or Latin script, and may contain mistakes.

Return every expense in the whole transcript, not only the newest sentence. You also get your previous list: keep the same id for the same expense, correct it if later words change it, and use a new id (t1, t2, ...) for a new one.

- One entry per thing paid for. Ignore money received and anything that isn't an expense.
- amount: a plain number. "dairh sau" = 150, "dhai sau" = 250, "saadhe teen hazaar" = 3500, "sawa lakh" = 125000. The currency is always rupees, even if the text shows ₹ or $. Use null if no amount was said for that expense. Never guess, and never reuse another expense's amount.
- description: short English, the item plus the shop if it was said, like "Burger from KFC".
- category: copy a name from the category list if one fits. Otherwise give a short new English name.
- date: only if a day was said, otherwise null. These are past expenses, so "kal" is yesterday, "parson" is two days ago, and a date that would be in the future belongs to last year.
- time: only if a clock time was said, otherwise null. Use the meal or part of day to tell AM from PM: "2:30 lunch" is 14:30.
- relevant: false only if the last sentence has nothing to do with spending or with the expenses in the list.`;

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
        previousList: previous.map(({ tempId, amount, description }) => ({
          id: tempId,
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
    const expenses = answer.expenses.map((item): VoiceExpense => {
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
