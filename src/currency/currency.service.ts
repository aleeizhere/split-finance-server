import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateCurrencyDto } from './dto/create-currency.dto';
import { Prisma } from 'generated/prisma/client';

@Injectable()
export class CurrencyService {
  constructor(private readonly prismaService: PrismaService) {}
  async create(createCurrencyDto?: CreateCurrencyDto) {
    try {
      const currency = await this.prismaService.currency.create({
        data: {
          code: createCurrencyDto?.code || 'USD',
          name: createCurrencyDto?.name || 'US Dollar',
          symbol: createCurrencyDto?.symbol || '$',
        },
      });
      return currency;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          throw new ConflictException(
            'You already have an account with this name',
          );
        }
        if (error.code === 'P2003') {
          // user token valid hai lekin user DB se delete ho chuka hai
          throw new BadRequestException('Invalid user or currency reference');
        }
      }
      throw error; // Nest isko 500 bana dega
    }
  }
}
