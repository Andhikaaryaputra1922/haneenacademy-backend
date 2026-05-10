import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole, ensureCourseEditableByUser } from "../../middlewares/auth.js";
import { upload } from "../../uploads.js";

export const lessonsRouter = Router();

// GET /api/courses/:courseId/lessons — list lessons per course
lessonsRouter.get(
  "/api/courses/:courseId/lessons",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    // Express type defs kadang me-return string | string[] untuk params (tergantung versi/typing),
    // sementara Prisma butuh string.
    const courseId = req.params.courseId as string;

    // Student harus enrolled
    if (auth.role === "STUDENT") {
      const enrolled = await prisma.enrollment.findFirst({
        where: { courseId, studentId: auth.uid, status: { in: ["ACTIVE", "COMPLETED"] } },
      });
      if (!enrolled) return res.status(403).json({ message: "Forbidden" });
    }

    // Teacher hanya bisa lihat course miliknya
    if (auth.role === "TEACHER") {
      const course = await prisma.course.findFirst({ where: { id: courseId, teacherId: auth.uid } });
      if (!course) return res.status(403).json({ message: "Forbidden" });
    }

    const lessons = await prisma.lesson.findMany({
      where: { courseId },
      orderBy: { orderNumber: "asc" },
    });

    return res.json({ lessons });
  }),
);

// POST /api/courses/:courseId/lessons — upload rekaman (teacher only)
lessonsRouter.post(
  "/api/courses/:courseId/lessons",
  upload.single("file"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const courseId = req.params.courseId as string;
    if (!(await ensureCourseEditableByUser(auth, courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      title: z.string().min(1),
      description: z.string().optional(),
      orderNumber: z.coerce.number().int().min(1).optional(),
      isDownloadable: z.coerce.boolean().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    // Hitung orderNumber otomatis kalau tidak diisi
    let orderNumber = parsed.data.orderNumber;
    if (!orderNumber) {
      const last = await prisma.lesson.findFirst({ where: { courseId }, orderBy: { orderNumber: "desc" } });
      orderNumber = (last?.orderNumber ?? 0) + 1;
    }

    const contentUrl = req.file ? `/uploads/${req.file.filename}` : undefined;

    const lesson = await prisma.lesson.create({
      data: {
        courseId,
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        orderNumber,
        type: req.file ? "VIDEO" : "LINK",
        contentUrl: contentUrl ?? null,
        isDownloadable: parsed.data.isDownloadable ?? true,
      },
    });

    return res.status(201).json({ lesson });
  }),
);

// PATCH /api/lessons/:lessonId — edit lesson
lessonsRouter.patch(
  "/api/lessons/:lessonId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const lessonId = req.params.lessonId as string;
    const lesson = await prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) return res.status(404).json({ message: "Lesson not found" });
    if (!(await ensureCourseEditableByUser(auth, lesson.courseId))) return res.status(403).json({ message: "Forbidden" });

    const schema = z.object({
      title: z.string().min(1).optional(),
      description: z.string().optional(),
      orderNumber: z.number().int().min(1).optional(),
      isDownloadable: z.boolean().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const updated = await prisma.lesson.update({
      where: { id: lessonId },
      data: parsed.data,
    });

    return res.json({ lesson: updated });
  }),
);

// DELETE /api/lessons/:lessonId
lessonsRouter.delete(
  "/api/lessons/:lessonId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const lessonId = req.params.lessonId as string;
    const lesson = await prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) return res.status(404).json({ message: "Lesson not found" });
    if (!(await ensureCourseEditableByUser(auth, lesson.courseId))) return res.status(403).json({ message: "Forbidden" });

    await prisma.lesson.delete({ where: { id: lessonId } });
    return res.json({ ok: true });
  }),
);
