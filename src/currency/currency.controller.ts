import { Controller, Get } from '@nestjs/common';
import { CurrencyService } from './currency.service';

// Currencies sirf seed (prisma/seed.ts) se aati hain; client sirf list padh sakta hai
@Controller('currency')
export class CurrencyController {
  constructor(private readonly currencyService: CurrencyService) {}

  // "New account" sheet ke currency picker ke liye
  @Get()
  async findAll() {
    return await this.currencyService.findAll();
  }
}
