import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth } from "../../middlewares/auth.js";
import { sendEmail, getPaymentSuccessTemplate } from "../../utils/email.js";
import crypto from "crypto";
import multer from "multer";
import path from "path";
import fs from "fs";
// @ts-ignore
import midtransClient from "midtrans-client";
import { computeEnrollmentPeriod } from "../packages/package-expiry.js";

const allowedMimes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = "uploads/proofs";
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, file.fieldname + "-" + uniqueSuffix + path.extname(file.originalname));
  },
});

const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only JPG, PNG, WEBP, and PDF are allowed."));
    }
  },
  limits: { fileSize: 5 * 1024 * 1024 }
});

export const paymentsRouter = Router();

// Kunci Midtrans WAJIB diisi lewat environment. Tidak ada nilai bawaan:
// kunci dummy yang diketahui publik akan memungkinkan webhook "lunas" dipalsukan.
function getMidtransServerKey(): string | null {
  const key = process.env.MIDTRANS_SERVER_KEY?.trim();
  return key ? key : null;
}

let snapClient: InstanceType<typeof midtransClient.Snap> | null = null;
function getSnap() {
  const serverKey = getMidtransServerKey();
  if (!serverKey) return null;
  if (!snapClient) {
    snapClient = new midtransClient.Snap({
      isProduction: process.env.MIDTRANS_IS_PRODUCTION === "true",
      serverKey,
      clientKey: process.env.MIDTRANS_CLIENT_KEY || ""
    });
  }
  return snapClient;
}

const checkoutSchema = z.object({
  packageId: z.string()
});

paymentsRouter.post(
  "/api/payments/checkout",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const user = await prisma.user.findUnique({ where: { id: auth.uid } });
    if (!user) return res.status(404).json({ message: "User not found" });

    const pkg = await prisma.package.findUnique({
      where: { id: parsed.data.packageId },
      include: { batch: { include: { _count: { select: { enrollments: true } } } } }
    });
    if (!pkg) return res.status(404).json({ message: "Package not found" });

    if (pkg.batch && pkg.batch.maxStudents > 0) {
      // Perkiraan sisa kuota. Harus ambil dari _count.enrollments
      const enrolled = await prisma.packageEnrollment.count({ where: { package: { batchId: pkg.batchId } } });
      if (enrolled >= pkg.batch.maxStudents) {
        return res.status(400).json({ message: "Batch is full" });
      }
    }

    if (pkg.price.toNumber() === 0) {
      // Jika harga 0, langsung aktifkan (opsional)
      // Tapi karena ini implementasi payment gateway, kita buat auto-enroll saja.
      // Dibiarkan tanpa Midtrans.
      return res.status(400).json({ message: "Package is free. Bypass midtrans." });
    }

    // 1. Buat Transaksi di DB kita (PENDING)
    const tx = await prisma.transaction.create({
      data: {
        userId: user.id,
        packageId: pkg.id,
        amount: pkg.price,
        status: "PENDING",
        provider: "MIDTRANS"
      }
    });

    // 2. Minta Token ke Midtrans
    const parameter = {
      transaction_details: {
        order_id: tx.id,
        gross_amount: pkg.price.toNumber()
      },
      customer_details: {
        first_name: user.name,
        email: user.email,
        phone: user.phone || "08123456789"
      },
      item_details: [
        {
          id: pkg.id,
          price: pkg.price.toNumber(),
          quantity: 1,
          name: pkg.name
        }
      ]
    };

    const snap = getSnap();
    if (!snap) {
      console.error("MIDTRANS_SERVER_KEY belum diisi; checkout dibatalkan.");
      return res.status(503).json({ message: "Pembayaran belum dikonfigurasi" });
    }
    const snapResponse = await snap.createTransaction(parameter);

    // 3. Kembalikan token ke frontend
    return res.json({ token: snapResponse.token, redirectUrl: snapResponse.redirect_url });
  })
);

