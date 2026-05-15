import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole, ensureCourseEditableByUser } from "../../middlewares/auth.js";
import { upload } from "../../uploads.js";

export const lessonsRouter = Router();

// POST /api/chapters/:chapterId/lessons - Create lesson (Teacher/Admin)
lessonsRouter.post(
  "/api/chapters/:chapterId/lessons",
  upload.fields([{ name: 'thumbnail', maxCount: 1 }, { name: 'attachment', maxCount: 1 }]),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const { chapterId } = req.params as { chapterId: string };
    const chapter = await prisma.chapter.findUnique({ where: { id: chapterId } });
    if (!chapter) return res.status(404).json({ message: "Chapter not found" });

    if (!(await ensureCourseEditableByUser(auth, chapter.courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      title: z.string().min(1),
      description: z.string().optional(),
      type: z.enum(["VIDEO", "PDF", "PPT", "DOC", "AUDIO", "LINK"]).default("VIDEO"),
      videoUrl: z.string().optional(),
      orderNumber: z.coerce.number().int().optional(),
      isPreview: z.preprocess((v) => v === "true" || v === true, z.boolean()).optional(),
      durationInSeconds: z.coerce.number().int().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    let orderNumber = parsed.data.orderNumber;
    if (orderNumber === undefined) {
      const last = await prisma.lesson.findFirst({
        where: { chapterId },
        orderBy: { orderNumber: "desc" }
      });
      orderNumber = (last?.orderNumber ?? 0) + 1;
    }

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    const thumbnailUrl = files?.thumbnail?.[0] ? `/uploads/${files.thumbnail[0].filename}` : null;
    const attachmentUrl = files?.attachment?.[0] ? `/uploads/${files.attachment[0].filename}` : null;

    const lesson = await prisma.lesson.create({
      data: {
        chapterId,
        title: parsed.data.title,
        description: parsed.data.description,
        type: parsed.data.type as any,
        videoUrl: parsed.data.videoUrl,
        thumbnailUrl,
        attachmentUrl,
        orderNumber,
        isPreview: parsed.data.isPreview ?? false,
        durationInSeconds: parsed.data.durationInSeconds,
      }
    });

    return res.status(201).json({ lesson });
  })
);

// GET /api/lessons/:id - Securely fetch lesson for viewing
lessonsRouter.get(
  "/api/lessons/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const id = req.params.id as string;
    const lesson = await prisma.lesson.findUnique({
      where: { id },
      include: {
        chapter: {
          select: { courseId: true }
        }
      }
    });

    if (!lesson) return res.status(404).json({ message: "Lesson not found" });

    // Validate access
    if (auth.role === "STUDENT" && !lesson.isPreview) {
      const enrolled = await prisma.enrollment.findFirst({
        where: { courseId: lesson.chapter.courseId, studentId: auth.uid }
      });
      if (!enrolled) return res.status(403).json({ message: "Enrollment required to view this lesson" });
    }

    // Include student progress
    const progress = await prisma.lessonProgress.findUnique({
      where: { userId_lessonId: { userId: auth.uid, lessonId: id } }
    });

    return res.json({ lesson, progress });
  })
);

// POST /api/lessons/:id/progress - Update learning progress
lessonsRouter.post(
  "/api/lessons/:id/progress",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const id = req.params.id as string;
    const schema = z.object({
      watchedSeconds: z.number().int().min(0).optional(),
      isCompleted: z.boolean().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const progress = await prisma.lessonProgress.upsert({
      where: { userId_lessonId: { userId: auth.uid, lessonId: id } },
      create: {
        userId: auth.uid,
        lessonId: id,
        watchedSeconds: parsed.data.watchedSeconds ?? 0,
        isCompleted: parsed.data.isCompleted ?? false,
      },
      update: {
        watchedSeconds: parsed.data.watchedSeconds,
        isCompleted: parsed.data.isCompleted,
        lastWatchedAt: new Date(),
      }
    });

    return res.json({ progress });
  })
);

// PATCH /api/lessons/:id - Update lesson metadata
lessonsRouter.patch(
  "/api/lessons/:id",
  upload.fields([{ name: 'thumbnail', maxCount: 1 }, { name: 'attachment', maxCount: 1 }]),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = req.params.id as string;
    const lesson = await prisma.lesson.findUnique({
      where: { id },
      include: { chapter: true }
    });
    if (!lesson) return res.status(404).json({ message: "Lesson not found" });

    if (!(await ensureCourseEditableByUser(auth, lesson.chapter.courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      title: z.string().min(1).optional(),
      description: z.string().optional(),
      videoUrl: z.string().optional(),
      orderNumber: z.coerce.number().int().optional(),
      isPreview: z.preprocess((v) => v === "true" || v === true, z.boolean()).optional(),
      status: z.string().optional(),
      durationInSeconds: z.coerce.number().int().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    const updateData: any = { ...parsed.data };
    
    if (files?.thumbnail?.[0]) updateData.thumbnailUrl = `/uploads/${files.thumbnail[0].filename}`;
    if (files?.attachment?.[0]) updateData.attachmentUrl = `/uploads/${files.attachment[0].filename}`;

    const updated = await prisma.lesson.update({
      where: { id },
      data: updateData
    });

    return res.json({ lesson: updated });
  })
);

// DELETE /api/lessons/:id
lessonsRouter.delete(
  "/api/lessons/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = req.params.id as string;
    const lesson = await prisma.lesson.findUnique({
      where: { id },
      include: { chapter: true }
    });
    if (!lesson) return res.status(404).json({ message: "Lesson not found" });

    if (!(await ensureCourseEditableByUser(auth, lesson.chapter.courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    await prisma.lesson.delete({ where: { id } });
    return res.json({ message: "Lesson deleted" });
  })
);
