import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function checkDatabase() {
  console.log("=== Checking Database for Chapters and Lessons ===");
  
  const courses = await prisma.course.findMany({
    include: {
      chapters: {
        include: {
          lessons: true
        }
      }
    }
  });

  for (const course of courses) {
    console.log(`Course: ${course.title} (ID: ${course.id})`);
    if (course.chapters.length === 0) {
      console.log("  No chapters found.");
    } else {
      for (const chapter of course.chapters) {
        console.log(`  Chapter: ${chapter.title} (ID: ${chapter.id})`);
        if (chapter.lessons.length === 0) {
          console.log("    No lessons found.");
        } else {
          for (const lesson of chapter.lessons) {
            console.log(`    Lesson: ${lesson.title} (ID: ${lesson.id}, Type: ${lesson.type})`);
          }
        }
      }
    }
    console.log("--------------------------------------------------");
  }
}

checkDatabase().catch(console.error).finally(() => prisma.$disconnect());
