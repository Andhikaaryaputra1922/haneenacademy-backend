import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { seedTryouts } from "./seed-tryouts.js";

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("password123", 10);

  console.log("Membersihkan database...");
  await prisma.auditLog.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.transaction.deleteMany();
  await prisma.parentStudentLink.deleteMany();
  await prisma.progressTrack.deleteMany();
  await prisma.lessonNote.deleteMany();
  await prisma.lessonBookmark.deleteMany();
  await prisma.certificate.deleteMany();
  await prisma.attendance.deleteMany();
  await prisma.announcement.deleteMany();
  await prisma.quizAttempt.deleteMany();
  await prisma.quizQuestion.deleteMany();
  await prisma.quiz.deleteMany();
  await prisma.assignmentSubmission.deleteMany();
  await prisma.assignmentAttachment.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.enrollment.deleteMany();
  await prisma.packageEnrollment.deleteMany();
  await prisma.packageCourse.deleteMany();
  await prisma.package.deleteMany();
  await prisma.lessonProgress.deleteMany();
  await prisma.lesson.deleteMany();
  await prisma.chapter.deleteMany();
  await prisma.courseSchedule.deleteMany();
  await prisma.course.deleteMany();
  await prisma.batch.deleteMany();
  await prisma.user.deleteMany();

  console.log("Membuat Admin...");
  const admin = await prisma.user.create({
    data: {
      email: "admin@haneen.com",
      name: "Super Admin Haneen",
      passwordHash,
      role: "ADMIN",
      isActive: true,
      profileCompleted: true,
    },
  });

  console.log("Membuat Guru...");
  const ustadzAhmad = await prisma.user.create({
    data: {
      email: "ahmad@haneen.com",
      name: "Ustadz Ahmad Al-Hafidz",
      passwordHash,
      role: "TEACHER",
      isActive: true,
      profileCompleted: true,
      bio: "Spesialis Tahfidz dan Tajwid Al-Qur'an.",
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
      bio: "Pakar Bahasa Arab dan Nahwu Sharaf.",
    },
  });

  console.log("Membuat Kursus...");
  const courseArabic = await prisma.course.create({
    data: {
      title: "Bahasa Arab Dasar",
      slug: "bahasa-arab-dasar",
      description: "Mempelajari dasar-dasar tata bahasa Arab.",
      category: "BAHASA ARAB",
      level: "BEGINNER",
      courseType: "LIVE",
      status: "PUBLISHED",
      teachers: { connect: [{ id: ustadzahFatimah.id }] },
    },
  });

  const courseTahfidz = await prisma.course.create({
    data: {
      title: "Tahfidz Juz 30 (Amma)",
      slug: "tahfidz-juz-30",
      description: "Program intensif menghafal Juz Amma dengan tajwid yang benar.",
      category: "AL-QURAN",
      level: "BEGINNER",
      courseType: "HYBRID",
      status: "PUBLISHED",
      teachers: { connect: [{ id: ustadzAhmad.id }] },
    },
  });

  console.log("Membuat Batch...");
  const batch1 = await prisma.batch.create({
    data: {
      name: "Batch 1 - Januari 2025",
      description: "Angkatan pertama",
      startDate: new Date("2025-01-10"),
      endDate: new Date("2025-03-10"),
      maxStudents: 50,
      isActive: false,
    },
  });

  const batch2 = await prisma.batch.create({
    data: {
      name: "Batch 2 - Mei 2026",
      description: "Angkatan kedua (aktif)",
      startDate: new Date("2026-05-01"),
      endDate: new Date("2026-07-01"),
      maxStudents: 50,
      isActive: true,
    },
  });

  const batchRamadhan = await prisma.batch.create({
    data: {
      name: "Batch Spesial Ramadhan 2026",
      description: "Program intensif selama Ramadhan",
      startDate: new Date("2026-03-01"),
      endDate: new Date("2026-04-01"),
      maxStudents: 30,
      isActive: true,
    },
  });

  console.log("Membuat Paket...");
  const pkgRamadhan = await prisma.package.create({
    data: {
      name: "Paket Intensif Ramadhan",
      batchId: batchRamadhan.id,
      description: "Belajar Tahfidz dan Arab selama Ramadhan",
      price: 150000,
      isActive: true,
      packageCourses: {
        create: [
          { courseId: courseArabic.id },
          { courseId: courseTahfidz.id }
        ]
      }
    }
  });

  const pkgArabic2 = await prisma.package.create({
    data: {
      name: "Kelas Bahasa Arab (Batch 2)",
      batchId: batch2.id,
      description: "Belajar Bahasa Arab dari nol.",
      price: 100000,
      isActive: true,
      packageCourses: {
        create: [
          { courseId: courseArabic.id }
        ]
      }
    }
  });

  console.log("Membuat Tugas per Batch...");
  await prisma.assignment.create({
    data: {
      courseId: courseArabic.id,
      batchId: batch1.id,
      title: "Hafalan Huruf Hijaiyah [Batch 1]",
      description: "Hafalkan 28 huruf hijaiyah.",
      dueDate: new Date("2025-02-01"),
      maxScore: 100,
      isActive: true,
    },
  });

  await prisma.assignment.create({
    data: {
      courseId: courseArabic.id,
      batchId: batch2.id,
      title: "Latihan Kosakata Bahasa Arab - Bab 1",
      description: "Tuliskan 20 kosakata dari bab pertama beserta artinya.",
      dueDate: new Date("2026-06-01"),
      maxScore: 100,
      isActive: true,
      publishedAt: new Date(),
    },
  });

  await prisma.assignment.create({
    data: {
      courseId: courseTahfidz.id,
      batchId: batchRamadhan.id,
      title: "Setoran Hafalan Surat Al-Fajr",
      description: "Setorkan hafalan surat Al-Fajr ayat 1-15 kepada ustadz.",
      dueDate: new Date("2026-05-30"),
      maxScore: 100,
      isActive: true,
      publishedAt: new Date(),
    },
  });

  console.log("Membuat Siswa & Pendaftaran...");
  const siswaBatch1 = await prisma.user.create({
    data: {
      email: "siswabatch1@haneen.com",
      name: "Siswa Batch 1 (Alumni)",
      passwordHash,
      role: "STUDENT",
      isActive: true,
      profileCompleted: true,
    },
  });
  await prisma.enrollment.create({
    data: {
      studentId: siswaBatch1.id,
      courseId: courseArabic.id,
      batchId: batch1.id,
      status: "COMPLETED",
    },
  });

  const siswaAktif = await prisma.user.create({
    data: {
      email: "siswa@haneen.com",
      name: "Siswa Aktif Batch 2",
      passwordHash,
      role: "STUDENT",
      isActive: true,
      profileCompleted: true,
    },
  });
  await prisma.enrollment.create({
    data: {
      studentId: siswaAktif.id,
      courseId: courseArabic.id,
      batchId: batch2.id,
      status: "ACTIVE",
    },
  });

  const siswaTahfidz = await prisma.user.create({
    data: {
      email: "tahfidz@haneen.com",
      name: "Siswa Tahfidz Ramadhan",
      passwordHash,
      role: "STUDENT",
      isActive: true,
      profileCompleted: true,
    },
  });
  await prisma.enrollment.create({
    data: {
      studentId: siswaTahfidz.id,
      courseId: courseTahfidz.id,
      batchId: batchRamadhan.id,
      status: "ACTIVE",
    },
  });
  await prisma.enrollment.create({
    data: {
      studentId: siswaTahfidz.id,
      courseId: courseArabic.id,
      batchId: batchRamadhan.id,
      status: "ACTIVE",
    },
  });
  await prisma.packageEnrollment.create({
    data: {
      studentId: siswaTahfidz.id,
      packageId: pkgRamadhan.id,
      status: "ACTIVE",
    }
  });

  console.log("✅ Seed selesai! Akun tersedia:");
  console.log("  Admin:   admin@haneen.com / password123");
  console.log("  Guru:    ahmad@haneen.com / password123");
  console.log("  Guru:    fatimah@haneen.com / password123");
  console.log("  Siswa (Batch 2 aktif): siswa@haneen.com / password123");
  console.log("  Siswa (Batch 1 lama):  siswabatch1@haneen.com / password123");
  console.log("  Siswa Ramadhan:        tahfidz@haneen.com / password123");

  await seedTryouts(prisma);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
