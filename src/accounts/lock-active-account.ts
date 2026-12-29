import { Prisma } from 'generated/prisma/client';

// Account ki row DB transaction ke aakhir tak lock karta hai; account active na ho to
// false. Is se merge/deactivate aur nayi transaction ek doosre ka intezar karte hain,
// warna nayi transaction ek band account mein reh sakti hai.
export async function lockActiveAccount(
  tx: Prisma.TransactionClient,
  accountId: string,
) {
  const locked = await tx.account.updateMany({
    where: { id: accountId, active: true },
    data: { active: true },
  });
  return locked.count === 1;
}
