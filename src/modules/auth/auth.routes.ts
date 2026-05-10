import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { COOKIE_NAME, signJwt } from "../../jwt.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth } from "../../middlewares/auth.js";

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

authRouter.post(
  "/api/auth/login",
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const payload = parsed.data;
    const user = await prisma.user.findUnique({ where: { email: payload.email } });
    if (!user || !user.passwordHash) return res.status(401).json({ message: "Invalid credentials" });

    const isValid = await bcrypt.compare(payload.password, user.passwordHash);
    if (!isValid) return res.status(401).json({ message: "Invalid credentials" });

    const token = await signJwt({ uid: user.id, role: user.role });
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    });

    return res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  }),
);

authRouter.get(
  "/api/auth/me",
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
        profileCompleted: true,
        phone: true,
        address: true,
        dateOfBirth: true,
        gender: true,
        school: true,
        bio: true,
        image: true,
      },
    });

    if (!user) return res.status(404).json({ message: "User not found" });
    return res.json({ user });
  }),
);

const updateProfileSchema = z.object({
  name: z.string().min(2),
  phone: z.string().min(6),
  address: z.string().min(5),
  dateOfBirth: z.string().min(1),
  gender: z.string().optional(),
  school: z.string().min(2),
  bio: z.string().optional(),
  image: z.string().url().optional(),
});

authRouter.patch(
  "/api/users/me/profile",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const dob = new Date(parsed.data.dateOfBirth);
    if (Number.isNaN(dob.getTime())) return res.status(400).json({ message: "Invalid dateOfBirth" });

    const updated = await prisma.user.update({
      where: { id: auth.uid },
      data: {
        name: parsed.data.name,
        phone: parsed.data.phone,
        address: parsed.data.address,
        dateOfBirth: dob,
        gender: parsed.data.gender,
        school: parsed.data.school,
        bio: parsed.data.bio,
        image: parsed.data.image,
        profileCompleted: true,
      },
      select: { id: true, name: true, email: true, role: true, profileCompleted: true },
    });

    return res.json({ user: updated });
  }),
);
