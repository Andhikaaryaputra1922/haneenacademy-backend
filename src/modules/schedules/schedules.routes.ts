import { Router } from "express";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { z } from "zod";

export const schedulesRouter = Router();

// GET /api/admin/schedules - List all schedules
schedulesRouter.get(
  "/api/admin/schedules",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schedules = await prisma.courseSchedule.findMany({
      include: {
        course: {
          select: {
            title: true,
            teachers: { where: { isActive: true }, select: { id: true, name: true } }
          }
        }
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }]
    });

    return res.json({ schedules });
  })
);

// POST /api/admin/schedules - Create new schedule (Teachers can also create for their courses)
schedulesRouter.post(
  "/api/admin/schedules",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN", "TEACHER"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      courseId: z.string(),
      batchId: z.string().optional(),
      topic: z.string().optional(),
      date: z.string().transform((val) => new Date(val)),
      startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
      endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
      meetingLink: z.string().url().optional().or(z.literal("")),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    // Verify ownership if teacher
    if (auth.role === "TEACHER") {
      const course = await prisma.course.findUnique({
        where: { id: parsed.data.courseId },
        select: { teachers: { select: { id: true } } }
      });
      if (!course || !course.teachers.some((t: any) => t.id === auth.uid)) {
        return res.status(403).json({ message: "Not your course" });
      }
    }

    const schedule = await prisma.courseSchedule.create({
      data: parsed.data,
      include: {
        course: { select: { title: true } },
        batch: { select: { name: true } }
      }
    });

    return res.status(201).json({ schedule });
  })
);

// GET /api/teacher/schedules - List schedules for teacher's courses
schedulesRouter.get(
  "/api/teacher/schedules",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schedules = await prisma.courseSchedule.findMany({
      where: {
        course: { teachers: { some: { id: auth.uid } } }
      },
      include: {
        course: { select: { title: true } },
        batch: { select: { name: true } }
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }]
    });

    return res.json({ schedules });
  })
);

// PATCH /api/admin/schedules/:id - Update schedule
schedulesRouter.patch(
  "/api/admin/schedules/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = req.params.id as string;
    const schema = z.object({
      date: z.string().transform((val) => new Date(val)).optional(),
      startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
      endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
      meetingLink: z.string().url().optional().or(z.literal("")),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const updated = await prisma.courseSchedule.update({
      where: { id },
      data: {
        ...parsed.data,
        topic: req.body.topic || undefined,
        batchId: req.body.batchId || undefined
      }
    });

    return res.json({ schedule: updated });
  })
);

// DELETE /api/admin/schedules/bulk/expired - Delete all expired schedules
schedulesRouter.delete(
  "/api/admin/schedules/bulk/expired",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const result = await prisma.courseSchedule.deleteMany({
      where: { date: { lt: new Date() } }
    });

    return res.json({ deleted: result.count });
  })
);

// DELETE /api/admin/schedules/:id - Delete single schedule
schedulesRouter.delete(
  "/api/admin/schedules/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = req.params.id as string;
    await prisma.courseSchedule.delete({ where: { id } });

    return res.json({ message: "Schedule deleted" });
  })
);

// GET /api/student/schedules - List schedules for student's enrolled courses
schedulesRouter.get(
  "/api/student/schedules",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["STUDENT"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    // 1. Get student's enrollments to find courseIds and batchIds
    const enrollments = await prisma.enrollment.findMany({
      where: { studentId: auth.uid, status: "ACTIVE" },
      select: { courseId: true, batchId: true }
    });

    const courseIds = enrollments.map(e => e.courseId);
    const batchIds = enrollments.map(e => e.batchId).filter(Boolean) as string[];

    // 2. Find schedules for those courses
    // A schedule is visible if it matches the student's batch OR if it has no batch assigned (global for the course)
    const schedules = await prisma.courseSchedule.findMany({
      where: {
        courseId: { in: courseIds },
        OR: [
          { batchId: null },
          { batchId: { in: batchIds } }
        ]
      },
      include: {
        course: { 
          select: { 
            title: true,
            teachers: { where: { isActive: true }, select: { id: true, name: true } }
          } 
        },
        batch: { select: { name: true } }
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }]
    });

    return res.json({ schedules });
  })
);
