import { Transform, TransformFnParams } from 'class-transformer';
import {
  IsNotEmpty,
  IsNumber,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

const trimLower = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : (value as unknown);

export class CreateAccountDto {
  @Transform(trimLower)
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  accountName!: string;

  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  startingBalance!: number;

  @IsUUID()
  @IsNotEmpty()
  currencyId!: string;
}
