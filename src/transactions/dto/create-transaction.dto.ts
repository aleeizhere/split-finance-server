import { Transform, TransformFnParams } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { TransactionType } from 'generated/prisma/enums';
import {
  CATEGORY_KEY_MAX_LENGTH,
  CATEGORY_KEY_MESSAGE,
  CATEGORY_KEY_REGEX,
} from 'src/categories/category-key';

const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : (value as unknown);

export class CreateTransactionDto {
  @IsUUID()
  accountId!: string;

  // hamesha positive; minus/plus ka faisla `type` karta hai
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @IsPositive()
  amount!: number;

  @IsEnum(TransactionType)
  type!: TransactionType;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  description?: string;

  // key se category dhoondi jati hai; na mile to isi naam se nayi ban jati hai
  @IsNotEmpty()
  @IsString()
  @MaxLength(CATEGORY_KEY_MAX_LENGTH)
  @Matches(CATEGORY_KEY_REGEX, { message: CATEGORY_KEY_MESSAGE })
  categoryKey!: string;
}
