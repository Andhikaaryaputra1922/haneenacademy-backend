import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../../prisma.js";
import {
  calculateAndSaveAttemptResult,
  computeAndSaveTryoutRankings,
} from "./tryout-scoring.js";

export interface TryoutJobSummary {
  openedTryouts: number;
  autoSubmittedAttempts: number;
  closedTryouts: number;
  h1RemindersSent: number;
  oneHourRemindersSent: number;
}

/**
 * Menjalankan job terjadwal untuk Tryout SKD:
 * 1. Membuka tryout SCHEDULED yang sudah melewati openAt.
 * 2. Mengumpulkan otomatis attempt yang waktunya habis (expiresAt <= now).
 * 3. Menutup tryout yang melewati closeAt dan menghitung ranking.
 * 4. Mengirim pengingat H-1 dan 1 jam sebelum buka lewat tabel Notification.
 */
export async function runTryoutScheduledJobs(
  prisma: PrismaClient = defaultPrisma,
  now: Date = new Date(),
): Promise<TryoutJobSummary> {
  const summary: TryoutJobSummary = {
    openedTryouts: 0,
    autoSubmittedAttempts: 0,
    closedTryouts: 0,
    h1RemindersSent: 0,
    oneHourRemindersSent: 0,
  };

  // 1. Buka tryout SCHEDULED -> ONGOING bila openAt <= now dan belum melewati closeAt
  const toOpen = await prisma.tryout.findMany({
    where: {
      status: "SCHEDULED",
      openAt: { lte: now },
      OR: [{ closeAt: null }, { closeAt: { gt: now } }],
    },
    select: { id: true },
  });

  if (toOpen.length > 0) {
    await prisma.tryout.updateMany({
      where: { id: { in: toOpen.map((t) => t.id) } },
      data: { status: "ONGOING" },
    });
    summary.openedTryouts = toOpen.length;
  }

  // 2. Kumpulkan otomatis attempt yang waktunya habis
  const expiredAttempts = await prisma.tryoutAttempt.findMany({
    where: {
      status: "IN_PROGRESS",
      expiresAt: { lte: now },
    },
    select: { id: true, expiresAt: true },
  });

  for (const att of expiredAttempts) {
    await prisma.tryoutAttempt.update({
      where: { id: att.id },
      data: {
        status: "EXPIRED",
        submittedAt: att.expiresAt,
      },
    });
    await calculateAndSaveAttemptResult(att.id, { prismaClient: prisma });
    summary.autoSubmittedAttempts += 1;
  }

  // 3. Tutup tryout yang melewati closeAt & hitung ranking
  const toClose = await prisma.tryout.findMany({
    where: {
      status: { in: ["SCHEDULED", "ONGOING"] },
      closeAt: { lte: now },
    },
    select: { id: true },
  });

  for (const tryout of toClose) {
    const remaining = await prisma.tryoutAttempt.findMany({
      where: { tryoutId: tryout.id, status: "IN_PROGRESS" },
      select: { id: true, expiresAt: true },
    });

    for (const att of remaining) {
      await prisma.tryoutAttempt.update({
        where: { id: att.id },
        data: {
          status: "EXPIRED",
          submittedAt: att.expiresAt < now ? att.expiresAt : now,
        },
      });
      await calculateAndSaveAttemptResult(att.id, { prismaClient: prisma });
      summary.autoSubmittedAttempts += 1;
    }

    await prisma.tryout.update({
      where: { id: tryout.id },
      data: { status: "CLOSED" },
    });

    await computeAndSaveTryoutRankings(tryout.id, prisma);
    summary.closedTryouts += 1;
  }

  // 4a. Pengingat H-1 (antara 1 jam s.d. 24 jam sebelum buka)
  const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const in1Hour = new Date(now.getTime() + 60 * 60 * 1000);

  const h1Candidates = await prisma.tryout.findMany({
    where: {
      status: "SCHEDULED",
      reminderH1SentAt: null,
      openAt: { gt: in1Hour, lte: in24Hours },
    },
    include: {
      registrations: { select: { userId: true } },
    },
  });

  for (const t of h1Candidates) {
    if (t.registrations.length > 0 && t.openAt) {
      const openFormatted = t.openAt.toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        dateStyle: "medium",
        timeStyle: "short",
      });
      await prisma.notification.createMany({
        data: t.registrations.map((r) => ({
          userId: r.userId,
          title: `Pengingat Tryout Besok (H-1): ${t.title}`,
          body: `Tryout SKD "${t.title}" akan dibuka pada ${openFormatted} WIB. Pastikan koneksi dan persiapan Anda siap.`,
          channel: "IN_APP",
        })),
      });
      summary.h1RemindersSent += t.registrations.length;
    }
    await prisma.tryout.update({
      where: { id: t.id },
      data: { reminderH1SentAt: now },
    });
  }

  // 4b. Pengingat 1 jam sebelum buka
  const oneHourCandidates = await prisma.tryout.findMany({
    where: {
      status: "SCHEDULED",
      reminder1HSentAt: null,
      openAt: { gt: now, lte: in1Hour },
    },
    include: {
      registrations: { select: { userId: true } },
    },
  });

  for (const t of oneHourCandidates) {
    if (t.registrations.length > 0 && t.openAt) {
      const openFormatted = t.openAt.toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        timeStyle: "short",
      });
      await prisma.notification.createMany({
        data: t.registrations.map((r) => ({
          userId: r.userId,
          title: `Tryout Dimulai 1 Jam Lagi: ${t.title}`,
          body: `Tryout SKD "${t.title}" akan segera dibuka pukul ${openFormatted} WIB. Bersiap masuk ke ruang ujian.`,
          channel: "IN_APP",
        })),
      });
      summary.oneHourRemindersSent += t.registrations.length;
    }
    await prisma.tryout.update({
      where: { id: t.id },
      data: { reminder1HSentAt: now },
    });
  }

  return summary;
}

export function startTryoutJobScheduler(intervalMs = 30_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runTryoutScheduledJobs();
    } catch (err) {
      console.error("[TryoutJobScheduler] Error:", err);
    } finally {
      running = false;
    }
  };

  void tick();
  const handle = setInterval(tick, intervalMs);
  handle.unref?.();
  return () => clearInterval(handle);
}
