import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";

export const coursesRouter = Router();

coursesRouter.get(
  "/api/courses",
  asyncHandler(async (_req, res) => {
    const courses = await prisma.course.findMany({
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        _count: { select: { lessons: true, enrollments: true, assignments: true, quizzes: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.json({ courses });
  }),
);

const createCourseSchema = z.object({
  title: z.string().min(3),
  slug: z.string().min(3),
  description: z.string().min(10),
  category: z.string().min(2),
  level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).default("BEGINNER"),
  teacherId: z.string().min(1).optional(),
  isPremium: z.boolean().default(false),
  price: z.number().nonnegative().default(0),
});

coursesRouter.post(
  "/api/courses",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (auth.role !== "TEACHER" && auth.role !== "ADMIN") return res.status(403).json({ message: "Forbidden" });

    const parsed = createCourseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const payload = parsed.data;
    const teacherId = auth.role === "TEACHER" ? auth.uid : payload.teacherId ?? null;
    if (!teacherId) return res.status(400).json({ message: "teacherId is required for ADMIN" });

    const course = await prisma.course.create({
      data: {
        title: payload.title,
        slug: payload.slug,
        description: payload.description,
        category: payload.category,
        level: payload.level,
        isPremium: payload.isPremium,
        price: payload.price,
        teacherId,
        status: "DRAFT",
      },
    });

    return res.status(201).json({ course });
  }),
);

coursesRouter.get(
  "/api/courses/:courseId",
  asyncHandler(async (req, res) => {
    const courseId = String(req.params.courseId);
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        _count: { select: { lessons: true, enrollments: true, assignments: true, quizzes: true } },
      },
    });
    if (!course) return res.status(404).json({ message: "Course not found" });
    return res.json({ course });
  }),
);

coursesRouter.post(
  "/api/courses/:courseId/enroll",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const courseId = String(req.params.courseId);
    const existing = await prisma.enrollment.findUnique({
      where: { studentId_courseId: { studentId: auth.uid, courseId } },
    });
    if (existing) return res.json({ enrollment: existing });

    const enrollment = await prisma.enrollment.create({
      data: { studentId: auth.uid, courseId, status: "ACTIVE", progress: 0 },
    });
    return res.status(201).json({ enrollment });
  }),
);

// =========================
// Admin: Moderasi Course
// =========================

const updateCourseStatusSchema = z.object({
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
});

coursesRouter.put(
  "/api/admin/courses/:courseId/status",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const courseId = String(req.params.courseId);
    const parsed = updateCourseStatusSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const existing = await prisma.course.findUnique({ where: { id: courseId } });
    if (!existing) return res.status(404).json({ message: "Course not found" });

    const updated = await prisma.course.update({
      where: { id: courseId },
      data: { status: parsed.data.status },
    });

    return res.json({ course: updated });
  }),
);
