import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("password123", 10);

  console.log("Cleaning up database...");
  await prisma.assignmentSubmission.deleteMany();
  await prisma.assignmentAttachment.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.lessonProgress.deleteMany();
  await prisma.lesson.deleteMany();
  await prisma.chapter.deleteMany();
  await prisma.courseSchedule.deleteMany();
  await prisma.enrollment.deleteMany();
  await prisma.course.deleteMany();
  await prisma.user.deleteMany();

  console.log("Creating Admin...");
  const admin = await prisma.user.create({
    data: {
      email: "admin@haneen.com",
      name: "Super Admin Haneen",
      passwordHash,
      role: "ADMIN",
      isActive: true,
      profileCompleted: true
    },
  });

  console.log("Creating Teachers...");
  const ustadzAhmad = await prisma.user.create({
    data: {
      email: "ahmad@haneen.com",
      name: "Ustadz Ahmad Al-Hafidz",
      passwordHash,
      role: "TEACHER",
      isActive: true,
      profileCompleted: true,
      bio: "Spesialis Tahfidz dan Tajwid Al-Qur'an."
    },
  });

  const ustadzahFatimah = await prisma.user.create({
    data: {
      email: "fatimah@haneen.com",
      name: "Ustadzah Fatimah",
      passwordHash,
      role: "TEACHER",
      isActive: true,
      profileCompleted: true,
      bio: "Pakar Bahasa Arab dan Nahwu Sharaf."
    },
  });

  const ustadzZaid = await prisma.user.create({
    data: {
      email: "zaid@haneen.com",
      name: "Ustadz Zaid",
      passwordHash,
      role: "TEACHER",
      isActive: true,
      profileCompleted: true,
      bio: "Guru Fiqih dan Adab Islam."
    },
  });

  console.log("Creating Courses...");
  const courseTahfidz = await prisma.course.create({
    data: {
      title: "Tahfidz Juz 30 (Amma)",
      slug: "tahfidz-juz-30",
      description: "Program intensif menghafal Juz Amma dengan tajwid yang benar.",
      category: "AL-QURAN",
      level: "BEGINNER",
      status: "PUBLISHED",
      teachers: { connect: [{ id: ustadzAhmad.id }, { id: ustadzZaid.id }] }
    }
  });

  const courseArabic = await prisma.course.create({
    data: {
      title: "Bahasa Arab Dasar",
      slug: "bahasa-arab-dasar",
      description: "Mempelajari dasar-dasar tata bahasa Arab.",
      category: "BAHASA ARAB",
      level: "BEGINNER",
      status: "PUBLISHED",
      teachers: { connect: [{ id: ustadzahFatimah.id }] }
    }
  });

  const courseFiqih = await prisma.course.create({
    data: {
      title: "Fiqih Ibadah",
      slug: "fiqih-ibadah-dasar",
      description: "Panduan praktis tata cara thaharah dan shalat.",
      category: "FIQIH",
      level: "BEGINNER",
      status: "PUBLISHED",
      teachers: { connect: [{ id: ustadzZaid.id }] }
    }
  });

  console.log("Creating Schedules...");
  const today = new Date();
  await prisma.courseSchedule.create({
    data: {
      courseId: courseTahfidz.id,
      date: today,
      startTime: "08:00",
      endTime: "09:30",
      meetingLink: "https://meet.google.com/abc-defg-hij"
    }
  });

  await prisma.courseSchedule.create({
    data: {
      courseId: courseArabic.id,
      date: today,
      startTime: "10:00",
      endTime: "11:30",
      meetingLink: "https://zoom.us/j/123456789"
    }
  });

  console.log("Creating Students & Enrollments...");
  const students = [
    { email: "siswa1@haneen.com", name: "Siswa Tahfidz", courses: [courseTahfidz.id] },
    { email: "siswa2@haneen.com", name: "Siswa Bahasa Arab", courses: [courseArabic.id] },
    { email: "siswa3@haneen.com", name: "Siswa Fiqih", courses: [courseFiqih.id] },
    { email: "siswa4@haneen.com", name: "Siswa Multi-Kelas", courses: [courseTahfidz.id, courseArabic.id] },
  ];

  for (const s of students) {
    const user = await prisma.user.create({
      data: {
        email: s.email,
        name: s.name,
        passwordHash,
        role: "STUDENT",
        isActive: true,
        profileCompleted: true
      }
    });

    for (const cId of s.courses) {
      await prisma.enrollment.create({
        data: { studentId: user.id, courseId: cId }
      });
    }
  }

  // Admin enrollment for testing
  await prisma.enrollment.create({
    data: { studentId: admin.id, courseId: courseTahfidz.id }
  });

  console.log("Seed finished successfully!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
