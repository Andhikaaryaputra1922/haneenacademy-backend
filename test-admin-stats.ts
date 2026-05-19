import { PrismaClient } from '@prisma/client';
import { SignJWT } from 'jose';

const prisma = new PrismaClient();
const secret = new TextEncoder().encode('haneen-academy-super-secret-key-2026');

async function main() {
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' } });
  if (!admin) return console.log('No admin found');
  
  const token = await new SignJWT({ uid: admin.id, email: admin.email, role: admin.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('24h')
    .sign(secret);
  
  const headers = { cookie: `lms_token=${token}` };
  
  const endpoints = [
    '/api/admin/users?role=STUDENT',
    '/api/admin/users?role=TEACHER',
    '/api/courses',
    '/api/admin/transactions'
  ];
  
  for (const ep of endpoints) {
    const res = await fetch(`http://localhost:4000${ep}`, { headers });
    console.log(`\n=== ${ep} === STATUS: ${res.status}`);
    if (!res.ok) {
      console.log(await res.text());
    } else {
      const data = await res.json();
      console.log('SUCCESS, keys:', Object.keys(data));
    }
  }
}
main().catch(console.error);
