// System categories jo har environment mein hamesha maujood honi chahiyein.
// Inhein prisma/seed.ts insert karta hai; code inhein `key` se dhoondta hai.
export const SYSTEM_CATEGORY_KEYS = {
  ACCOUNT_MERGE: 'ACCOUNT_MERGE',
  UNCATEGORIZED: 'UNCATEGORIZED',
} as const;

export type SystemCategoryKey =
  (typeof SYSTEM_CATEGORY_KEYS)[keyof typeof SYSTEM_CATEGORY_KEYS];

export const SYSTEM_CATEGORIES: { key: SystemCategoryKey; name: string }[] = [
  { key: SYSTEM_CATEGORY_KEYS.ACCOUNT_MERGE, name: 'Account Merge' },
  { key: SYSTEM_CATEGORY_KEYS.UNCATEGORIZED, name: 'Uncategorized' },
];
