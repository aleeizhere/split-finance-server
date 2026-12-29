import { Transform, TransformFnParams, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { TransactionType } from 'generated/prisma/enums';
import { CATEGORY_KEY_MAX_LENGTH } from 'src/categories/category-key';

const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : (value as unknown);

// voice ki ek entry: kharcha (DEBIT) ya aamdani (CREDIT)
export class ExpenseDto {
  @IsEnum(TransactionType)
  type!: TransactionType;

  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @IsPositive()
  amount!: number;

  @Transform(trim)
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  description!: string;

  @Type(() => Date)
  @IsDate()
  time!: Date;

  // categoryId ya newCategoryName, dono mein se ek zaroori hai
  @ValidateIf((expense: ExpenseDto) => !expense.newCategoryName)
  @IsUUID()
  categoryId?: string;

  @ValidateIf((expense: ExpenseDto) => !expense.categoryId)
  @Transform(trim)
  @IsString()
  @MaxLength(CATEGORY_KEY_MAX_LENGTH)
  @Matches(/^[A-Za-z]/, {
    message: 'A category name has to start with an English letter',
  })
  newCategoryName?: string;
}

export class CreateExpensesDto {
  @IsUUID()
  accountId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ExpenseDto)
  expenses!: ExpenseDto[];
}
