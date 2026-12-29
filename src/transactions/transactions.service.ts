import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/prisma/client';
import type { TransactionType } from 'generated/prisma/enums';
import {
  categoryKeyFromName,
  categoryNameFromKey,
} from 'src/categories/category-key';
import { lockActiveAccount } from 'src/accounts/lock-active-account';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateExpensesDto } from './dto/create-expenses.dto';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { ListTransactionsDto } from './dto/list-transactions.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';

// client ko transaction hamesha isi shakal mein jati hai
const TRANSACTION_SELECT = {
  id: true,
  amount: true,
  type: true,
  description: true,
  time: true,
  // isSystem: client in transactions pe edit/delete nahi dikhata
  category: { select: { id: true, name: true, key: true, isSystem: true } },
} satisfies Prisma.TransactionSelect;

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
        select: TRANSACTION_SELECT,
      }),
      this.prismaService.transaction.count({ where }),
    ]);

    return { items, total, skip, limit };
  }

  async create(userId: string, createTransactionDto: CreateTransactionDto) {
    const { accountId, amount, type, description, time, categoryKey } =
      createTransactionDto;

    const account = await this.findActiveAccount(userId, accountId);

    const result = await this.prismaService.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId);

      // key se category dhoondo, na mile to nayi banao. Yeh bhi isi DB transaction
      // ka hissa hai: aage kuch fail hua to nayi category bhi rollback ho jayegi
      const category = await this.findOrCreateCategory(
        tx,
        categoryKey,
        categoryNameFromKey(categoryKey),
      );

      const transaction = await tx.transaction.create({
        data: {
          accountId,
          amount,
          type,
          description,
          time,
          categoryId: category.id,
        },
        select: TRANSACTION_SELECT,
      });

      return { transaction, categoryName: category.name };
    });

    const code = account.currency.code;
    const action = type === 'DEBIT' ? 'debited from' : 'credited to';
    const message =
      `${code} ${result.transaction.amount.toFixed(2)} ${action} "${account.accountName}" ` +
      `under "${result.categoryName}".`;

    return {
      message,
      transaction: result.transaction,
      account: { id: accountId },
    };
  }

  // voice ke review kiye hue kharche aur aamdani: ya sab save hon, ya koi bhi nahi
  async createExpenses(userId: string, createExpensesDto: CreateExpensesDto) {
    const { accountId, expenses } = createExpensesDto;
    const account = await this.findActiveAccount(userId, accountId);

    await this.prismaService.$transaction(async (tx) => {
      await this.lockAccount(tx, accountId);

      const ids = expenses.flatMap((e) => e.categoryId ?? []);
      const known = await tx.category.count({
        where: { id: { in: ids }, isSystem: false },
      });
      if (known !== new Set(ids).size) {
        throw new BadRequestException('Category not found');
      }

      const data: Prisma.TransactionCreateManyInput[] = [];
      for (const expense of expenses) {
        const {
          type,
          amount,
          description,
          time,
          newCategoryName = '',
        } = expense;
        const categoryId =
          expense.categoryId ??
          (
            await this.findOrCreateCategory(
              tx,
              categoryKeyFromName(newCategoryName),
              newCategoryName,
            )
          ).id;
        data.push({
          accountId,
          amount,
          type,
          description,
          time,
          categoryId,
        });
      }

      await tx.transaction.createMany({ data });
    });

    const total = (type: TransactionType) =>
      expenses
        .filter((e) => e.type === type)
        .reduce((sum, e) => sum.plus(e.amount), new Prisma.Decimal(0))
        .toFixed(2);
    const code = account.currency.code;
    return {
      message:
        `${expenses.length} transaction(s) saved in "${account.accountName}": ` +
        `${code} ${total('DEBIT')} debited, ${code} ${total('CREDIT')} credited.`,
      account: { id: accountId },
    };
  }

  async update(
    userId: string,
    id: string,
    updateTransactionDto: UpdateTransactionDto,
  ) {
    const { accountId } = await this.findEditable(userId, id);
    const { amount, type, description, time, categoryKey } =
      updateTransactionDto;

    return await this.prismaService.$transaction(async (tx) => {
      const category =
        categoryKey === undefined
          ? undefined
          : await this.findOrCreateCategory(
              tx,
              categoryKey,
              categoryNameFromKey(categoryKey),
            );

      // beech mein delete ho chuki ho to count 0 aayega
      const updated = await tx.transaction.updateMany({
        where: { id },
        data: {
          amount,
          type,
          description:
            description === undefined ? undefined : description || null,
          time,
          categoryId: category?.id,
        },
      });
      if (updated.count === 0) throw this.alreadyDeleted();

      const transaction = await tx.transaction.findUniqueOrThrow({
        where: { id },
        select: TRANSACTION_SELECT,
      });

      return {
        message: 'Transaction updated.',
        transaction,
        account: { id: accountId },
      };
    });
  }

  async delete(userId: string, id: string) {
    const { accountId } = await this.findEditable(userId, id);

    // do delete requests ek saath aayein to doosri ko count 0 milega
    const deleted = await this.prismaService.transaction.deleteMany({
      where: { id },
    });
    if (deleted.count === 0) throw this.alreadyDeleted();

    return { message: 'Transaction deleted.', account: { id: accountId } };
  }

  private alreadyDeleted() {
    return new ConflictException(
      'This transaction was just deleted. Refresh and try again',
    );
  }

  // user ki apni, active account wali, non-system transaction
  private async findEditable(userId: string, id: string) {
    const transaction = await this.prismaService.transaction.findUnique({
      where: { id },
      select: {
        accountId: true,
        category: { select: { isSystem: true } },
        account: { select: { userId: true } },
      },
    });
    // transaction na mile ya doosre user ki ho, dono pe 404
    if (!transaction || transaction.account.userId !== userId) {
      throw new NotFoundException('Transaction not found');
    }
    // merge ki purani entries server ne khud likhi thin
    if (transaction.category.isSystem) {
      throw new BadRequestException(
        'Account merge entries cannot be edited or deleted',
      );
    }
    await this.findActiveAccount(userId, transaction.accountId);
    return { accountId: transaction.accountId };
  }

  private async findActiveAccount(userId: string, accountId: string) {
    const account = await this.prismaService.account.findUnique({
      where: { id: accountId },
      select: {
        id: true,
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
      throw this.accountDeactivated();
    }
    return account;
  }

  // findActiveAccount ke baad account merge/deactivate ho gaya ho to yahan pata chalta hai
  private async lockAccount(tx: Prisma.TransactionClient, accountId: string) {
    if (!(await lockActiveAccount(tx, accountId))) {
      throw this.accountDeactivated();
    }
  }

  private accountDeactivated() {
    return new BadRequestException(
      'Cannot change transactions of a deactivated account',
    );
  }

  private async findOrCreateCategory(
    tx: Prisma.TransactionClient,
    key: string,
    name: string,
  ) {
    const category = await tx.category.upsert({
      where: { key },
      update: {},
      create: { key, name, isSystem: false },
      select: { id: true, name: true, isSystem: true },
    });
    // system categories (e.g. ACCOUNT_MERGE) sirf server khud use karta hai
    if (category.isSystem) {
      throw new BadRequestException(`"${key}" is a reserved category key`);
    }
    return category;
  }
}
