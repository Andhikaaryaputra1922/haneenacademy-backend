import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { getActivePackageCourseLimits } from "./package-access.js";

export const packagesRouter = Router();

// =========================
// Public / Student: Etalase Paket
// =========================

packagesRouter.get(
  "/api/packages/store",
  asyncHandler(async (req, res) => {
    const packages = await prisma.package.findMany({
      where: { isActive: true },
      include: {
        packageCourses: {
          include: {
            course: {
              select: { id: true, title: true, category: true, thumbnailUrl: true }
            }
          }
        }
      },
      orderBy: { price: "asc" }
    });

    return res.json({ packages });
  })
);

packagesRouter.get(
  "/api/packages/store/:packageId",
  asyncHandler(async (req, res) => {
    const packageId = req.params.packageId as string;

    const pkg = await prisma.package.findFirst({
      where: { id: packageId, isActive: true },
      include: {
        packageCourses: {
          include: {
            course: {
              select: { 
                id: true, 
                title: true, 
                category: true, 
                thumbnailUrl: true,
                teacher: { select: { name: true } },
                chapters: {
                  orderBy: { orderNumber: "asc" },
                  include: {
                    lessons: {
                      select: { id: true, title: true, orderNumber: true, type: true },
                      orderBy: { orderNumber: "asc" }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });

    if (!pkg) return res.status(404).json({ message: "Package not found" });

    return res.json({ package: pkg });
  })
);

// =========================
// Admin
// =========================

const packageCreateSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  price: z.coerce.number().nonnegative().optional(),
  // 0/negatif = unlimited
  defaultLessonLimit: z.coerce.number().int().optional(),
  isActive: z.coerce.boolean().optional(),
});

packagesRouter.post(
  "/api/admin/packages",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = packageCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const p = await prisma.package.create({
      data: {
        name: parsed.data.name,
        description: parsed.data.description,
        price: parsed.data.price ?? 0,
        defaultLessonLimit: parsed.data.defaultLessonLimit ?? 0,
        isActive: parsed.data.isActive ?? true,
      },
    });
    return res.status(201).json({ package: p });
  }),
);

packagesRouter.get(
  "/api/admin/packages",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const pkgs = await prisma.package.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        packageCourses: { include: { course: { select: { id: true, title: true } } } },
      },
    });
    return res.json({ packages: pkgs });
  }),
);

const mapCourseSchema = z.object({
  courseId: z.string().min(1),
  lessonLimit: z.coerce.number().int().optional(), // override, optional
});

packagesRouter.post(
  "/api/admin/packages/:packageId/courses",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;
    const parsed = mapCourseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const linked = await prisma.packageCourse.upsert({
      where: { packageId_courseId: { packageId, courseId: parsed.data.courseId } },
      update: { lessonLimit: parsed.data.lessonLimit },
      create: { packageId, courseId: parsed.data.courseId, lessonLimit: parsed.data.lessonLimit },
    });
    return res.status(201).json({ packageCourse: linked });
  }),
);

packagesRouter.delete(
  "/api/admin/packages/:packageId/courses/:courseId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;
    const courseId = req.params.courseId as string;
    await prisma.packageCourse.delete({ where: { packageId_courseId: { packageId, courseId } } });
    return res.json({ ok: true });
  }),
);

// =========================
// Admin: Edit paket
// =========================

const packageUpdateSchema = z.object({
  name: z.string().min(2).optional(),
  description: z.string().optional(),
  price: z.coerce.number().nonnegative().optional(),
  defaultLessonLimit: z.coerce.number().int().optional(),
  isActive: z.coerce.boolean().optional(),
});

packagesRouter.put(
  "/api/admin/packages/:packageId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;
    const parsed = packageUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const existing = await prisma.package.findUnique({ where: { id: packageId } });
    if (!existing) return res.status(404).json({ message: "Package not found" });

    const updated = await prisma.package.update({
      where: { id: packageId },
      data: {
        ...(parsed.data.name !== undefined && { name: parsed.data.name }),
        ...(parsed.data.description !== undefined && { description: parsed.data.description }),
        ...(parsed.data.price !== undefined && { price: parsed.data.price }),
        ...(parsed.data.defaultLessonLimit !== undefined && { defaultLessonLimit: parsed.data.defaultLessonLimit }),
        ...(parsed.data.isActive !== undefined && { isActive: parsed.data.isActive }),
      },
    });
    return res.json({ package: updated });
  }),
);

// =========================
// Admin: Soft-delete paket (set isActive = false)
// =========================

packagesRouter.delete(
  "/api/admin/packages/:packageId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;
    const existing = await prisma.package.findUnique({ where: { id: packageId } });
    if (!existing) return res.status(404).json({ message: "Package not found" });

    await prisma.package.update({ where: { id: packageId }, data: { isActive: false } });
    return res.json({ ok: true, message: "Paket dinonaktifkan" });
  }),
);

