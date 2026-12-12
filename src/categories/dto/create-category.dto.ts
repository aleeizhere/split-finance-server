import { Transform, TransformFnParams } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : (value as unknown);

// "food bills" -> "FOOD_BILLS", taake har key ek hi format mein save ho
const toKey = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string'
    ? value.trim().toUpperCase().replace(/\s+/g, '_')
    : (value as unknown);

export class CreateCategoryDto {
  @Transform(trim)
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  name!: string;

  @Transform(toKey)
  @IsNotEmpty()
  @IsString()
  @MaxLength(50)
  @Matches(/^[A-Z][A-Z0-9_]*$/, {
    message:
      'key must start with a letter and contain only letters, numbers and _',
  })
  key!: string;
}
