import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { sendEmail, getPaymentSuccessTemplate } from "../../utils/email.js";
import { computeEnrollmentPeriod } from "../packages/package-expiry.js";

export const transactionsRouter = Router();

// =========================
// Admin: Manajemen Transaksi
// =========================

transactionsRouter.get(
  "/api/admin/transactions",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const status = typeof req.query.status === "string" ? req.query.status : undefined;

    const transactions = await prisma.transaction.findMany({
      where: status ? { status: status as any } : {},
      include: {
        user: { select: { id: true, name: true, email: true } },
        package: { select: { id: true, name: true } },
        course: { select: { id: true, title: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.json({ transactions });
  }),
);

const updateTransactionSchema = z.object({
  status: z.enum(["PENDING", "PAID", "FAILED", "REFUNDED"]),
  notes: z.string().optional().nullable(),
});

transactionsRouter.put(
  "/api/admin/transactions/:txId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const txId = String(req.params.txId);
    const parsed = updateTransactionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const tx = await prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return res.status(404).json({ message: "Transaction not found" });

    const updated = await prisma.$transaction(async (txPrisma) => {
      const newTx = await txPrisma.transaction.update({
        where: { id: txId },
        data: {
          status: parsed.data.status,
          ...(parsed.data.notes !== undefined && { notes: parsed.data.notes }),
        },
      });

      // Jika diset PAID, auto-enroll siswa ke paket/course
      if (parsed.data.status === "PAID" && tx.status !== "PAID") {
        if (tx.packageId) {
          // Enroll Paket
          const pkg = await txPrisma.package.findUnique({
            where: { id: tx.packageId },
            include: { packageCourses: true },
          });
          if (pkg) {
            const existingEnrollment = await txPrisma.packageEnrollment.findUnique({
              where: { studentId_packageId: { studentId: tx.userId, packageId: tx.packageId } },
            });
            const { startedAt, expiresAt } = computeEnrollmentPeriod(pkg, existingEnrollment);

            await txPrisma.packageEnrollment.upsert({
              where: { studentId_packageId: { studentId: tx.userId, packageId: tx.packageId } },
              update: { status: "ACTIVE", startedAt, expiresAt },
              create: { studentId: tx.userId, packageId: tx.packageId, status: "ACTIVE", startedAt, expiresAt },
            });
            for (const pc of pkg.packageCourses) {
              await txPrisma.enrollment.upsert({
                where: { studentId_courseId: { studentId: tx.userId, courseId: pc.courseId } },
                update: { status: "ACTIVE", batchId: pkg.batchId },
                create: { studentId: tx.userId, courseId: pc.courseId, batchId: pkg.batchId, status: "ACTIVE" },
              });
            }
          }
        } else if (tx.courseId) {
          // Enroll Course
          await txPrisma.enrollment.upsert({
            where: { studentId_courseId: { studentId: tx.userId, courseId: tx.courseId } },
            update: { status: "ACTIVE" },
            create: { studentId: tx.userId, courseId: tx.courseId, status: "ACTIVE" },
          });
        }

        // --- Kirim Email Notifikasi ---
        const user = await txPrisma.user.findUnique({ where: { id: tx.userId } });
        const pkg = tx.packageId ? await txPrisma.package.findUnique({ where: { id: tx.packageId } }) : null;
        const course = tx.courseId ? await txPrisma.course.findUnique({ where: { id: tx.courseId } }) : null;

        if (user) {
          const itemName = pkg?.name || course?.title || "Materi Belajar";
          const emailHtml = getPaymentSuccessTemplate(user.name || "Siswa", itemName);

          // Kirim email secara background (tidak perlu await agar respon API cepat)
          sendEmail({
            to: user.email,
            subject: "Pembayaran Sukses! Selamat Belajar di Haneen Academy",
            html: emailHtml
          }).catch(err => console.error("Failed to send payment success email:", err));
        }
      }

      return newTx;
    });

    return res.json({ transaction: updated });
  }),
);

// =========================
// Student: Riwayat Transaksi Saya (Keranjang)
// =========================

transactionsRouter.get(
  "/api/student/my-transactions",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const status = typeof req.query.status === "string" ? req.query.status : undefined;

    const transactions = await prisma.transaction.findMany({
      where: {
        userId: auth.uid,
        ...(status ? { status: status as any } : {}),
      },
      include: {
        package: { select: { id: true, name: true, price: true } },
        course: { select: { id: true, title: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.json({ transactions });
  }),
);

// =========================
// Student: Request Pembatalan Transaksi
// =========================

transactionsRouter.post(
  "/api/student/my-transactions/:txId/request-cancel",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const txId = String(req.params.txId);
    const reason = typeof req.body.reason === "string" ? req.body.reason.trim() : "";

    const tx = await prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return res.status(404).json({ message: "Transaksi tidak ditemukan" });
    if (tx.userId !== auth.uid) return res.status(403).json({ message: "Forbidden" });
    if (tx.status !== "PENDING") return res.status(400).json({ message: "Hanya transaksi PENDING yang bisa dibatalkan" });
    if (tx.notes?.startsWith("[CANCEL_REQUEST]")) return res.status(400).json({ message: "Permintaan pembatalan sudah dikirim" });

    const updated = await prisma.transaction.update({
      where: { id: txId },
      data: { notes: `[CANCEL_REQUEST]: ${reason || "Tidak ada alasan"}` },
    });

    return res.json({ message: "Permintaan pembatalan dikirim", transaction: updated });
  }),
);

// =========================
// Student: Batalkan Request Pembatalan (tarik kembali)
// =========================

transactionsRouter.delete(
  "/api/student/my-transactions/:txId/request-cancel",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const txId = String(req.params.txId);
    const tx = await prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return res.status(404).json({ message: "Transaksi tidak ditemukan" });
    if (tx.userId !== auth.uid) return res.status(403).json({ message: "Forbidden" });
    if (!tx.notes?.startsWith("[CANCEL_REQUEST]")) return res.status(400).json({ message: "Tidak ada request pembatalan" });

    const updated = await prisma.transaction.update({
      where: { id: txId },
      data: { notes: null },
    });

    return res.json({ message: "Request pembatalan ditarik", transaction: updated });
  }),
);

// =========================
// Admin: Approve Pembatalan (set FAILED + clear notes)
// =========================

transactionsRouter.post(
  "/api/admin/transactions/:txId/approve-cancel",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const txId = String(req.params.txId);
    const tx = await prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return res.status(404).json({ message: "Transaksi tidak ditemukan" });
    if (!tx.notes?.startsWith("[CANCEL_REQUEST]")) return res.status(400).json({ message: "Tidak ada request pembatalan" });

    const updated = await prisma.transaction.update({
      where: { id: txId },
      data: { status: "FAILED", notes: "Dibatalkan atas permintaan siswa" },
    });

    return res.json({ message: "Pembatalan disetujui", transaction: updated });
  }),
);

// =========================
// Admin: Tolak Pembatalan (clear notes, keep PENDING)
// =========================

transactionsRouter.post(
  "/api/admin/transactions/:txId/reject-cancel",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const txId = String(req.params.txId);
    const tx = await prisma.transaction.findUnique({ where: { id: txId } });
    if (!tx) return res.status(404).json({ message: "Transaksi tidak ditemukan" });

    const updated = await prisma.transaction.update({
      where: { id: txId },
      data: { notes: null },
    });

    return res.json({ message: "Request pembatalan ditolak", transaction: updated });
  }),
);