// =========================
// Admin: Daftar siswa dalam satu paket
// =========================

packagesRouter.get(
  "/api/admin/packages/:packageId/students",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;

    const enrollments = await prisma.packageEnrollment.findMany({
      where: { packageId },
      include: {
        student: { select: { id: true, name: true, email: true, phone: true, school: true, image: true } },
      },
      orderBy: { startedAt: "desc" },
    });

    return res.json({
      students: enrollments.map((e) => ({
        ...e.student,
        enrollmentId: e.id,
        status: e.status,
        startedAt: e.startedAt,
        expiresAt: e.expiresAt,
      })),
    });
  }),
);

// =========================
// Admin: Assign siswa ke paket
// =========================

const assignStudentSchema = z.object({
  studentId: z.string().min(1),
  expiresAt: z.coerce.date().optional(),
});

packagesRouter.post(
  "/api/admin/packages/:packageId/students",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;
    const parsed = assignStudentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const studentId = parsed.data.studentId;

    // Pastikan paket ada dan aktif
    const pkg = await prisma.package.findUnique({
      where: { id: packageId },
      select: { id: true, isActive: true, packageCourses: { select: { courseId: true } } },
    });
    if (!pkg || !pkg.isActive) return res.status(404).json({ message: "Package not found or inactive" });

    // Pastikan user ada dan role STUDENT
    const student = await prisma.user.findUnique({ where: { id: studentId }, select: { id: true, role: true } });
    if (!student) return res.status(404).json({ message: "Student not found" });
    if (student.role !== "STUDENT") return res.status(400).json({ message: "User bukan STUDENT" });

    // Upsert PackageEnrollment
    const enrollment = await prisma.packageEnrollment.upsert({
      where: { studentId_packageId: { studentId, packageId } },
      update: { status: "ACTIVE", expiresAt: parsed.data.expiresAt ?? null },
      create: { studentId, packageId, status: "ACTIVE", expiresAt: parsed.data.expiresAt ?? null },
    });

    // Auto-enroll ke semua course dalam paket
    await Promise.all(
      pkg.packageCourses.map((pc: { courseId: string }) =>
        prisma.enrollment.upsert({
          where: { studentId_courseId: { studentId, courseId: pc.courseId } },
          update: { status: "ACTIVE" },
          create: { studentId, courseId: pc.courseId, status: "ACTIVE" },
        }),
      ),
    );

    return res.status(201).json({ packageEnrollment: enrollment });
  }),
);

// =========================
// Admin: Remove siswa dari paket
// =========================

packagesRouter.delete(
  "/api/admin/packages/:packageId/students/:studentId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;
    const studentId = req.params.studentId as string;

    const existing = await prisma.packageEnrollment.findUnique({
      where: { studentId_packageId: { studentId, packageId } },
    });
    if (!existing) return res.status(404).json({ message: "Enrollment not found" });

    await prisma.packageEnrollment.update({
      where: { studentId_packageId: { studentId, packageId } },
      data: { status: "CANCELED" },
    });

    return res.json({ ok: true, message: "Siswa dikeluarkan dari paket" });
  }),
);

// =========================
// Admin: Daftar semua siswa (untuk dropdown assign)
// =========================

packagesRouter.get(
  "/api/admin/students",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const search = typeof req.query.search === "string" ? req.query.search : undefined;

    const students = await prisma.user.findMany({
      where: {
        role: "STUDENT",
        isActive: true,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" as const } },
                { email: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      select: { id: true, name: true, email: true, phone: true, school: true, image: true },
      orderBy: { name: "asc" },
      take: 50,
    });

    return res.json({ students });
  }),
);

// =========================
// Admin: Daftar semua course (untuk dropdown mapping)
// =========================

packagesRouter.get(
  "/api/admin/courses",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const courses = await prisma.course.findMany({
      where: { status: { in: ["PUBLISHED", "DRAFT"] } },
      select: { id: true, title: true, category: true, status: true },
      orderBy: { title: "asc" },
    });

    return res.json({ courses });
  }),
);

// =========================
// Student: Info paket saya
// =========================

packagesRouter.get(
  "/api/student/my-packages",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const now = new Date();

    const enrollments = await prisma.packageEnrollment.findMany({
      where: { studentId: auth.uid },
      include: {
        package: {
          select: {
            id: true,
            name: true,
            description: true,
            price: true,
            defaultLessonLimit: true,
            packageCourses: { include: { course: { select: { id: true, title: true } } } },
          },
        },
      },
      orderBy: { startedAt: "desc" },
    });

    const result = enrollments.map((e) => {
      const isExpired = e.status !== "ACTIVE" || (e.expiresAt !== null && e.expiresAt <= now);
      const daysRemaining = e.expiresAt
        ? Math.max(0, Math.ceil((e.expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)))
        : null; // null = tidak ada batas waktu

      return {
        enrollmentId: e.id,
        status: isExpired ? "EXPIRED" : e.status,
        startedAt: e.startedAt,
        expiresAt: e.expiresAt,
        daysRemaining,
        isExpired,
        package: e.package,
      };
    });

    // Paket aktif = yang belum expired dan status ACTIVE
    const activePackages = result.filter((r) => !r.isExpired && r.status === "ACTIVE");
    const hasActivePackage = activePackages.length > 0;

    return res.json({ packages: result, activePackages, hasActivePackage });
  }),
);

