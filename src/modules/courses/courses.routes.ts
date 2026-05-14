import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole, ensureCourseEditableByUser } from "../../middlewares/auth.js";
import { upload } from "../../uploads.js";

export const coursesRouter = Router();

// GET /api/courses - List all courses (with optional filters)
coursesRouter.get(
  "/api/courses",
  asyncHandler(async (req, res) => {
    const { category, level, status } = req.query;
    
    const courses = await prisma.course.findMany({
      where: {
        ...(category && { category: String(category) }),
        ...(level && { level: String(level) as any }),
        ...(status && { status: String(status) as any }),
      },
      include: {
        teacher: { select: { id: true, name: true, email: true } },
        _count: { select: { chapters: true, enrollments: true } }, // Verify: chapters is now countable
      },
      orderBy: { createdAt: "desc" },
    });

    return res.json({ courses });
  }),
);

// POST /api/courses - Create a course (Teacher/Admin)
coursesRouter.post(
  "/api/courses",
  upload.single("thumbnail"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      title: z.string().min(3),
      slug: z.string().min(3),
      description: z.string().min(10),
      category: z.string(),
      level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).default("BEGINNER"),
      price: z.coerce.number().nonnegative().default(0),
      discountPrice: z.coerce.number().nonnegative().optional(),
      accessType: z.enum(["FREE", "PREMIUM", "SUBSCRIPTION", "PRIVATE"]).default("PREMIUM"),
      duration: z.string().optional(),
      language: z.string().default("Indonesian"),
      prerequisites: z.string().optional(),
      targetAudience: z.string().optional(),
      hasCertificate: z.coerce.boolean().default(true),
      requireExam: z.coerce.boolean().default(false),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const thumbnailUrl = req.file ? `/uploads/${req.file.filename}` : null;
    const teacherId = auth.role === "TEACHER" ? auth.uid : (req.body.teacherId || auth.uid);

    const course = await prisma.course.create({
      data: {
        ...parsed.data,
        thumbnailUrl,
        teacherId,
        status: "DRAFT",
      },
    });

    return res.status(201).json({ course });
  }),
);

// GET /api/courses/:courseId - Get full course details
coursesRouter.get(
  "/api/courses/:courseId",
  asyncHandler(async (req, res) => {
    const courseId = String(req.params.courseId);
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      include: {
        teacher: { select: { id: true, name: true, email: true, bio: true, image: true } },
        chapters: {
          orderBy: { orderNumber: "asc" },
          include: {
            lessons: {
              orderBy: { orderNumber: "asc" },
              select: { id: true, title: true, type: true, isPreview: true, durationInSeconds: true }
            }
          }
        },
        _count: { select: { enrollments: true } },
      },
    });

    if (!course) return res.status(404).json({ message: "Course not found" });
    return res.json({ course });
  }),
);

// PATCH /api/courses/:courseId - Update course (Owner/Admin)
coursesRouter.patch(
  "/api/courses/:courseId",
  upload.single("thumbnail"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = req.params.courseId as string;
    if (!(await ensureCourseEditableByUser(auth, courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      title: z.string().min(3).optional(),
      slug: z.string().min(3).optional(),
      description: z.string().min(10).optional(),
      category: z.string().optional(),
      level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]).optional(),
      price: z.coerce.number().nonnegative().optional(),
      discountPrice: z.coerce.number().nonnegative().optional(),
      accessType: z.enum(["FREE", "PREMIUM", "SUBSCRIPTION", "PRIVATE"]).optional(),
      duration: z.string().optional(),
      language: z.string().optional(),
      prerequisites: z.string().optional(),
      targetAudience: z.string().optional(),
      hasCertificate: z.coerce.boolean().optional(),
      requireExam: z.coerce.boolean().optional(),
      status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const updateData: any = { ...parsed.data };
    if (req.file) updateData.thumbnailUrl = `/uploads/${req.file.filename}`;

    const updated = await prisma.course.update({
      where: { id: courseId },
      data: updateData,
    });

    return res.json({ course: updated });
  }),
);

// POST /api/courses/:courseId/enroll - Student enrollment
coursesRouter.post(
  "/api/courses/:courseId/enroll",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || auth.role !== "STUDENT") return res.status(403).json({ message: "Only students can enroll" });

    const courseId = req.params.courseId as string;
    const course = await prisma.course.findUnique({ where: { id: courseId } });
    if (!course) return res.status(404).json({ message: "Course not found" });

    // In a real app, you'd check payment/subscription here
    // For now, let's just enroll them
    const enrollment = await prisma.enrollment.upsert({
      where: { studentId_courseId: { studentId: auth.uid, courseId } },
      create: { studentId: auth.uid, courseId, status: "ACTIVE", progress: 0 },
      update: { status: "ACTIVE" }
    });

    return res.json({ enrollment });
  }),
);

// DELETE /api/courses/:courseId (Owner/Admin)
coursesRouter.delete(
  "/api/courses/:courseId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = req.params.courseId as string;
    if (!(await ensureCourseEditableByUser(auth, courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    await prisma.course.delete({ where: { id: courseId } });
    return res.json({ message: "Course deleted successfully" });
  }),
);

// =========================
// Admin Operations
// =========================

// PUT /api/admin/courses/:id/status
coursesRouter.put(
  "/api/admin/courses/:id/status",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || auth.role !== "ADMIN") return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;
    const { status } = req.body;
    
    if (!status || !["DRAFT", "PUBLISHED", "ARCHIVED"].includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    const updated = await prisma.course.update({
      where: { id },
      data: { status }
    });

    return res.json({ course: updated });
  })
);

// PUT /api/admin/courses/:id/teacher
coursesRouter.put(
  "/api/admin/courses/:id/teacher",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || auth.role !== "ADMIN") return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;
    const { teacherId } = req.body;

    const updated = await prisma.course.update({
      where: { id },
      data: { teacherId: teacherId || null }
    });

    return res.json({ course: updated });
  })
);

// DELETE /api/admin/courses/:id
coursesRouter.delete(
  "/api/admin/courses/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || auth.role !== "ADMIN") return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;

    await prisma.course.delete({
      where: { id }
    });

    return res.json({ success: true });
  })
);
