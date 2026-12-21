import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../../prisma.js";

/**
 * Memeriksa apakah peserta memiliki Paket Premium aktif (harga paket > 0, aktif, belum kedaluwarsa).
 */
export async function isUserPremium(
  userId: string,
  prisma: PrismaClient = defaultPrisma,
): Promise<boolean> {
  const now = new Date();
  const activePremium = await prisma.packageEnrollment.findFirst({
    where: {
      studentId: userId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      package: {
        isActive: true,
        price: { gt: 0 },
      },
    },
    select: { id: true },
  });

  return Boolean(activePremium);
}

export const PREMIUM_REQUIRED_MESSAGE =
  "Tryout ini khusus untuk peserta Paket Premium. Paket gratis Anda tidak dapat mengakses tryout premium. Silakan tingkatkan ke Paket Premium terlebih dahulu.";