paymentsRouter.post(
  "/api/webhooks/midtrans",
  asyncHandler(async (req, res) => {
    const payload = req.body;

    // Verifikasi Signature (wajib untuk keamanan)
    const serverKey = getMidtransServerKey();
    if (!serverKey) {
      console.error("MIDTRANS_SERVER_KEY belum diisi; webhook ditolak.");
      return res.status(503).json({ message: "Pembayaran belum dikonfigurasi" });
    }
    const signatureKey = payload.signature_key;
    const orderId = payload.order_id;
    const statusCode = payload.status_code;
    const grossAmount = payload.gross_amount;

    const hash = crypto.createHash("sha512").update(orderId + statusCode + grossAmount + serverKey).digest("hex");

    if (hash !== signatureKey) {
      return res.status(401).json({ message: "Invalid signature" });
    }

    // Cari Transaksi
    const tx = await prisma.transaction.findUnique({ where: { id: orderId } });
    if (!tx) return res.status(404).json({ message: "Transaction not found" });

    const transactionStatus = payload.transaction_status;
    const fraudStatus = payload.fraud_status;

    let finalStatus = tx.status;

    if (transactionStatus === "capture") {
      if (fraudStatus === "challenge") {
        finalStatus = "PENDING";
      } else if (fraudStatus === "accept") {
        finalStatus = "PAID";
      }
    } else if (transactionStatus === "settlement") {
      finalStatus = "PAID";
    } else if (transactionStatus === "cancel" || transactionStatus === "deny" || transactionStatus === "expire") {
      finalStatus = "FAILED";
    }

    // Jika terjadi perubahan menjadi PAID, enroll siswa
    if (finalStatus === "PAID" && tx.status !== "PAID") {
      await prisma.$transaction(async (txPrisma) => {
        // 1. Update status TX (Hanya jika masih PENDING untuk mencegah race condition)
        try {
          await txPrisma.transaction.update({
            where: { id: tx.id, status: "PENDING" },
            data: { status: "PAID", externalRef: payload.transaction_id }
          });
        } catch (err) {
          // Jika update gagal, berarti sudah diupdate oleh request lain atau status berubah
          console.log("Transaction already processed or status changed.");
          return;
        }

        // 2. Enroll Paket
        if (tx.packageId) {
          const pkg = await txPrisma.package.findUnique({
            where: { id: tx.packageId },
            include: { packageCourses: true }
          });
          if (pkg) {
            const existingEnrollment = await txPrisma.packageEnrollment.findUnique({
              where: { studentId_packageId: { studentId: tx.userId, packageId: tx.packageId } },
            });
            const { startedAt, expiresAt } = computeEnrollmentPeriod(pkg, existingEnrollment);

            await txPrisma.packageEnrollment.upsert({
              where: { studentId_packageId: { studentId: tx.userId, packageId: tx.packageId } },
              update: { status: "ACTIVE", startedAt, expiresAt },
              create: { studentId: tx.userId, packageId: tx.packageId, status: "ACTIVE", startedAt, expiresAt }
            });

            // Enroll Courses di dalam paket
            for (const pc of pkg.packageCourses) {
              await txPrisma.enrollment.upsert({
                where: { studentId_courseId: { studentId: tx.userId, courseId: pc.courseId } },
                update: { status: "ACTIVE", batchId: pkg.batchId },
                create: { studentId: tx.userId, courseId: pc.courseId, batchId: pkg.batchId, status: "ACTIVE" }
              });
            }
          }
        }

        // --- Kirim Email Notifikasi ---
        const user = await txPrisma.user.findUnique({ where: { id: tx.userId } });
        const pkg = tx.packageId ? await txPrisma.package.findUnique({ where: { id: tx.packageId } }) : null;

        if (user) {
          const itemName = pkg?.name || "Materi Belajar";
          const emailHtml = getPaymentSuccessTemplate(user.name || "Siswa", itemName);

          sendEmail({
            to: user.email,
            subject: "Pembayaran Sukses! Selamat Belajar di Haneen Academy",
            html: emailHtml
          }).catch(err => console.error("Failed to send payment success email (Webhook):", err));
        }
      });
    } else if (finalStatus !== tx.status) {
      await prisma.transaction.update({
        where: { id: tx.id },
        data: { status: finalStatus, externalRef: payload.transaction_id }
      });
    }

    return res.json({ status: "ok" });
  })
);