// =========================
// Student / Public
// =========================

packagesRouter.get(
  "/api/packages",
  asyncHandler(async (_req, res) => {
    const pkgs = await prisma.package.findMany({
      where: { isActive: true },
      orderBy: { price: "asc" },
      select: { id: true, name: true, description: true, price: true, defaultLessonLimit: true },
    });
    return res.json({ packages: pkgs });
  }),
);

// Endpoint sederhana untuk dev (simulasi "beli paket")
packagesRouter.post(
  "/api/student/packages/:packageId/subscribe",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const packageId = req.params.packageId as string;

    const pkg = await prisma.package.findUnique({
      where: { id: packageId },
      select: { id: true, isActive: true, packageCourses: { select: { courseId: true } } },
    });
    if (!pkg || !pkg.isActive) return res.status(404).json({ message: "Package not found" });

    const enrollment = await prisma.packageEnrollment.upsert({
      where: { studentId_packageId: { studentId: auth.uid, packageId } },
      update: { status: "ACTIVE", expiresAt: null },
      create: { studentId: auth.uid, packageId, status: "ACTIVE", expiresAt: null },
    });

    // Supaya fitur yang sudah ada tetap jalan (enrollment per course),
    // buatkan Enrollment untuk semua course di paket.
    await Promise.all(
      pkg.packageCourses.map((pc: { courseId: string }) =>
        prisma.enrollment.upsert({
          where: { studentId_courseId: { studentId: auth.uid, courseId: pc.courseId } },
          update: { status: "ACTIVE" },
          create: { studentId: auth.uid, courseId: pc.courseId, status: "ACTIVE" },
        }),
      ),
    );

    return res.status(201).json({ packageEnrollment: enrollment });
  }),
);

// =========================
// Gatekeeper: materi terproteksi (student)
// =========================

packagesRouter.get(
  "/api/student/materials",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const limitMap = await getActivePackageCourseLimits(auth.uid);
    const courseIds = Array.from(limitMap.keys());

    // Jika belum punya paket, boleh tetap melihat berdasarkan Enrollment course (fallback)
    const enrolled = await prisma.enrollment.findMany({
      where: { studentId: auth.uid, status: { in: ["ACTIVE", "COMPLETED"] } },
      select: { courseId: true },
    });
    for (const e of enrolled) {
      if (!limitMap.has(e.courseId)) limitMap.set(e.courseId, Number.MAX_SAFE_INTEGER);
    }

    const allowedCourseIds = Array.from(limitMap.keys());
    if (allowedCourseIds.length === 0) return res.json({ courses: [] });

    const [courses, chapters] = await Promise.all([
      prisma.course.findMany({
        where: { id: { in: allowedCourseIds } },
        select: { id: true, title: true },
        orderBy: { title: "asc" },
      }),
      prisma.chapter.findMany({
        where: { courseId: { in: allowedCourseIds } },
        include: {
          lessons: {
            orderBy: { orderNumber: "asc" }
          }
        },
        orderBy: [{ courseId: "asc" }, { orderNumber: "asc" }],
      }),
    ]);

    const lessonsByCourse = new Map<string, any[]>();
    for (const chapter of chapters) {
      const arr = lessonsByCourse.get(chapter.courseId) ?? [];
      arr.push(...chapter.lessons);
      lessonsByCourse.set(chapter.courseId, arr);
    }

    const result = courses.map((c) => {
      const limit = limitMap.get(c.id) ?? Number.MAX_SAFE_INTEGER;
      const list = (lessonsByCourse.get(c.id) ?? []).map((l, index) => {
        const globalOrder = index + 1;
        const isLocked = globalOrder > limit;
        return {
          id: l.id,
          title: l.title,
          description: l.description,
          orderNumber: globalOrder,
          type: l.type,
          createdAt: l.createdAt,
          isDownloadable: true,
          courseId: c.id,
          // Jangan bocorkan URL kalau locked
          contentUrl: isLocked ? null : l.attachmentUrl,
          youtubeUrl: isLocked ? null : l.videoUrl,
          isLocked,
        };
      });
      return { id: c.id, title: c.title, lessons: list, lessonLimit: limit === Number.MAX_SAFE_INTEGER ? null : limit };
    });

    return res.json({ courses: result });
  }),
);
