import { Transform, TransformFnParams } from 'class-transformer';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

const trimLower = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : (value as unknown);

export class CreateAccountDto {
  @Transform(trimLower)
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  accountName!: string;

  @IsUUID()
  @IsNotEmpty()
  currencyId!: string;
}
