import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole, ensureCourseEditableByUser } from "../../middlewares/auth.js";

export const chaptersRouter = Router();

// GET /api/courses/:courseId/chapters - List chapters and their lessons
chaptersRouter.get(
  "/api/courses/:courseId/chapters",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = req.params.courseId as string;

    // RBAC: Students must be enrolled or course must be public
    if (auth.role === "STUDENT") {
      const enrollment = await prisma.enrollment.findFirst({
        where: { courseId, studentId: auth.uid }
      });
      // If not enrolled, they can only see "isPreview" lessons later, but let's allow seeing the syllabus
      // to encourage enrollment.
    }

    const isTeacherOrAdmin = auth.role === "TEACHER" || auth.role === "ADMIN";
    
    const lessonSelect: any = {
      id: true,
      title: true,
      type: true,
      durationInSeconds: true,
      isPreview: true,
      orderNumber: true,
      status: true,
      description: true,
      createdAt: true,
    };
    
    if (isTeacherOrAdmin) {
      lessonSelect.videoUrl = true;
      lessonSelect.attachmentUrl = true;
    }

    const chapters = await prisma.chapter.findMany({
      where: { courseId },
      orderBy: { orderNumber: "asc" },
      include: {
        lessons: {
          orderBy: { orderNumber: "asc" },
          select: lessonSelect
        }
      }
    });

    return res.json({ chapters });
  })
);

// POST /api/courses/:courseId/chapters - Create a new chapter (Teacher/Admin)
chaptersRouter.post(
  "/api/courses/:courseId/chapters",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const courseId = req.params.courseId as string;
    if (!(await ensureCourseEditableByUser(auth, courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      title: z.string().min(1),
      description: z.string().optional(),
      orderNumber: z.number().int().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    let orderNumber = parsed.data.orderNumber;
    if (orderNumber === undefined) {
      const last = await prisma.chapter.findFirst({
        where: { courseId },
        orderBy: { orderNumber: "desc" }
      });
      orderNumber = (last?.orderNumber ?? 0) + 1;
    }

    const chapter = await prisma.chapter.create({
      data: {
        courseId,
        title: parsed.data.title,
        description: parsed.data.description,
        orderNumber,
      }
    });

    return res.status(201).json({ chapter });
  })
);

// PATCH /api/chapters/:id - Update chapter
chaptersRouter.patch(
  "/api/chapters/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = req.params.id as string;
    const chapter = await prisma.chapter.findUnique({ where: { id } });
    if (!chapter) return res.status(404).json({ message: "Chapter not found" });

    if (!(await ensureCourseEditableByUser(auth, chapter.courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      title: z.string().min(1).optional(),
      description: z.string().optional(),
      orderNumber: z.number().int().optional(),
      status: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const updated = await prisma.chapter.update({
      where: { id },
      data: parsed.data
    });

    return res.json({ chapter: updated });
  })
);

// DELETE /api/chapters/:id
chaptersRouter.delete(
  "/api/chapters/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = req.params.id as string;
    const chapter = await prisma.chapter.findUnique({ where: { id } });
    if (!chapter) return res.status(404).json({ message: "Chapter not found" });

    if (!(await ensureCourseEditableByUser(auth, chapter.courseId))) {
      return res.status(403).json({ message: "Forbidden" });
    }

    await prisma.chapter.delete({ where: { id } });
    return res.json({ message: "Chapter deleted" });
  })
);
