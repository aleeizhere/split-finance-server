import { Controller, Get } from '@nestjs/common';
import { Public } from 'src/auth/public.decorator';
import { CurrencyService } from './currency.service';

// Currencies sirf seed (prisma/seed.ts) se aati hain; client sirf list padh sakta hai
@Controller('currency')
export class CurrencyController {
  constructor(private readonly currencyService: CurrencyService) {}

  // "New account" sheet aur signup ke currency picker ke liye. Signup pe user abhi
  // login nahi hota, is liye public
  @Public()
  @Get()
  async findAll() {
    return await this.currencyService.findAll();
  }
}
