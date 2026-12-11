import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreateAccountDto } from './dto/create-account.dto';
import { MergeAccountDto } from './dto/merge-account.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { Prisma } from 'generated/prisma/client';

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);
  constructor(private readonly prismaService: PrismaService) {}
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
      const user = await this.prismaService.account.create({
        data: {
          userId,
          accountName,
          currentBalance,
          startingBalance,
          currencyId,
        },
      });
      return user;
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

    // TODO: dono accounts mein transactions record karni hain
    // (targetAccount mein receiving, sourceAccount mein merge transaction)

    // dono updates ek DB transaction mein, taake beech mein fail ho to balance ghalat na ho
    const [, mergedAccount] = await this.prismaService.$transaction([
      this.prismaService.account.update({
        where: { id: source },
        data: {
          active: false,
          deactivatedAt: new Date(),
          mergedWith: target, // isi se targetAccount.mergedFrom mein yeh account aa jata hai
        },
      }),
      this.prismaService.account.update({
        where: { id: target },
        data: { currentBalance: { increment: sourceAccount.currentBalance } },
        include: { mergedFrom: { select: { id: true, accountName: true } } },
      }),
    ]);

    return mergedAccount;
  }
}
