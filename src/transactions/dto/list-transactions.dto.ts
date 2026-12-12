import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { TransactionType } from 'generated/prisma/enums';

export class ListTransactionsDto {
  @IsUUID()
  accountId!: string;

  // query params string mein aate hain, @Type unhein number bana deta hai
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip: number = 0;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  // na bheja jaye to DEBIT aur CREDIT dono aayengi
  @IsOptional()
  @IsEnum(TransactionType)
  type?: TransactionType;
}