paymentsRouter.post(
  "/api/payments/manual",
  upload.single("proof"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const { packageId } = req.body;
    if (!packageId) return res.status(400).json({ message: "Package ID is required" });

    const pkg = await prisma.package.findUnique({
      where: { id: packageId },
      include: { batch: true }
    });
    if (!pkg) return res.status(404).json({ message: "Package not found" });

    if (pkg.batch && pkg.batch.maxStudents > 0) {
      const enrolled = await prisma.packageEnrollment.count({ where: { package: { batchId: pkg.batchId } } });
      if (enrolled >= pkg.batch.maxStudents) {
        return res.status(400).json({ message: "Batch is full" });
      }
    }

    const proofFile = req.file;
    if (!proofFile) return res.status(400).json({ message: "Proof of payment is required" });

    const proofUrl = `/uploads/proofs/${proofFile.filename}`;

    const tx = await prisma.transaction.create({
      data: {
        userId: auth.uid,
        packageId: pkg.id,
        amount: pkg.price,
        status: "PENDING",
        provider: "MANUAL",
        proofUrl: proofUrl,
      },
    });

    return res.status(201).json({ transaction: tx });
  })
);

paymentsRouter.post(
  "/api/payments/free",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const { packageId } = req.body;
    const pkg = await prisma.package.findUnique({
      where: { id: packageId },
      include: { packageCourses: true, batch: true },
    });

    if (!pkg) return res.status(404).json({ message: "Package not found" });
    if (pkg.price.toNumber() !== 0) {
      return res.status(400).json({ message: "Package is not free" });
    }

    if (pkg.batch && pkg.batch.maxStudents > 0) {
      const enrolled = await prisma.packageEnrollment.count({ where: { package: { batchId: pkg.batchId } } });
      if (enrolled >= pkg.batch.maxStudents) {
        return res.status(400).json({ message: "Batch is full" });
      }
    }

    // Auto-enroll
    await prisma.$transaction(async (txPrisma) => {
      // Create SUCCESS transaction
      await txPrisma.transaction.create({
        data: {
          userId: auth.uid,
          packageId: pkg.id,
          amount: 0,
          status: "PAID",
          provider: "FREE",
          notes: "Auto-enrolled via free package",
        },
      });

      // Enroll Paket
      const existingEnrollment = await txPrisma.packageEnrollment.findUnique({
        where: { studentId_packageId: { studentId: auth.uid, packageId: pkg.id } },
      });
      const { startedAt, expiresAt } = computeEnrollmentPeriod(pkg, existingEnrollment);

      await txPrisma.packageEnrollment.upsert({
        where: { studentId_packageId: { studentId: auth.uid, packageId: pkg.id } },
        update: { status: "ACTIVE", startedAt, expiresAt },
        create: { studentId: auth.uid, packageId: pkg.id, status: "ACTIVE", startedAt, expiresAt },
      });

      // Enroll Courses
      for (const pc of pkg.packageCourses) {
        await txPrisma.enrollment.upsert({
          where: { studentId_courseId: { studentId: auth.uid, courseId: pc.courseId } },
          update: { status: "ACTIVE", batchId: pkg.batchId },
          create: { studentId: auth.uid, courseId: pc.courseId, batchId: pkg.batchId, status: "ACTIVE" },
        });
      }
    });

    return res.json({ ok: true });
  })
);
