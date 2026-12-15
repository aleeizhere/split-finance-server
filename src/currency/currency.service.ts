import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class CurrencyService {
  constructor(private readonly prismaService: PrismaService) {}

  async findAll() {
    return await this.prismaService.currency.findMany({
      select: { id: true, code: true, name: true, symbol: true },
      orderBy: { code: 'asc' },
    });
  }
}
