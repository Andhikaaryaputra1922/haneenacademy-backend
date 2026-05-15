import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";

export const certificatesRouter = Router();

certificatesRouter.get(
  "/api/certificates",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;
    const userId = typeof req.query.userId === "string" ? req.query.userId : undefined;

    if (auth.role === "STUDENT") {
      const certificates = await prisma.certificate.findMany({
        where: { userId: auth.uid, ...(courseId ? { courseId } : {}) },
        include: { course: { select: { id: true, title: true } } },
        orderBy: { issuedAt: "desc" },
      });
      return res.json({ certificates });
    }

    if (auth.role === "TEACHER") {
      const certificates = await prisma.certificate.findMany({
        where: {
          course: { teachers: { some: { id: auth.uid } } },
          ...(courseId ? { courseId } : {}),
          ...(userId ? { userId } : {}),
        },
        include: {
          course: { select: { id: true, title: true } },
          user: { select: { id: true, name: true, email: true } },
        },
        orderBy: { issuedAt: "desc" },
      });
      return res.json({ certificates });
    }

    // ADMIN
    const certificates = await prisma.certificate.findMany({
      where: { ...(courseId ? { courseId } : {}), ...(userId ? { userId } : {}) },
      include: {
        course: { select: { id: true, title: true } },
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { issuedAt: "desc" },
    });
    return res.json({ certificates });
  }),
);

const issueCertificateSchema = z.object({
  userId: z.string().min(1),
  courseId: z.string().min(1),
});

const bulkIssueSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1),
  courseId: z.string().min(1),
});

certificatesRouter.post(
  "/api/certificates/bulk-issue",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = bulkIssueSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const { userIds, courseId } = parsed.data;

    // Ownership check for TEACHER
    if (auth.role === "TEACHER") {
      const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teachers: { select: { id: true } } },
      });
      if (!course || !course.teachers.some((t: any) => t.id === auth.uid)) {
        return res.status(403).json({ message: "Forbidden: You don't own this course" });
      }
    }

    // Filter out users who already have a certificate for this course
    const existingCerts = await prisma.certificate.findMany({
      where: { courseId, userId: { in: userIds } },
      select: { userId: true },
    });
    const existingUserIds = new Set(existingCerts.map((c) => c.userId));
    const newUserIds = userIds.filter((id) => !existingUserIds.has(id));

    if (newUserIds.length === 0) {
      return res.json({ message: "Semua siswa yang dipilih sudah memiliki sertifikat.", count: 0 });
    }

    // Create many (Prisma doesn't support createMany with logic in data easily if we need unique certificate codes per row)
    // So we'll use a transaction or loop. Loop is fine for ~40 records.
    const created = await prisma.$transaction(
      newUserIds.map((uid) =>
        prisma.certificate.create({
          data: {
            userId: uid,
            courseId,
            certificateCode: `CERT-${randomUUID()}`,
          },
        })
      )
    );

    return res.status(201).json({ message: `${created.length} sertifikat berhasil diterbitkan.`, count: created.length });
  }),
);

certificatesRouter.post(
  "/api/certificates/issue",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = issueCertificateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    // Ownership check for TEACHER
    if (auth.role === "TEACHER") {
      const course = await prisma.course.findUnique({
        where: { id: parsed.data.courseId },
        select: { teachers: { select: { id: true } } },
      });
      if (!course || !course.teachers.some((t: any) => t.id === auth.uid)) {
        return res.status(403).json({ message: "Forbidden: You don't own this course" });
      }
    }

    const existing = await prisma.certificate.findFirst({
      where: { userId: parsed.data.userId, courseId: parsed.data.courseId },
    });
    if (existing) return res.json({ certificate: existing });

    const certificate = await prisma.certificate.create({
      data: {
        userId: parsed.data.userId,
        courseId: parsed.data.courseId,
        certificateCode: `CERT-${randomUUID()}`,
      },
    });
    return res.status(201).json({ certificate });
  }),
);

certificatesRouter.delete(
  "/api/certificates/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;

    const existing = await prisma.certificate.findUnique({
      where: { id },
      include: { course: { select: { teachers: { select: { id: true } } } } },
    });

    if (!existing) return res.status(404).json({ message: "Certificate not found" });

    // Ownership check for TEACHER
    if (auth.role === "TEACHER" && !existing.course.teachers.some((t: any) => t.id === auth.uid)) {
      return res.status(403).json({ message: "Forbidden: You don't own the course for this certificate" });
    }

    await prisma.certificate.delete({ where: { id } });
    return res.json({ ok: true, message: "Certificate revoked" });
  }),
);

