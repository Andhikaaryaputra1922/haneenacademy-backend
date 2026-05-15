import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";

export const announcementsRouter = Router();

announcementsRouter.get(
  "/api/announcements",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;

    const announcements = await prisma.announcement.findMany({
      where: { ...(courseId ? { courseId } : {}) },
      include: {
        course: { select: { id: true, title: true } },
        author: { select: { id: true, name: true, email: true, role: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return res.json({ announcements });
  }),
);

const createAnnouncementSchema = z.object({
  courseId: z.string().min(1).optional(),
  title: z.string().min(3),
  content: z.string().min(10),
});

announcementsRouter.post(
  "/api/announcements",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = createAnnouncementSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const courseId = parsed.data.courseId ?? null;

    if (auth.role === "TEACHER") {
      if (!courseId) return res.status(400).json({ message: "courseId is required for TEACHER" });
      const course = await prisma.course.findUnique({ where: { id: courseId }, select: { teachers: { select: { id: true } } } });
      if (!course) return res.status(404).json({ message: "Course not found" });
      if (!course.teachers.some((t: any) => t.id === auth.uid)) return res.status(403).json({ message: "Forbidden" });
    }

    const announcement = await prisma.announcement.create({
      data: { courseId, title: parsed.data.title, content: parsed.data.content, authorId: auth.uid },
    });

    return res.status(201).json({ announcement });
  }),
);
