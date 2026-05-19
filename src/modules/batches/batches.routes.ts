import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth } from "../../middlewares/auth.js";
import { requireRole } from "../../middlewares/auth.js";
import { prisma } from "../../prisma.js";

export const batchesRouter = Router();

const batchSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  maxStudents: z.coerce.number().int().positive().optional().default(50),
  isActive: z.coerce.boolean().optional().default(true),
});

// GET /api/batches
batchesRouter.get(
  "/api/batches",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const includePackages = req.query.includePackages === "true";
    const courseId = req.query.courseId as string | undefined;

    const batches = await prisma.batch.findMany({
      where: courseId ? {
        enrollments: { some: { courseId } }
      } : {},
      include: {
        _count: { select: { packages: true } },
        ...(includePackages ? { packages: { include: { packageCourses: true } } } : {}),
      },
      orderBy: { createdAt: "desc" },
    });

    // Count distinct students per batch instead of total enrollment records
    const enrollments = await prisma.enrollment.findMany({
      where: { batchId: { in: batches.map((b) => b.id) } },
      distinct: ["batchId", "studentId"],
      select: { batchId: true },
    });

    const studentCountMap = enrollments.reduce((acc, curr) => {
      if (curr.batchId) {
        acc[curr.batchId] = (acc[curr.batchId] || 0) + 1;
      }
      return acc;
    }, {} as Record<string, number>);

    const batchesWithDistinctCount = batches.map((b) => ({
      ...b,
      _count: {
        ...b._count,
        enrollments: studentCountMap[b.id] || 0,
      },
    }));

    return res.json({ batches: batchesWithDistinctCount });
  }),
);

// POST /api/batches
batchesRouter.post(
  "/api/batches",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = batchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Payload tidak valid", errors: parsed.error.issues });

    const batch = await prisma.batch.create({
      data: {
        name: parsed.data.name,
        description: parsed.data.description,
        startDate: parsed.data.startDate ? new Date(parsed.data.startDate) : undefined,
        endDate: parsed.data.endDate ? new Date(parsed.data.endDate) : undefined,
        maxStudents: parsed.data.maxStudents || 50,
        isActive: parsed.data.isActive ?? true,
      },
    });

    return res.status(201).json({ batch });
  }),
);

// PATCH /api/batches/:batchId
batchesRouter.patch(
  "/api/batches/:batchId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const batchId = String(req.params.batchId);
    const batch = await prisma.batch.findUnique({ where: { id: batchId } });
    if (!batch) return res.status(404).json({ message: "Batch tidak ditemukan" });

    const parsed = batchSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Payload tidak valid", errors: parsed.error.issues });

    const updated = await prisma.batch.update({
      where: { id: batchId },
      data: {
        name: parsed.data.name,
        description: parsed.data.description,
        startDate: parsed.data.startDate ? new Date(parsed.data.startDate) : undefined,
        endDate: parsed.data.endDate ? new Date(parsed.data.endDate) : undefined,
        maxStudents: parsed.data.maxStudents,
        isActive: parsed.data.isActive,
      },
    });

    return res.json({ batch: updated });
  }),
);

// DELETE /api/batches/:batchId
batchesRouter.delete(
  "/api/batches/:batchId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const batchId = String(req.params.batchId);
    await prisma.batch.delete({ where: { id: batchId } });
    return res.json({ ok: true });
  }),
);
