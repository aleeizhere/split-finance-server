import { TransformFnParams } from 'class-transformer';

// "food bills" -> "FOOD_BILLS", taake har key ek hi format mein save ho
export const toCategoryKey = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string'
    ? value.trim().toUpperCase().replace(/\s+/g, '_')
    : (value as unknown);

export const CATEGORY_KEY_REGEX = /^[A-Z][A-Z0-9_]*$/;
export const CATEGORY_KEY_MESSAGE =
  'key must start with a letter and contain only letters, numbers and _';
export const CATEGORY_KEY_MAX_LENGTH = 50;

// "FOOD_BILLS" -> "Food Bills" (key se nayi category banate waqt naam)
export const categoryNameFromKey = (key: string): string =>
  key
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');

// "Health & Beauty" -> "HEALTH_BEAUTY" (voice se aane wale naam mein koi bhi nishan ho sakta hai)
export const categoryKeyFromName = (name: string): string =>
  name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
