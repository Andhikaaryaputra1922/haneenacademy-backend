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

// POST /api/admin/schedules - Create new schedule
schedulesRouter.post(
  "/api/admin/schedules",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const schema = z.object({
      courseId: z.string(),
      date: z.string().transform((val) => new Date(val)),
      startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
      endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
      meetingLink: z.string().url().optional().or(z.literal("")),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const schedule = await prisma.courseSchedule.create({
      data: parsed.data
    });

    return res.status(201).json({ schedule });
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
      data: parsed.data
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
