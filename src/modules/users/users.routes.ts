import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import bcrypt from "bcryptjs";

export const usersRouter = Router();

// =========================
// Admin: Manajemen User
// =========================

const userSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6).optional(), // Wajib saat create, opsional saat update
  role: z.enum(["ADMIN", "TEACHER", "STUDENT", "PARENT"]),
  phone: z.string().optional().nullable(),
  school: z.string().optional().nullable(),
});

usersRouter.get(
  "/api/admin/users",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const role = typeof req.query.role === "string" ? req.query.role : undefined;
    const search = typeof req.query.search === "string" ? req.query.search : undefined;

    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        ...(role ? { role: role as any } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        school: true,
        address: true,
        dateOfBirth: true,
        gender: true,
        bio: true,
        image: true,
        profileCompleted: true,
        createdAt: true,
        _count: {
          select: {
            enrollments: true,
            teacherCourses: true,
          },
        },
        packageEnrollments: {
          where: { status: "ACTIVE" },
          select: {
            status: true,
            startedAt: true,
            expiresAt: true,
            package: { select: { id: true, name: true, price: true } },
          },
          orderBy: { startedAt: "desc" },
        },
        enrollments: {
          select: { course: { select: { title: true } }, enrolledAt: true, status: true },
          orderBy: { enrolledAt: "desc" },
        },
        transactions: {
          where: { status: "PAID" },
          select: { id: true, amount: true, updatedAt: true, provider: true },
          orderBy: { updatedAt: "desc" },
          take: 5,
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const now = new Date();
    const enriched = users.map((u) => {
      const latestEnrollment = u.packageEnrollments[0] ?? null;
      const isExpired = latestEnrollment
        ? latestEnrollment.expiresAt !== null && latestEnrollment.expiresAt <= now
        : null;
      let daysRemaining = null;
      if (latestEnrollment?.expiresAt) {
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const expireDate = new Date(latestEnrollment.expiresAt.getFullYear(), latestEnrollment.expiresAt.getMonth(), latestEnrollment.expiresAt.getDate());
        daysRemaining = Math.max(0, Math.round((expireDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)));
      }

      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        phone: u.phone,
        school: u.school,
        address: u.address,
        dateOfBirth: u.dateOfBirth,
        gender: u.gender,
        bio: u.bio,
        image: u.image,
        profileCompleted: u.profileCompleted,
        createdAt: u.createdAt,
        _count: {
          enrollments: u._count.enrollments,
          coursesTaught: u._count.teacherCourses,
        },
        coursesList: u.enrollments.map((e) => e.course.title),
        transactions: u.transactions,
        activePackage: latestEnrollment
          ? {
              name: latestEnrollment.package.name,
              price: latestEnrollment.package.price,
              startedAt: latestEnrollment.startedAt,
              expiresAt: latestEnrollment.expiresAt,
              isExpired,
              daysRemaining,
            }
          : null,
      };
    });

    return res.json({ users: enriched });
  }),
);

usersRouter.post(
  "/api/admin/users",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = userSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });
    if (!parsed.data.password) return res.status(400).json({ message: "Password is required for new users" });

    const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (existing) return res.status(400).json({ message: "Email already exists" });

    const hash = await bcrypt.hash(parsed.data.password, 10);

    const user = await prisma.user.create({
      data: {
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash: hash,
        role: parsed.data.role,
        phone: parsed.data.phone,
        school: parsed.data.school,
      },
      select: { id: true, name: true, email: true, role: true },
    });

    return res.status(201).json({ user });
  }),
);

usersRouter.put(
  "/api/admin/users/:userId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const userId = String(req.params.userId);
    const parsed = userSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) return res.status(404).json({ message: "User not found" });

    // Check if email changed and is taken
    if (parsed.data.email !== existing.email) {
      const emailTaken = await prisma.user.findUnique({ where: { email: parsed.data.email } });
      if (emailTaken) return res.status(400).json({ message: "Email already exists" });
    }

    let updateData: any = {
      name: parsed.data.name,
      email: parsed.data.email,
      role: parsed.data.role,
      phone: parsed.data.phone,
      school: parsed.data.school,
    };

    if (parsed.data.password) {
      updateData.passwordHash = await bcrypt.hash(parsed.data.password, 10);
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      select: { id: true, name: true, email: true, role: true },
    });

    return res.json({ user: updated });
  }),
);

usersRouter.delete(
  "/api/admin/users/:userId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const userId = String(req.params.userId);
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) return res.status(404).json({ message: "User not found" });

    // Prevent deleting oneself
    if (userId === auth.uid) return res.status(400).json({ message: "Cannot delete yourself" });

    await prisma.user.update({
      where: { id: userId },
      data: { isActive: false },
    });

    return res.json({ ok: true });
  }),
);

// =========================
// Profile Management (Self)
// =========================

usersRouter.get(
  "/api/users/me",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const user = await prisma.user.findUnique({
      where: { id: auth.uid },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        image: true,
        phone: true,
        bio: true,
        school: true,
      },
    });

    return res.json({ user });
  }),
);

const updateProfileSchema = z.object({
  name: z.string().min(2).optional(),
  phone: z.string().optional().nullable(),
  bio: z.string().optional().nullable(),
  image: z.string().optional().nullable(),
});

usersRouter.patch(
  "/api/users/profile",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const updated = await prisma.user.update({
      where: { id: auth.uid },
      data: parsed.data,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        image: true,
        phone: true,
        bio: true,
      },
    });

    return res.json({ user: updated });
  }),
);
