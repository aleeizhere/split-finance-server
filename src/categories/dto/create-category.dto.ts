import { Transform, TransformFnParams } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import {
  CATEGORY_KEY_MAX_LENGTH,
  CATEGORY_KEY_MESSAGE,
  CATEGORY_KEY_REGEX,
  toCategoryKey,
} from '../category-key';

const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : (value as unknown);

export class CreateCategoryDto {
  @Transform(trim)
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  name!: string;

  @Transform(toCategoryKey)
  @IsNotEmpty()
  @IsString()
  @MaxLength(CATEGORY_KEY_MAX_LENGTH)
  @Matches(CATEGORY_KEY_REGEX, { message: CATEGORY_KEY_MESSAGE })
  key!: string;
}
