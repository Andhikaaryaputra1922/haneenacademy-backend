import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const teacher = await prisma.user.findFirst({ where: { role: "TEACHER" } });
  
  let course1 = await prisma.course.findFirst();
  if (!course1 && teacher) {
    course1 = await prisma.course.create({
      data: {
        title: "Pemrograman Web Lanjut",
        slug: "web-lanjut-" + Date.now(),
        description: "Belajar NextJS",
        category: "Teknologi",
        teacherId: teacher.id,
        status: "PUBLISHED"
      }
    });
  }

  if (course1) {
    await prisma.package.create({
      data: {
        name: "Paket Premium 10 Hari",
        description: "Akses eksklusif ke materi unggulan selama 10 pertemuan.",
        price: 150000,
        isActive: true,
        defaultLessonLimit: 10,
        packageCourses: {
          create: [
            { courseId: course1.id }
          ]
        }
      }
    });
    console.log("Dummy package created!");
  } else {
    console.log("No teacher found to create dummy courses.");
  }
}

main().catch(console.error).finally(() => prisma.$disconnect());
