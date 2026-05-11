import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();
async function main() {
  const txs = await prisma.transaction.findMany({
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  console.log(JSON.stringify(txs, null, 2));
}
main();
