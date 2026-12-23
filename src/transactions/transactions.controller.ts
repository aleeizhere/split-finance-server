import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { Request } from 'express';
import { CreateExpensesDto } from './dto/create-expenses.dto';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { ListTransactionsDto } from './dto/list-transactions.dto';
import { TransactionsService } from './transactions.service';

@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  @Get()
  async findAll(
    @Query() listTransactionsDto: ListTransactionsDto,
    @Req() req: Request,
  ) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.transactionsService.findAll(userId, listTransactionsDto);
  }

  @Post()
  async create(
    @Body() createTransactionDto: CreateTransactionDto,
    @Req() req: Request,
  ) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.transactionsService.create(userId, createTransactionDto);
  }

  // voice capture ke review kiye hue saare kharche ek saath
  @Post('expenses')
  async createExpenses(
    @Body() createExpensesDto: CreateExpensesDto,
    @Req() req: Request,
  ) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.transactionsService.createExpenses(
      userId,
      createExpensesDto,
    );
  }
}
