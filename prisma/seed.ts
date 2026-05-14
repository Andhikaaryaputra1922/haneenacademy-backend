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

  // ─── Chapters & Lessons ──────────────────────────────────────────────────
  const chapter1 = await prisma.chapter.upsert({
    where: { id: "seed-chapter-1" },
    update: { title: "Bab 1: Pengenalan UI/UX", orderNumber: 1 },
    create: { id: "seed-chapter-1", courseId: course.id, title: "Bab 1: Pengenalan UI/UX", orderNumber: 1 },
  });

  await prisma.lesson.upsert({
    where: { id: "seed-lesson-1" },
    update: { title: "Apa itu UI/UX?", type: "VIDEO", videoUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ", orderNumber: 1 },
    create: { id: "seed-lesson-1", chapterId: chapter1.id, title: "Apa itu UI/UX?", type: "VIDEO", videoUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ", orderNumber: 1 },
  });

  await prisma.lesson.upsert({
    where: { id: "seed-lesson-2" },
    update: { title: "Prinsip Dasar Desain", type: "VIDEO", videoUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ", orderNumber: 2 },
    create: { id: "seed-lesson-2", chapterId: chapter1.id, title: "Prinsip Dasar Desain", type: "VIDEO", videoUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ", orderNumber: 2 },
  });

  // ─── Paket (Subscription) ─────────────────────────────────────────────────
  const paket10 = await prisma.package.upsert({
    where: { name: "Paket 10 Pertemuan" },
    update: { price: 100000, defaultLessonLimit: 10, isActive: true },
    create: { name: "Paket 10 Pertemuan", price: 100000, defaultLessonLimit: 10, isActive: true },
    select: { id: true },
  });

  const paket40 = await prisma.package.upsert({
    where: { name: "Paket 40 Pertemuan" },
    update: { price: 400000, defaultLessonLimit: 40, isActive: true },
    create: { name: "Paket 40 Pertemuan", price: 400000, defaultLessonLimit: 40, isActive: true },
    select: { id: true },
  });

  // Mapping course -> paket
  await prisma.packageCourse.upsert({
    where: { packageId_courseId: { packageId: paket10.id, courseId: course.id } },
    update: { lessonLimit: 10 },
    create: { packageId: paket10.id, courseId: course.id, lessonLimit: 10 },
  });

  await prisma.packageCourse.upsert({
    where: { packageId_courseId: { packageId: paket40.id, courseId: course.id } },
    update: { lessonLimit: 40 },
    create: { packageId: paket40.id, courseId: course.id, lessonLimit: 40 },
  });

  // Untuk demo: student otomatis punya Paket 10 Pertemuan (bisa diganti via endpoint subscribe)
  await prisma.packageEnrollment.upsert({
    where: { studentId_packageId: { studentId: student.id, packageId: paket10.id } },
    update: { status: "ACTIVE", expiresAt: null },
    create: { studentId: student.id, packageId: paket10.id, status: "ACTIVE", expiresAt: null },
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
