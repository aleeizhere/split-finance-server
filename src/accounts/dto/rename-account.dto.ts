import { PickType } from '@nestjs/mapped-types';
import { CreateAccountDto } from './create-account.dto';

// accountName ki wahi validation aur trim/lowercase jo account create karte waqt hai
export class RenameAccountDto extends PickType(CreateAccountDto, [
  'accountName',
] as const) {}
