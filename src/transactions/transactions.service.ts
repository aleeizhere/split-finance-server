import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/prisma/client';
import { categoryNameFromKey } from 'src/categories/category-key';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { ListTransactionsDto } from './dto/list-transactions.dto';

@Injectable()
export class TransactionsService {
  constructor(private readonly prismaService: PrismaService) {}

  async findAll(userId: string, listTransactionsDto: ListTransactionsDto) {
    const { accountId, skip, limit, type } = listTransactionsDto;

    // account na mile ya doosre user ka ho, dono pe 404
    const account = await this.prismaService.account.findUnique({
      where: { id: accountId },
      select: { userId: true },
    });
    if (!account || account.userId !== userId) {
      throw new NotFoundException('Account not found');
    }

    const where: Prisma.TransactionWhereInput = {
      accountId,
      ...(type && { type }),
    };

    // items aur total ek saath, taake client ko pata ho aur pages kitne hain
    const [items, total] = await this.prismaService.$transaction([
      this.prismaService.transaction.findMany({
        where,
        orderBy: [{ time: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
        select: {
          id: true,
          amount: true,
          type: true,
          description: true,
          time: true,
          category: { select: { id: true, name: true, key: true } },
        },
      }),
      this.prismaService.transaction.count({ where }),
    ]);

    return { items, total, skip, limit };
  }

  async create(userId: string, createTransactionDto: CreateTransactionDto) {
    const { accountId, amount, type, description, categoryKey } =
      createTransactionDto;

    const account = await this.prismaService.account.findUnique({
      where: { id: accountId },
      select: {
        userId: true,
        active: true,
        accountName: true,
        currency: { select: { code: true } },
      },
    });

    // account na mile ya doosre user ka ho, dono pe 404
    if (!account || account.userId !== userId) {
      throw new NotFoundException('Account not found');
    }
    if (!account.active) {
      throw new BadRequestException(
        'Cannot add a transaction to a deactivated account',
      );
    }

    const result = await this.prismaService.$transaction(async (tx) => {
      // key se category dhoondo, na mile to nayi banao. Yeh bhi isi DB transaction
      // ka hissa hai: aage kuch fail hua to nayi category bhi rollback ho jayegi
      const category = await tx.category.upsert({
        where: { key: categoryKey },
        update: {},
        create: {
          key: categoryKey,
          name: categoryNameFromKey(categoryKey),
          isSystem: false,
        },
        select: { id: true, name: true, isSystem: true },
      });
      // system categories (e.g. ACCOUNT_MERGE) sirf server khud use karta hai
      if (category.isSystem) {
        throw new BadRequestException(
          `"${categoryKey}" is a reserved category key`,
        );
      }

      // balance update aur active check ek hi query mein: agar beech mein account
      // deactivate/merge ho gaya ho to count 0 aayega aur kuch save nahi hoga
      // DEBIT pe balance >= amount bhi isi query mein check hota hai, taake do
      // saath aane wali requests mil kar balance negative na kar sakein
      const updated = await tx.account.updateMany({
        where: {
          id: accountId,
          userId,
          active: true,
          ...(type === 'DEBIT' && { currentBalance: { gte: amount } }),
        },
        data: {
          currentBalance:
            type === 'DEBIT' ? { decrement: amount } : { increment: amount },
        },
      });
      if (updated.count === 0) {
        // update kyun nahi hua, yeh dekh kar sahi error do
        const current = await tx.account.findUniqueOrThrow({
          where: { id: accountId },
          select: { active: true, currentBalance: true },
        });
        if (!current.active) {
          throw new BadRequestException(
            'Cannot add a transaction to a deactivated account',
          );
        }
        throw new BadRequestException(
          `Insufficient balance: available ${account.currency.code} ` +
            `${current.currentBalance.toFixed(2)}, requested ${account.currency.code} ${amount.toFixed(2)}`,
        );
      }

      const transaction = await tx.transaction.create({
        data: {
          accountId,
          amount,
          type,
          description,
          categoryId: category.id,
        },
        select: {
          id: true,
          amount: true,
          type: true,
          description: true,
          time: true,
          category: { select: { id: true, name: true, key: true } },
        },
      });

      const { currentBalance } = await tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { currentBalance: true },
      });

      return { transaction, currentBalance, categoryName: category.name };
    });

    const code = account.currency.code;
    const action = type === 'DEBIT' ? 'debited from' : 'credited to';
    const message =
      `${code} ${result.transaction.amount.toFixed(2)} ${action} "${account.accountName}" ` +
      `under "${result.categoryName}". New balance: ${code} ${result.currentBalance.toFixed(2)}.`;

    return {
      message,
      transaction: result.transaction,
      account: { id: accountId, currentBalance: result.currentBalance },
    };
  }
}
