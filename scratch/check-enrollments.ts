import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function check() {
  const users = await prisma.user.findMany({ where: { role: 'STUDENT' }});
  if (users.length === 0) {
    console.log("No students found.");
    return;
  }
  
  for (const user of users) {
    console.log(`Student: ${user.name} (${user.email})`);
    const enrollments = await prisma.enrollment.findMany({
      where: { studentId: user.id },
      include: {
        course: {
          include: {
            chapters: {
              include: { lessons: true }
            }
          }
        }
      }
    });
    
    if (enrollments.length === 0) console.log("  No enrollments.");
    for (const e of enrollments) {
      console.log(`  Enrolled in: ${e.course.title} (ID: ${e.courseId}) - Status: ${e.status}`);
      console.log(`    Chapters: ${e.course.chapters.length}`);
      e.course.chapters.forEach(c => {
        console.log(`      Chapter: ${c.title} - Lessons: ${c.lessons.length}`);
      });
    }
  }
}
check().finally(() => prisma.$disconnect());
