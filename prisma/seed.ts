import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("123456", 10);

  const student = await prisma.user.upsert({
    where: { email: "user@gmail.com" },
    update: { passwordHash, name: "User Demo", role: "STUDENT", profileCompleted: false },
    create: { email: "user@gmail.com", passwordHash, name: "User Demo", role: "STUDENT", profileCompleted: false },
    select: { id: true },
  });

  const teacher = await prisma.user.upsert({
    where: { email: "teacher@gmail.com" },
    update: { passwordHash, name: "Teacher Demo", role: "TEACHER", profileCompleted: true },
    create: { email: "teacher@gmail.com", passwordHash, name: "Teacher Demo", role: "TEACHER", profileCompleted: true },
    select: { id: true },
  });

  await prisma.user.upsert({
    where: { email: "admin@gmail.com" },
    update: { passwordHash, name: "Admin Demo", role: "ADMIN", profileCompleted: true },
    create: { email: "admin@gmail.com", passwordHash, name: "Admin Demo", role: "ADMIN", profileCompleted: true },
  });

  const course = await prisma.course.upsert({
    where: { slug: "ui-ux-fundamentals" },
    update: {
      title: "UI/UX Fundamentals",
      description: "Belajar UI/UX dari dasar: layout, tipografi, warna, dan komponen.",
      category: "Design",
      level: "BEGINNER",
      isPremium: false,
      price: 0,
      teacherId: teacher.id,
      status: "PUBLISHED",
    },
    create: {
      title: "UI/UX Fundamentals",
      slug: "ui-ux-fundamentals",
      description: "Belajar UI/UX dari dasar: layout, tipografi, warna, dan komponen.",
      category: "Design",
      level: "BEGINNER",
      isPremium: false,
      price: 0,
      teacherId: teacher.id,
      status: "PUBLISHED",
    },
    select: { id: true },
  });

  await prisma.enrollment.upsert({
    where: { studentId_courseId: { studentId: student.id, courseId: course.id } },
    update: { status: "ACTIVE", progress: 0 },
    create: { studentId: student.id, courseId: course.id, status: "ACTIVE", progress: 0 },
  });

  const quizExisting = await prisma.quiz.findFirst({
    where: { courseId: course.id, title: "Quiz 1: Basics" },
    select: { id: true },
  });

  const quiz = quizExisting
    ? await prisma.quiz.update({
        where: { id: quizExisting.id },
        data: { description: "Uji pemahaman dasar UI/UX", passScore: 70, maxAttempts: 3, isRandomized: false },
        select: { id: true },
      })
    : await prisma.quiz.create({
        data: { courseId: course.id, title: "Quiz 1: Basics", description: "Uji pemahaman dasar UI/UX", passScore: 70, maxAttempts: 3, isRandomized: false },
        select: { id: true },
      });

  await prisma.quizQuestion.deleteMany({ where: { quizId: quiz.id } });
  await prisma.quizQuestion.createMany({
    data: [
      {
        quizId: quiz.id,
        question: "Apa tujuan utama dari UI design?",
        type: "MULTIPLE_CHOICE",
        points: 1,
        orderNumber: 1,
        correctAnswer: "Membuat antarmuka mudah digunakan",
        optionsJson: ["Membuat UI terlihat ramai", "Membuat antarmuka mudah digunakan", "Mengurangi aksesibilitas"],
      },
      {
        quizId: quiz.id,
        question: "Warna aksen sebaiknya digunakan untuk apa?",
        type: "MULTIPLE_CHOICE",
        points: 1,
        orderNumber: 2,
        correctAnswer: "Menyorot CTA/elemen penting",
        optionsJson: ["Menutupi semua elemen", "Menyorot CTA/elemen penting", "Menghapus hierarchy visual"],
      },
    ],
  });

  const assignmentExisting = await prisma.assignment.findFirst({
    where: { courseId: course.id, title: "Tugas 1: Landing Page" },
    select: { id: true },
  });

  const dueDate = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);

  if (assignmentExisting) {
    await prisma.assignment.update({
      where: { id: assignmentExisting.id },
      data: { description: "Buat landing page sederhana sesuai brief dan upload link hasilnya.", dueDate, maxScore: 100 },
    });
  } else {
    await prisma.assignment.create({
      data: { courseId: course.id, title: "Tugas 1: Landing Page", description: "Buat landing page sederhana sesuai brief dan upload link hasilnya.", dueDate, maxScore: 100 },
    });
  }

  console.log("✅ Seed berhasil!");
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
