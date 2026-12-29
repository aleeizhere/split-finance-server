import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AccountsService } from 'src/accounts/accounts.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { TransactionsService } from 'src/transactions/transactions.service';
import { UsersService } from 'src/users/users.service';

type Type = 'DEBIT' | 'CREDIT';

const DECEMBER = {
  from: new Date('2026-12-01T00:00:00Z'),
  to: new Date('2027-01-01T00:00:00Z'),
};
const IN_DECEMBER = new Date('2026-12-10T12:00:00Z');

describe('accounts and transactions', () => {
  const prisma = new PrismaService();
  const service = new TransactionsService(prisma);
  const accounts = new AccountsService(prisma);
  const users = new UsersService(prisma);
  let currencyId: string;
  let otherCurrencyId: string;
  let userId: string;
  let accountId: string;

  const signUp = (currency: string, email = `${randomUUID()}@example.com`) =>
    users.create({
      email,
      name: 'T',
      password: 'password',
      currencyId: currency,
    });

  beforeAll(async () => {
    await prisma.$connect();
    const pkr = await prisma.currency.create({
      data: { code: 'PKR', name: 'Pakistani Rupee', symbol: 'Rs' },
    });
    const usd = await prisma.currency.create({
      data: { code: 'USD', name: 'US Dollar', symbol: '$' },
    });
    currencyId = pkr.id;
    otherCurrencyId = usd.id;
  });

  afterAll(() => prisma.$disconnect());

  // a new user with the account that signing up gives them
  beforeEach(async () => {
    userId = (await signUp(currencyId)).id;
    accountId = (await accounts.findAll(userId, DECEMBER))[0].id;
  });

  const add = async (
    type: Type,
    amount: number,
    { account = accountId, time = IN_DECEMBER } = {},
  ) => {
    const { transaction } = await service.create(userId, {
      accountId: account,
      type,
      amount,
      time,
      categoryKey: 'FOOD',
    });
    return transaction.id;
  };

  const expectStats = async (
    spent: string,
    received: string,
    id = accountId,
  ) => {
    const list = await accounts.findAll(userId, DECEMBER);
    const account = list.find((a) => a.id === id)!;
    expect(account.spent.toFixed(2)).toBe(spent);
    expect(account.received.toFixed(2)).toBe(received);
  };

  const makeSystemEntry = (id: string, key: string) =>
    prisma.transaction.update({
      where: { id },
      data: {
        category: {
          connectOrCreate: {
            where: { key },
            create: { key, name: 'Merge', isSystem: true },
          },
        },
      },
    });

  const rejections = (results: PromiseSettledResult<unknown>[]) =>
    results.flatMap((r) =>
      r.status === 'rejected' ? [r.reason as unknown] : [],
    );

  describe('signup', () => {
    it('creates one account in the chosen currency', async () => {
      const list = await accounts.findAll(userId, DECEMBER);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        accountName: 'main',
        active: true,
        currency: { code: 'PKR' },
      });
    });

    it('creates no user when the currency does not exist', async () => {
      const email = `${randomUUID()}@example.com`;
      await expect(signUp(randomUUID(), email)).rejects.toThrow(
        BadRequestException,
      );
      expect(await prisma.user.count({ where: { email } })).toBe(0);
    });

    it('still reports an email that is taken', async () => {
      const email = `${randomUUID()}@example.com`;
      await signUp(currencyId, email);
      await expect(signUp(currencyId, email)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('spent and received', () => {
    it('start at zero', () => expectStats('0.00', '0.00'));

    it('add up exactly, with no limit on spending', async () => {
      await add('DEBIT', 0.1);
      await add('DEBIT', 0.2);
      await add('DEBIT', 5000);
      await add('CREDIT', 50.25);
      await expectStats('5000.30', '50.25');
    });

    it('count only the asked period: its start, but not its end', async () => {
      await add('DEBIT', 1, { time: new Date(DECEMBER.from.getTime() - 1) });
      await add('DEBIT', 10, { time: DECEMBER.from });
      await add('DEBIT', 100, { time: DECEMBER.to });
      await expectStats('10.00', '0.00');
    });

    it('keep accounts apart', async () => {
      const other = await accounts.create(userId, {
        accountName: 'travel',
        currencyId: otherCurrencyId,
      });
      await add('DEBIT', 10);
      await add('DEBIT', 20, { account: other.id });
      await expectStats('10.00', '0.00');
      await expectStats('20.00', '0.00', other.id);
    });

    it('follow edits and deletes', async () => {
      const id = await add('DEBIT', 300);
      await service.update(userId, id, { type: 'CREDIT', amount: 50 });
      await expectStats('0.00', '50.00');
      await service.delete(userId, id);
      await expectStats('0.00', '0.00');
    });

    it('include voice expenses and income', async () => {
      await service.createExpenses(userId, {
        accountId,
        expenses: [
          {
            type: 'DEBIT',
            amount: 20,
            description: 'tea',
            time: IN_DECEMBER,
            newCategoryName: 'Food',
          },
          {
            type: 'DEBIT',
            amount: 30,
            description: 'bus',
            time: IN_DECEMBER,
            newCategoryName: 'Travel',
          },
          {
            type: 'CREDIT',
            amount: 3400,
            description: 'Received from friend',
            time: IN_DECEMBER,
            newCategoryName: 'Friends',
          },
        ],
      });
      await expectStats('50.00', '3400.00');
    });

    it('count categories without a key, but not old merge entries', async () => {
      await prisma.transaction.create({
        data: {
          amount: 5,
          type: 'DEBIT',
          time: IN_DECEMBER,
          account: { connect: { id: accountId } },
          category: { create: { name: 'No key' } },
        },
      });
      await makeSystemEntry(await add('DEBIT', 300), 'ACCOUNT_MERGE');
      await expectStats('5.00', '0.00');
    });
  });

  describe('update', () => {
    it('changes only what is sent', async () => {
      const id = await add('DEBIT', 300);
      const time = new Date('2026-12-02T03:04:05Z');
      const { transaction } = await service.update(userId, id, {
        description: 'lunch',
        time,
        categoryKey: 'TRAVEL',
      });
      expect(transaction).toMatchObject({
        type: 'DEBIT',
        description: 'lunch',
        time,
        category: { key: 'TRAVEL' },
      });
      expect(transaction.amount.toFixed(2)).toBe('300.00');
    });
  });

  it('a double delete succeeds once', async () => {
    const id = await add('DEBIT', 300);
    const results = await Promise.allSettled([
      service.delete(userId, id),
      service.delete(userId, id),
    ]);
    // 409 when both read it first, 404 when the second one comes later
    expect(rejections(results)).toHaveLength(1);
    await expectStats('0.00', '0.00');
  });

  describe('merge', () => {
    let target: string;

    beforeEach(async () => {
      const account = await accounts.create(userId, {
        accountName: 'savings',
        currencyId,
      });
      target = account.id;
    });

    it('moves the transactions and closes the source', async () => {
      await add('DEBIT', 10);
      await add('CREDIT', 5);
      await add('DEBIT', 20, { account: target });
      const { account } = await accounts.merge(userId, {
        source: accountId,
        target,
      });

      expect(account.mergedFrom).toEqual([
        { id: accountId, accountName: 'main' },
      ]);
      await expectStats('30.00', '5.00', target);
      await expectStats('0.00', '0.00');
      const page = await service.findAll(userId, {
        accountId: target,
        skip: 0,
        limit: 20,
      });
      expect(page.total).toBe(3);
      const source = await prisma.account.findUniqueOrThrow({
        where: { id: accountId },
      });
      expect(source).toMatchObject({ active: false, mergedWith: target });
    });

    it('works with nothing to move', async () => {
      await accounts.merge(userId, { source: accountId, target });
      await expectStats('0.00', '0.00', target);
    });

    it('refuses another currency, a closed target or a stranger', async () => {
      const foreign = await accounts.create(userId, {
        accountName: 'travel',
        currencyId: otherCurrencyId,
      });
      await add('DEBIT', 10);
      const merge = (to: string, asUser = userId) =>
        accounts.merge(asUser, { source: accountId, target: to });
      await expect(merge(foreign.id)).rejects.toThrow(BadRequestException);
      await expect(merge(target, randomUUID())).rejects.toThrow(
        NotFoundException,
      );
      await accounts.deactivate(userId, target);
      await expect(merge(target)).rejects.toThrow(BadRequestException);
      await expectStats('10.00', '0.00');
    });

    it('never leaves a new transaction behind in the closed account', async () => {
      await Promise.allSettled([
        ...Array.from({ length: 5 }, () => add('DEBIT', 1)),
        accounts.merge(userId, { source: accountId, target }),
        ...Array.from({ length: 5 }, () => add('DEBIT', 1)),
      ]);
      const source = await prisma.account.findUniqueOrThrow({
        where: { id: accountId },
        include: { transactions: true },
      });
      expect(source.active).toBe(false);
      expect(source.transactions).toEqual([]);
    });
  });

  describe('deactivate', () => {
    it('works on an account that has transactions, and keeps them', async () => {
      await add('DEBIT', 300);
      const closed = await accounts.deactivate(userId, accountId);
      expect(closed.active).toBe(false);
      expect(await prisma.transaction.count({ where: { accountId } })).toBe(1);
      await expect(add('DEBIT', 1)).rejects.toThrow(BadRequestException);
    });
  });

  describe('what cannot be changed', () => {
    const expectBothRejected = async (
      asUser: string,
      id: string,
      error: typeof NotFoundException | typeof BadRequestException,
    ) => {
      await expect(service.update(asUser, id, { amount: 1 })).rejects.toThrow(
        error,
      );
      await expect(service.delete(asUser, id)).rejects.toThrow(error);
      const saved = await prisma.transaction.findUniqueOrThrow({
        where: { id },
      });
      expect(saved.amount.toFixed(2)).toBe('300.00');
    };

    it("another user's transaction", async () => {
      const id = await add('DEBIT', 300);
      await expectBothRejected(randomUUID(), id, NotFoundException);
    });

    it('a transaction of a deactivated account', async () => {
      const id = await add('DEBIT', 300);
      await accounts.deactivate(userId, accountId);
      await expectBothRejected(userId, id, BadRequestException);
    });

    it('an account merge entry', async () => {
      const id = await add('CREDIT', 300);
      await makeSystemEntry(id, 'ACCOUNT_MERGE');
      await expectBothRejected(userId, id, BadRequestException);
    });
  });
});
