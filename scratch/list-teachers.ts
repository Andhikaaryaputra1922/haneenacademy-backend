import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function listTeachers() {
  const teachers = await prisma.user.findMany({
    where: { role: 'TEACHER' },
    select: {
      name: true,
      email: true,
      isActive: true,
      createdAt: true
    }
  });

  if (teachers.length === 0) {
    console.log("Tidak ada akun teacher yang terdaftar.");
  } else {
    console.log("=== Akun Teacher Terdaftar ===");
    teachers.forEach(t => {
      console.log(`Nama: ${t.name}`);
      console.log(`Email: ${t.email}`);
      console.log(`Status: ${t.isActive ? 'Aktif' : 'Non-aktif'}`);
      console.log(`Daftar: ${t.createdAt}`);
      console.log("------------------------------");
    });
  }
}

listTeachers().catch(console.error).finally(() => prisma.$disconnect());
