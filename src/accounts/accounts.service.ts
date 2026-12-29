import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreateAccountDto } from './dto/create-account.dto';
import { ListAccountsDto } from './dto/list-accounts.dto';
import { MergeAccountDto } from './dto/merge-account.dto';
import { RenameAccountDto } from './dto/rename-account.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { Prisma } from 'generated/prisma/client';
import { TransactionType } from 'generated/prisma/enums';
import { lockActiveAccount } from './lock-active-account';
import { SYSTEM_CATEGORY_KEYS } from 'src/categories/system-categories';

// har account response ki ek hi shakal
const ACCOUNT_LIST_SELECT = {
  id: true,
  accountName: true,
  currencyId: true,
  active: true,
  mergedWith: true,
  currency: { select: { id: true, code: true, name: true, symbol: true } },
} satisfies Prisma.AccountSelect;

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);
  constructor(private readonly prismaService: PrismaService) {}
  // har account ke saath from..to ke darmiyan ka kharcha aur aamdani
  async findAll(userId: string, { from, to }: ListAccountsDto) {
    const [accounts, sums] = await Promise.all([
      this.prismaService.account.findMany({
        where: { userId },
        select: ACCOUNT_LIST_SELECT,
        // active (true) pehle, deactivated/merged (false) aakhir mein;
        // har group ke andar purane accounts pehle
        orderBy: [{ active: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prismaService.transaction.groupBy({
        by: ['accountId', 'type'],
        where: {
          account: { userId },
          time: { gte: from, lt: to },
          // purani merge entries asal kharcha ya aamdani nahi hain. key null wali
          // categories alag se likhi hain, warna SQL unhein bhi nikal deta hai
          category: {
            OR: [
              { key: null },
              { key: { not: SYSTEM_CATEGORY_KEYS.ACCOUNT_MERGE } },
            ],
          },
        },
        _sum: { amount: true },
      }),
    ]);

    const sumOf = (accountId: string, type: TransactionType) =>
      sums.find((s) => s.accountId === accountId && s.type === type)?._sum
        .amount ?? new Prisma.Decimal(0);

    return accounts.map((account) => ({
      ...account,
      spent: sumOf(account.id, 'DEBIT'),
      received: sumOf(account.id, 'CREDIT'),
    }));
  }

  async rename(
    userId: string,
    accountId: string,
    renameAccountDto: RenameAccountDto,
  ) {
    const { accountName } = renameAccountDto;

    const existing = await this.prismaService.account.findUnique({
      where: { id: accountId },
      select: { userId: true, active: true, accountName: true },
    });
    // account na mile ya doosre user ka ho, dono pe 404
    if (!existing || existing.userId !== userId) {
      throw new NotFoundException('Account not found');
    }
    if (!existing.active) {
      throw new BadRequestException('Cannot rename a deactivated account');
    }

    try {
      const account = await this.prismaService.account.update({
        where: { id: accountId },
        data: { accountName },
        select: ACCOUNT_LIST_SELECT,
      });
      return {
        message: `Account "${existing.accountName}" renamed to "${account.accountName}".`,
        account,
      };
    } catch (error) {
      // @@unique([userId, accountName]): isi user ka doosra account is naam se hai
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'You already have an account with this name',
        );
      }
      throw error;
    }
  }

  async create(userId: string, createAccountDto: CreateAccountDto) {
    try {
      const { accountName, currencyId } = createAccountDto;
      const currency = await this.prismaService.currency.findUnique({
        where: { id: currencyId },
        select: { id: true },
      });
      if (!currency) {
        throw new NotFoundException('Currency not found');
      }
      const account = await this.prismaService.account.create({
        data: { userId, accountName, currencyId },
        select: ACCOUNT_LIST_SELECT,
      });
      return account;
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
      this.logger.error('Failed to create account', error as Error);
      throw error; // Nest isko 500 bana dega
    }
  }

  async deactivate(userId: string, accountId: string) {
    const account = await this.prismaService.account.findUnique({
      where: { id: accountId },
      select: { userId: true, active: true },
    });

    // not found aur doosre user ka account — dono pe 404, taake kisi aur ke account ka pata na chale
    if (!account || account.userId !== userId) {
      throw new NotFoundException('Account not found');
    }
    if (!account.active) {
      throw new BadRequestException('Account is already deactivated');
    }
    return await this.prismaService.account.update({
      where: { id: accountId },
      data: { active: false, deactivatedAt: new Date() },
      select: ACCOUNT_LIST_SELECT,
    });
  }

  async merge(userId: string, mergeAccountDto: MergeAccountDto) {
    const { source, target } = mergeAccountDto;

    if (source === target) {
      throw new BadRequestException('Cannot merge an account into itself');
    }

    const accounts = await this.prismaService.account.findMany({
      where: { id: { in: [source, target] } },
      select: {
        id: true,
        userId: true,
        active: true,
        currencyId: true,
        mergedWith: true,
        accountName: true,
      },
    });
    const sourceAccount = accounts.find((a) => a.id === source);
    const targetAccount = accounts.find((a) => a.id === target);

    // ownership check dono accounts pe — doosre user ka account ho to bhi 404
    if (!sourceAccount || sourceAccount.userId !== userId) {
      throw new NotFoundException('Account not found');
    }
    if (!targetAccount || targetAccount.userId !== userId) {
      throw new NotFoundException('Target account not found');
    }

    if (sourceAccount.currencyId !== targetAccount.currencyId) {
      throw new BadRequestException(
        'Both accounts must have the same currency',
      );
    }

    // sourceAccount.mergedWith set hai matlab yeh pehle se kisi mein merge ho chuka hai
    // (targetAccount.mergedFrom isi relation ka doosra side hai)
    if (sourceAccount.mergedWith === target) {
      throw new ConflictException(
        'Account is already merged into this account',
      );
    }
    if (sourceAccount.mergedWith || !sourceAccount.active) {
      throw new BadRequestException('Account is already merged or deactivated');
    }
    if (!targetAccount.active) {
      throw new BadRequestException('Cannot merge into a deactivated account');
    }

    const sourceName = sourceAccount.accountName;
    const targetName = targetAccount.accountName;

    // sab kuch ek DB transaction mein: kuch bhi fail ho to na account band hoga,
    // na transactions apni jagah se hilengi
    const { account, moved } = await this.prismaService.$transaction(
      async (tx) => {
        // source ko pehle band karo, shart ke saath: agar beech mein kisi aur request
        // ne isay merge/deactivate kar diya ho to count 0 aayega. Row ab lock hai, is
        // liye koi nayi transaction neeche wale move se bach kar source mein nahi ja sakti
        const closed = await tx.account.updateMany({
          where: { id: source, userId, active: true, mergedWith: null },
          data: {
            active: false,
            deactivatedAt: new Date(),
            mergedWith: target, // isi se targetAccount.mergedFrom mein yeh account aa jata hai
          },
        });
        if (closed.count === 0) {
          throw new BadRequestException(
            'Account is already merged or deactivated',
          );
        }

        if (!(await lockActiveAccount(tx, target))) {
          throw new BadRequestException(
            'Cannot merge into a deactivated account',
          );
        }

        const moved = await tx.transaction.updateMany({
          where: { accountId: source },
          data: { accountId: target },
        });

        const account = await tx.account.findUniqueOrThrow({
          where: { id: target },
          select: {
            ...ACCOUNT_LIST_SELECT,
            mergedFrom: { select: { id: true, accountName: true } },
          },
        });

        return { account, moved: moved.count };
      },
    );

    const message =
      `"${sourceName}" has been merged into "${targetName}" and deactivated. ` +
      `${moved} transaction(s) moved.`;

    return { message, account };
  }
}
