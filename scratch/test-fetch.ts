import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function testFetch() {
  const chapters = await prisma.chapter.findMany({
    where: { courseId: 'cmp4q4m9w0004m7ydt2g3bkuj' }, // UI/UX Fundamentals
    orderBy: { orderNumber: "asc" },
    include: {
      lessons: {
        orderBy: { orderNumber: "asc" },
        select: {
          id: true,
          title: true,
          type: true,
          durationInSeconds: true,
          isPreview: true,
          orderNumber: true,
          status: true,
          description: true,
          createdAt: true,
        }
      }
    }
  });
  console.log("Mock Student Fetch Result:", JSON.stringify(chapters, null, 2));
}

testFetch().finally(() => prisma.$disconnect());
