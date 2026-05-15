import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function createTeacher() {
  const email = "teacher@haneen.com";
  const password = "password123";
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      role: "TEACHER",
      passwordHash: passwordHash
    },
    create: {
      email,
      name: "Haneen Teacher",
      passwordHash: passwordHash,
      role: "TEACHER",
      isActive: true
    }
  });

  console.log("Teacher Account Ready:");
  console.log("Email: " + email);
  console.log("Password: " + password);
}

createTeacher().catch(console.error).finally(() => prisma.$disconnect());
