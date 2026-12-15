import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreateAccountDto } from './dto/create-account.dto';
import { MergeAccountDto } from './dto/merge-account.dto';
import { RenameAccountDto } from './dto/rename-account.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { Prisma } from 'generated/prisma/client';
import { SYSTEM_CATEGORY_KEYS } from 'src/categories/system-categories';

// GET /accounts aur rename dono ka response ek jaisa rahe
const ACCOUNT_LIST_SELECT = {
  id: true,
  accountName: true,
  currentBalance: true,
  currencyId: true,
  active: true,
  mergedWith: true,
  currency: { select: { id: true, code: true, name: true, symbol: true } },
} satisfies Prisma.AccountSelect;

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);
  constructor(private readonly prismaService: PrismaService) {}
  async findAll(userId: string) {
    return await this.prismaService.account.findMany({
      where: { userId },
      select: ACCOUNT_LIST_SELECT,
      // active (true) pehle, deactivated/merged (false) aakhir mein;
      // har group ke andar purane accounts pehle
      orderBy: [{ active: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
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
      const { accountName, startingBalance, currencyId } = createAccountDto;
      const currency = await this.prismaService.currency.findUnique({
        where: { id: currencyId },
        select: { id: true },
      });
      if (!currency) {
        throw new NotFoundException('Currency not found');
      }
      const currentBalance = startingBalance;
      const account = await this.prismaService.account.create({
        data: {
          userId,
          accountName,
          currentBalance,
          startingBalance,
          currencyId,
        },
        include: {
          currency: {
            select: { id: true, code: true, name: true, symbol: true },
          },
        },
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
      select: { userId: true, active: true, currentBalance: true },
    });

    // not found aur doosre user ka account — dono pe 404, taake kisi aur ke account ka pata na chale
    if (!account || account.userId !== userId) {
      throw new NotFoundException('Account not found');
    }
    if (!account.active) {
      throw new BadRequestException('Account is already deactivated');
    }
    if (!account.currentBalance.isZero()) {
      throw new BadRequestException(
        'Account balance must be 0 before it can be deleted',
      );
    }

    return await this.prismaService.account.update({
      where: { id: accountId },
      data: { active: false, deactivatedAt: new Date() },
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
        currentBalance: true,
        mergedWith: true,
        accountName: true,
        currency: { select: { code: true } },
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

    const code = sourceAccount.currency.code;
    const sourceName = sourceAccount.accountName;
    const targetName = targetAccount.accountName;

    // sab kuch ek DB transaction mein: kuch bhi fail ho to na balance badlega,
    // na account band hoga, na transactions banengi
    const { mergedAccount, movedAmount } =
      await this.prismaService.$transaction(async (tx) => {
        const category = await tx.category.findUnique({
          where: { key: SYSTEM_CATEGORY_KEYS.ACCOUNT_MERGE },
          select: { id: true },
        });
        if (!category) {
          // seed nahi chala: yeh server config ka masla hai, client ka nahi
          this.logger.error(
            `System category ${SYSTEM_CATEGORY_KEYS.ACCOUNT_MERGE} missing, run prisma db seed`,
          );
          throw new InternalServerErrorException(
            'Account merge is unavailable',
          );
        }

        // source ko pehle band karo, shart ke saath: agar beech mein kisi aur request
        // ne isay merge/deactivate kar diya ho to count 0 aayega. Row ab lock hai aur
        // active=false hai, is liye neeche padha gaya balance ab nahi badal sakta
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

        const { currentBalance: amount } = await tx.account.findUniqueOrThrow({
          where: { id: source },
          select: { currentBalance: true },
        });

        const received = await tx.account.updateMany({
          where: { id: target, userId, active: true },
          data: { currentBalance: { increment: amount } },
        });
        if (received.count === 0) {
          throw new BadRequestException(
            'Cannot merge into a deactivated account',
          );
        }

        // zero balance ho to transactions ka koi matlab nahi
        if (!amount.isZero()) {
          // paisa source se nikal kar target mein gaya: source ka balance 0
          await tx.account.update({
            where: { id: source },
            data: { currentBalance: 0 },
          });

          const formatted = `${code} ${amount.toFixed(2)}`;

          await tx.transaction.createMany({
            data: [
              {
                accountId: source,
                categoryId: category.id,
                amount,
                type: 'DEBIT',
                description: `Account merged into "${targetName}": ${formatted} transferred out`,
              },
              {
                accountId: target,
                categoryId: category.id,
                amount,
                type: 'CREDIT',
                description: `Merged from "${sourceName}": ${formatted} received`,
              },
            ],
          });
        }

        const mergedAccount = await tx.account.findUniqueOrThrow({
          where: { id: target },
          include: { mergedFrom: { select: { id: true, accountName: true } } },
        });

        return { mergedAccount, movedAmount: amount };
      });

    const message = movedAmount.isZero()
      ? `"${sourceName}" has been merged into "${targetName}" and deactivated. ` +
        `No balance was transferred. New balance of "${targetName}": ${code} ${mergedAccount.currentBalance.toFixed(2)}.`
      : `"${sourceName}" has been merged into "${targetName}" and deactivated. ` +
        `${code} ${movedAmount.toFixed(2)} was transferred to "${targetName}". ` +
        `New balance of "${targetName}": ${code} ${mergedAccount.currentBalance.toFixed(2)}.`;

    return { message, account: mergedAccount };
  }
}
