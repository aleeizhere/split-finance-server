import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { SYSTEM_CATEGORIES } from '../src/categories/system-categories';
import { CURRENCIES } from '../src/currency/currencies';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main() {
  // upsert: seed kitni bhi baar chale, duplicate nahi banega; naam badla ho to update ho jayega
  for (const { key, name } of SYSTEM_CATEGORIES) {
    await prisma.category.upsert({
      where: { key },
      update: { name, isSystem: true },
      create: { key, name, isSystem: true },
    });
  }
  console.log(`Seeded ${SYSTEM_CATEGORIES.length} system categories`);

  for (const { code, name, symbol } of CURRENCIES) {
    await prisma.currency.upsert({
      where: { code },
      update: { name, symbol },
      create: { code, name, symbol },
    });
  }
  console.log(`Seeded ${CURRENCIES.length} currencies`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
