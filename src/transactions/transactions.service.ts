import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/prisma/client';
import { TransactionType } from 'generated/prisma/enums';
import {
  categoryKeyFromName,
  categoryNameFromKey,
} from 'src/categories/category-key';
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

// balance pe asar: DEBIT minus, CREDIT plus
const signed = (type: TransactionType, amount: Prisma.Decimal) =>
  type === 'DEBIT' ? amount.negated() : amount;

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
      // key se category dhoondo, na mile to nayi banao. Yeh bhi isi DB transaction
      // ka hissa hai: aage kuch fail hua to nayi category bhi rollback ho jayegi
      const category = await this.findOrCreateCategory(
        tx,
        categoryKey,
        categoryNameFromKey(categoryKey),
      );

      const currentBalance = await this.changeBalance(
        tx,
        account,
        type,
        new Prisma.Decimal(amount),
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

  // voice ke review kiye hue kharche: ya sab save hon, ya koi bhi nahi
  async createExpenses(userId: string, createExpensesDto: CreateExpensesDto) {
    const { accountId, expenses } = createExpensesDto;
    const account = await this.findActiveAccount(userId, accountId);
    const total = Prisma.Decimal.sum(...expenses.map((e) => e.amount));

    const currentBalance = await this.prismaService.$transaction(async (tx) => {
      const ids = expenses.flatMap((e) => e.categoryId ?? []);
      const known = await tx.category.count({
        where: { id: { in: ids }, isSystem: false },
      });
      if (known !== new Set(ids).size) {
        throw new BadRequestException('Category not found');
      }

      const data: Prisma.TransactionCreateManyInput[] = [];
      for (const expense of expenses) {
        const { amount, description, time, newCategoryName = '' } = expense;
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
          type: 'DEBIT',
          description,
          time,
          categoryId,
        });
      }

      const balance = await this.changeBalance(tx, account, 'DEBIT', total);
      await tx.transaction.createMany({ data });
      return balance;
    });

    const code = account.currency.code;
    return {
      message:
        `${expenses.length} expense(s) saved, ${code} ${total.toFixed(2)} debited from ` +
        `"${account.accountName}". New balance: ${code} ${currentBalance.toFixed(2)}.`,
      account: { id: accountId, currentBalance },
    };
  }

  async update(
    userId: string,
    id: string,
    updateTransactionDto: UpdateTransactionDto,
  ) {
    const old = await this.findEditable(userId, id);
    const { description, time, categoryKey } = updateTransactionDto;
    const type = updateTransactionDto.type ?? old.type;
    const amount =
      updateTransactionDto.amount === undefined
        ? old.amount
        : new Prisma.Decimal(updateTransactionDto.amount);

    // purana asar hata kar naya lagao: balance sirf farq se badalta hai
    const difference = signed(type, amount).minus(signed(old.type, old.amount));

    return await this.prismaService.$transaction(async (tx) => {
      const category =
        categoryKey === undefined
          ? undefined
          : await this.findOrCreateCategory(
              tx,
              categoryKey,
              categoryNameFromKey(categoryKey),
            );

      // shart mein purani amount/type: agar beech mein kisi aur request ne isay
      // badal ya delete kar diya ho to count 0 aayega aur balance kharab nahi hoga
      const updated = await tx.transaction.updateMany({
        where: { id, amount: old.amount, type: old.type },
        data: {
          amount,
          type,
          description:
            description === undefined ? undefined : description || null,
          time,
          categoryId: category?.id,
        },
      });
      if (updated.count === 0) throw this.changedMeanwhile();

      const currentBalance = await this.applyDifference(
        tx,
        old.account,
        difference,
      );
      const transaction = await tx.transaction.findUniqueOrThrow({
        where: { id },
        select: TRANSACTION_SELECT,
      });

      const code = old.account.currency.code;
      return {
        message: `Transaction updated. New balance: ${code} ${currentBalance.toFixed(2)}.`,
        transaction,
        account: { id: old.account.id, currentBalance },
      };
    });
  }

  async delete(userId: string, id: string) {
    const old = await this.findEditable(userId, id);

    return await this.prismaService.$transaction(async (tx) => {
      // update wali hi shart: do saath aane wali delete requests paisa do baar wapas na karein
      const deleted = await tx.transaction.deleteMany({
        where: { id, amount: old.amount, type: old.type },
      });
      if (deleted.count === 0) throw this.changedMeanwhile();

      const currentBalance = await this.applyDifference(
        tx,
        old.account,
        signed(old.type, old.amount).negated(),
      );

      const code = old.account.currency.code;
      return {
        message: `Transaction deleted. New balance: ${code} ${currentBalance.toFixed(2)}.`,
        account: { id: old.account.id, currentBalance },
      };
    });
  }

  private changedMeanwhile() {
    return new ConflictException(
      'This transaction was just changed or deleted. Refresh and try again',
    );
  }

  // user ki apni, active account wali, non-system transaction
  private async findEditable(userId: string, id: string) {
    const transaction = await this.prismaService.transaction.findUnique({
      where: { id },
      select: {
        accountId: true,
        amount: true,
        type: true,
        category: { select: { isSystem: true } },
        account: { select: { userId: true } },
      },
    });
    // transaction na mile ya doosre user ki ho, dono pe 404
    if (!transaction || transaction.account.userId !== userId) {
      throw new NotFoundException('Transaction not found');
    }
    // merge ki entry badli to doosre account ka hisaab match nahi karega
    if (transaction.category.isSystem) {
      throw new BadRequestException(
        'Account merge entries cannot be edited or deleted',
      );
    }
    const account = await this.findActiveAccount(userId, transaction.accountId);
    return { amount: transaction.amount, type: transaction.type, account };
  }

  // difference 0 ho (sirf note ya category badli) to bhi active check chalta hai
  private async applyDifference(
    tx: Prisma.TransactionClient,
    account: { id: string; userId: string; currency: { code: string } },
    difference: Prisma.Decimal,
  ) {
    return await this.changeBalance(
      tx,
      account,
      difference.isNegative() ? 'DEBIT' : 'CREDIT',
      difference.abs(),
      'This would take the balance below zero',
    );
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
      throw new BadRequestException(
        'Cannot change transactions of a deactivated account',
      );
    }
    return account;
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

  // balance badal kar naya balance wapas deta hai
  private async changeBalance(
    tx: Prisma.TransactionClient,
    account: { id: string; userId: string; currency: { code: string } },
    type: TransactionType,
    amount: Prisma.Decimal,
    insufficientMessage = 'Insufficient balance',
  ) {
    // balance update aur active check ek hi query mein: agar beech mein account
    // deactivate/merge ho gaya ho to count 0 aayega aur kuch save nahi hoga
    // DEBIT pe balance >= amount bhi isi query mein check hota hai, taake do
    // saath aane wali requests mil kar balance negative na kar sakein
    const updated = await tx.account.updateMany({
      where: {
        id: account.id,
        userId: account.userId,
        active: true,
        ...(type === 'DEBIT' && { currentBalance: { gte: amount } }),
      },
      data: {
        currentBalance:
          type === 'DEBIT' ? { decrement: amount } : { increment: amount },
      },
    });
    const current = await tx.account.findUniqueOrThrow({
      where: { id: account.id },
      select: { active: true, currentBalance: true },
    });
    if (updated.count === 0) {
      // update kyun nahi hua, yeh dekh kar sahi error do
      if (!current.active) {
        throw new BadRequestException(
          'Cannot change transactions of a deactivated account',
        );
      }
      const code = account.currency.code;
      throw new BadRequestException(
        `${insufficientMessage}: available ${code} ` +
          `${current.currentBalance.toFixed(2)}, requested ${code} ${amount.toFixed(2)}`,
      );
    }
    return current.currentBalance;
  }
}
