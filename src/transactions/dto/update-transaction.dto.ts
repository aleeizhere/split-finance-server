import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateTransactionDto } from './create-transaction.dto';

// sirf jo field bheji jaye wahi badalti hai; khali description note hata deti hai.
// skipNullProperties: false = null pe bhi validation chalti hai (amount: null reject)
export class UpdateTransactionDto extends PartialType(
  OmitType(CreateTransactionDto, ['accountId'] as const),
  { skipNullProperties: false },
) {}
