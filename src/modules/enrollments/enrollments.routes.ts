import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";

export const enrollmentsRouter = Router();

enrollmentsRouter.get(
  "/api/enrollments",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;

    if (auth.role === "STUDENT") {
      const enrollments = await prisma.enrollment.findMany({
        where: { studentId: auth.uid, ...(courseId ? { courseId } : {}) },
        include: { course: true },
        orderBy: { enrolledAt: "desc" },
      });
      return res.json({ enrollments });
    }

    const enrollments = await prisma.enrollment.findMany({
      where: { ...(courseId ? { courseId } : {}) },
      include: { course: true, student: { select: { id: true, name: true, email: true } } },
      orderBy: { enrolledAt: "desc" },
    });
    return res.json({ enrollments });
  }),
);

const completeEnrollmentSchema = z.object({
  enrollmentId: z.string().min(1),
});

enrollmentsRouter.post(
  "/api/enrollments/complete",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = completeEnrollmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const enrollment = await prisma.enrollment.findUnique({ where: { id: parsed.data.enrollmentId } });
    if (!enrollment) return res.status(404).json({ message: "Enrollment not found" });
    if (enrollment.studentId !== auth.uid) return res.status(403).json({ message: "Forbidden" });

    const updated = await prisma.enrollment.update({
      where: { id: enrollment.id },
      data: { status: "COMPLETED", progress: 100, completedAt: new Date() },
    });

    const existingCertificate = await prisma.certificate.findFirst({
      where: { userId: auth.uid, courseId: enrollment.courseId },
    });

    const certificate =
      existingCertificate ??
      (await prisma.certificate.create({
        data: {
          userId: auth.uid,
          courseId: enrollment.courseId,
          certificateCode: `CERT-${randomUUID()}`,
        },
      }));

    return res.json({ enrollment: updated, certificate });
  }),
);
