import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { SYSTEM_CATEGORIES } from '../src/categories/system-categories';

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
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
