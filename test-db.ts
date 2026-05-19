import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main() {
  const cStudents = await prisma.user.count({ where: { role: 'STUDENT' } });
  const cTeachers = await prisma.user.count({ where: { role: 'TEACHER' } });
  const cCourses = await prisma.course.count();
  const cTx = await prisma.transaction.count();
  console.log({ cStudents, cTeachers, cCourses, cTx });
}
main().catch(console.error).finally(() => prisma.$disconnect());
