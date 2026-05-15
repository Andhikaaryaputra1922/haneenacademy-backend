import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";

export const packagesRouter = Router();

// ═══════════════════════════════════════════════════════
// PUBLIC — Etalase untuk Siswa
// ═══════════════════════════════════════════════════════

// GET /api/packages/store — Ambil semua paket aktif beserta mapel & guru
packagesRouter.get(
  "/api/packages/store",
  asyncHandler(async (req, res) => {
    const packages = await prisma.package.findMany({
      where: { isActive: true },
      include: {
        packageCourses: {
          include: {
            course: {
              select: {
                id: true,
                title: true,
                description: true,
                thumbnailUrl: true,
                teachers: { where: { isActive: true }, select: { id: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: { price: "asc" },
    });
    return res.json({ packages });
  })
);

// GET /api/packages/store/:id — Detail satu paket untuk publik
packagesRouter.get(
  "/api/packages/store/:id",
  asyncHandler(async (req, res) => {
    const pkg = await prisma.package.findUnique({
      where: { id: req.params.id as string, isActive: true },
      include: {
        packageCourses: {
          include: {
            course: {
              include: {
                chapters: {
                  include: { lessons: { orderBy: { orderNumber: "asc" } } },
                  orderBy: { orderNumber: "asc" },
                },
                teachers: { where: { isActive: true }, select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });

    if (!pkg) return res.status(404).json({ message: "Package not found" });
    return res.json({ package: pkg });
  })
);

// ═══════════════════════════════════════════════════════
// ADMIN — Manajemen Paket
// ═══════════════════════════════════════════════════════

const packageSchema = z.object({
  name:           z.string().min(2),
  description:    z.string().optional(),
  price:          z.coerce.number().nonnegative(),
  defaultLessonLimit: z.coerce.number().int().nonnegative().default(0), // 0 = selamanya
  isActive:       z.coerce.boolean().optional().default(true),
  courseIds:      z.array(z.string()).optional().default([]),
});

// POST /api/admin/packages — Buat paket baru
packagesRouter.post(
  "/api/admin/packages",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = packageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const { courseIds, ...data } = parsed.data;

    const pkg = await prisma.package.create({
      data: {
        ...data,
        packageCourses: {
          create: courseIds.map((id) => ({ courseId: id })),
        },
      },
      include: {
        packageCourses: {
          include: {
            course: {
              include: { teachers: { where: { isActive: true }, select: { id: true, name: true } } },
            },
          },
        },
      },
    });

    return res.status(201).json({ package: pkg });
  })
);

// GET /api/admin/packages — Daftar semua paket (+ mapel + guru)
packagesRouter.get(
  "/api/admin/packages",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packages = await prisma.package.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        packageCourses: {
          include: {
            course: {
              include: { teachers: { where: { isActive: true }, select: { id: true, name: true } } },
            },
          },
        },
      },
    });

    return res.json({ packages });
  })
);

// GET /api/admin/packages/:id — Detail satu paket
packagesRouter.get(
  "/api/admin/packages/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const pkg = await prisma.package.findUnique({
      where: { id: req.params.id as string },
      include: {
        packageCourses: {
          include: {
            course: {
              include: { teachers: { where: { isActive: true }, select: { id: true, name: true } } },
            },
          },
        },
      },
    });

    if (!pkg) return res.status(404).json({ message: "Package not found" });
    return res.json({ package: pkg });
  })
);

// PUT /api/admin/packages/:id — Update paket (termasuk sync courseIds)
packagesRouter.put(
  "/api/admin/packages/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = packageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ errors: parsed.error.issues });

    const { courseIds, ...data } = parsed.data;
    const id = req.params.id as string;

    // Hapus semua relasi mapel lama, lalu buat ulang sesuai courseIds baru
    await prisma.packageCourse.deleteMany({ where: { packageId: id } });

    const updated = await prisma.package.update({
      where: { id },
      data: {
        ...data,
        packageCourses: {
          create: courseIds.map((cid) => ({ courseId: cid })),
        },
      },
      include: {
        packageCourses: {
          include: {
            course: {
              include: { teachers: { where: { isActive: true }, select: { id: true, name: true } } },
            },
          },
        },
      },
    });

    return res.json({ package: updated });
  })
);

// DELETE /api/admin/packages/:id — Hapus paket beserta semua relasinya
packagesRouter.delete(
  "/api/admin/packages/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;

    // 1. Hapus relasi mapel dalam paket
    await prisma.packageCourse.deleteMany({ where: { packageId: id } });

    // 2. Hapus enrollment siswa untuk paket ini
    await prisma.packageEnrollment.deleteMany({ where: { packageId: id } });

    // 3. Putuskan referensi transaksi (histori tetap ada, packageId di-null-kan)
    await prisma.transaction.updateMany({
      where: { packageId: id },
      data:  { packageId: null },
    });

    // 4. Baru hapus paket
    await prisma.package.delete({ where: { id } });

    return res.json({ message: "Package deleted successfully" });
  })
);
