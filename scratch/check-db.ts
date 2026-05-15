import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
  const eza = await prisma.user.findFirst({ where: { name: 'eza' }, include: { packageEnrollments: true }});
  console.log(eza);
}
main().catch(console.error).finally(() => prisma.$disconnect());
