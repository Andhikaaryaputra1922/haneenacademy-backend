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

// GET /api/student/materials - Daftar materi & rekaman (gated by package/course enrollment)
enrollmentsRouter.get(
  "/api/student/materials",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    // Ambil semua course yang di-enroll secara langsung
    const directEnrollments = await prisma.enrollment.findMany({
      where: { studentId: auth.uid, status: "ACTIVE" },
      select: { courseId: true },
    });

    // Ambil semua paket yang aktif
    const activePackages = await prisma.packageEnrollment.findMany({
      where: {
        studentId: auth.uid,
        status: "ACTIVE",
        OR: [
          { expiresAt: null },
          { expiresAt: { gt: new Date() } }
        ]
      },
      include: {
        package: {
          include: {
            packageCourses: { select: { courseId: true } }
          }
        }
      }
    });

    const accessibleCourseIds = new Set([
      ...directEnrollments.map(e => e.courseId),
      ...activePackages.flatMap(p => p.package.packageCourses.map(pc => pc.courseId))
    ]);

    if (accessibleCourseIds.size === 0) {
      return res.json({ courses: [] });
    }

    // Ambil hanya course yang bisa diakses
    const courses = await prisma.course.findMany({
      where: { id: { in: Array.from(accessibleCourseIds) }, status: "PUBLISHED" },
      include: {
        chapters: {
          orderBy: { orderNumber: "asc" },
          include: {
            lessons: {
              orderBy: { orderNumber: "asc" },
            },
          },
        },
      },
    });

    const mappedCourses = courses.map((course) => ({
      id: course.id,
      title: course.title,
      chapters: course.chapters.map((chapter) => ({
        ...chapter,
        lessons: chapter.lessons.map((lesson) => ({
          ...lesson,
          isLocked: false,
        })),
      })),
    }));

    return res.json({ courses: mappedCourses });
  })
);

// GET /api/student/my-packages - Cek apakah siswa punya paket aktif
enrollmentsRouter.get(
  "/api/student/my-packages",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const activePackagesData = await prisma.packageEnrollment.findMany({
      where: {
        studentId: auth.uid,
        status: "ACTIVE",
        OR: [
          { expiresAt: null },
          { expiresAt: { gt: new Date() } }
        ]
      },
      include: { package: true }
    });

    const now = new Date();
    const activePackages = activePackagesData.map(enrollment => {
      let daysRemaining = null;
      if (enrollment.expiresAt) {
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const expireDate = new Date(enrollment.expiresAt.getFullYear(), enrollment.expiresAt.getMonth(), enrollment.expiresAt.getDate());
        daysRemaining = Math.max(0, Math.round((expireDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)));
      }
      return {
        enrollmentId: enrollment.id,
        status: enrollment.status,
        package: { name: enrollment.package.name, price: Number(enrollment.package.price) },
        expiresAt: enrollment.expiresAt,
        daysRemaining
      };
    });

    return res.json({ hasActivePackage: activePackages.length > 0, activePackages });
  })
);
