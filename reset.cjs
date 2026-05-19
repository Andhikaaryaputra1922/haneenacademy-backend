const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function main() {
  const hash = await bcrypt.hash('password123', 10);
  await prisma.user.update({
    where: { email: 'admin@haneen.com' },
    data: { passwordHash: hash }
  });
  console.log('Password reset successfully to password123');
}

main().finally(() => process.exit(0));
