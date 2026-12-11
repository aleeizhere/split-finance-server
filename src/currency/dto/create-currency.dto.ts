import { Transform, TransformFnParams } from 'class-transformer';
import { IsString, MaxLength } from 'class-validator';

const trimUpper = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : (value as unknown);

export class CreateCurrencyDto {
  @Transform(trimUpper)
  @IsString()
  @MaxLength(3)
  code!: string;

  @IsString()
  name!: string;

  @IsString()
  symbol!: string;
}
