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

    const certificates = await prisma.certificate.findMany({
      where: { ...(courseId ? { courseId } : {}), ...(userId ? { userId } : {}) },
      include: { course: { select: { id: true, title: true } }, user: { select: { id: true, name: true, email: true } } },
      orderBy: { issuedAt: "desc" },
    });
    return res.json({ certificates });
  }),
);

const issueCertificateSchema = z.object({
  userId: z.string().min(1),
  courseId: z.string().min(1),
});

certificatesRouter.post(
  "/api/certificates/issue",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = issueCertificateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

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
