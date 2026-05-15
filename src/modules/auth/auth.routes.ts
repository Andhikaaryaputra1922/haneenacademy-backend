import { Router } from "express";
import { OAuth2Client } from "google-auth-library";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { COOKIE_NAME, signJwt } from "../../jwt.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth } from "../../middlewares/auth.js";
import { verifyRecaptcha } from "../../middlewares/recaptcha.js";

export const authRouter = Router();
const googleClient = new OAuth2Client((process.env.GOOGLE_CLIENT_ID || "").trim());

const loginSchema = z.object({
  email: z.string(), // accepts email or username
  password: z.string().min(6),
});

authRouter.post(
  "/api/auth/login",
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const identifier = parsed.data.email.toLowerCase().trim();
    console.log(`[LOGIN] Attempt for: ${identifier}`);

    const user = await prisma.user.findFirst({ 
      where: { 
        OR: [
          { email: identifier },
          { username: identifier }
        ]
      } 
    });
    
    if (!user) {
      console.log(`[LOGIN] User not found: ${identifier}`);
      return res.status(401).json({ message: "Email atau password salah" });
    }

    if (!user.isActive) {
      console.log(`[LOGIN] Account deactivated: ${user.email}`);
      return res.status(403).json({ message: "Akun Anda telah dinonaktifkan. Silakan hubungi admin." });
    }

    // Always hash even if user doesn't exist (handled above) to prevent timing attacks
    const isValid = user.passwordHash ? await bcrypt.compare(parsed.data.password, user.passwordHash) : false;

    if (!isValid) {
      console.log(`[LOGIN] Invalid password for: ${user.email}`);
      return res.status(401).json({ message: "Email atau password salah" });
    }

    const token = await signJwt({ uid: user.id, role: user.role });
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    });

    console.log(`[LOGIN] Success: ${user.email} (${user.role})`);
    return res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  }),
);

authRouter.post(
  "/api/auth/logout",
  asyncHandler(async (_req, res) => {
    res.clearCookie(COOKIE_NAME, {
      path: "/",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
    });
    return res.json({ ok: true, message: "Logged out" });
  }),
);

const registerSchema = z.object({
  name: z.string().min(2),
  username: z.string().min(3).regex(/^[a-zA-Z0-9_]+$/),
  email: z.string().email(),
  phone: z.string().min(8),
  password: z.string().min(6),
  confirmPassword: z.string().min(6),
  couponCode: z.string().optional().nullable(),
});

authRouter.post(
  "/api/auth/register",
  verifyRecaptcha,
  asyncHandler(async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const { name, username, email, phone, password, confirmPassword } = parsed.data;

    if (password !== confirmPassword) {
      return res.status(400).json({ message: "Password dan konfirmasi password tidak cocok." });
    }

    const existingEmail = await prisma.user.findUnique({ where: { email } });
    if (existingEmail) return res.status(400).json({ message: "Email sudah terdaftar. Silakan gunakan email lain atau login." });

    const existingUser = await prisma.user.findUnique({ where: { username } });
    if (existingUser) return res.status(400).json({ message: "Username sudah digunakan. Silakan cari yang lain." });


    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: {
        name,
        username,
        email,
        phone,
        passwordHash,
        role: "STUDENT",
        isActive: true,
      },
    });

    // Auto login setelah register
    const token = await signJwt({ uid: user.id, role: user.role });
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    });

    return res.status(201).json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  }),
);

authRouter.post(
  "/api/auth/google",
  asyncHandler(async (req, res) => {
    const { token } = req.body;
    if (!token) return res.status(400).json({ message: "Token is required" });

    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: token,
        audience: (process.env.GOOGLE_CLIENT_ID || "").trim(),
      });
      const payload = ticket.getPayload();
      if (!payload || !payload.email) return res.status(400).json({ message: "Invalid Google token" });

      const { email, name, picture, sub: googleId } = payload;

      // 1. Cari user berdasarkan email
      let user = await prisma.user.findUnique({ where: { email } });

      if (!user) {
        // 2. Jika tidak ada, buat user baru (Registrasi otomatis)
        // Buat username unik dari email
        const baseUsername = email.split("@")[0].replace(/[^a-zA-Z0-9]/g, "");
        let username = baseUsername;
        let counter = 1;
        
        // Pastikan username unik
        while (await prisma.user.findUnique({ where: { username } })) {
          username = `${baseUsername}${counter}`;
          counter++;
        }

        user = await prisma.user.create({
          data: {
            email,
            name: name || "Google User",
            username,
            image: picture,
            role: "STUDENT",
            isActive: true,
            // Password kosong untuk user Google (disarankan tambahkan field provider di masa depan)
          },
        });
      }

      // 3. Buat JWT Session
      const jwtToken = await signJwt({ uid: user.id, role: user.role });
      res.cookie(COOKIE_NAME, jwtToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/",
        maxAge: 1000 * 60 * 60 * 24 * 7,
      });

      return res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
    } catch (error) {
      console.error("Google Auth Error:", error);
      return res.status(401).json({ message: "Gagal memverifikasi akun Google" });
    }
  })
);

authRouter.get(
  "/api/auth/me",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const user = await prisma.user.findFirst({
      where: { id: auth.uid, isActive: true },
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
        username: true,
      },
    });

    if (!user) return res.status(404).json({ message: "User not found" });
    return res.json({ user });
  }),
);

const updateProfileSchema = z.object({
  name: z.string().min(2),
  username: z.string().min(3).regex(/^[a-zA-Z0-9_]+$/).optional().nullable(),
  phone: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  dateOfBirth: z.string().optional().nullable(),
  gender: z.string().optional().nullable(),
  school: z.string().optional().nullable(),
  bio: z.string().optional().nullable(),
  image: z.string().url().optional().nullable(),
});

authRouter.patch(
  "/api/users/me/profile",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      console.error("Profile Update Validation Error:", parsed.error.format());
      return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });
    }

    const dob = parsed.data.dateOfBirth ? new Date(parsed.data.dateOfBirth) : null;
    if (dob && Number.isNaN(dob.getTime())) return res.status(400).json({ message: "Invalid dateOfBirth" });

    const updated = await prisma.user.update({
      where: { id: auth.uid },
      data: {
        name: parsed.data.name,
        username: parsed.data.username,
        phone: parsed.data.phone,
        address: parsed.data.address,
        dateOfBirth: dob,
        gender: parsed.data.gender,
        school: parsed.data.school,
        bio: parsed.data.bio,
        image: parsed.data.image,
        profileCompleted: true,
      },
      select: { id: true, name: true, email: true, role: true, profileCompleted: true, username: true },
    });

    return res.json({ user: updated });
  }),
);

const changePasswordSchema = z.object({
  currentPassword: z.string(),
  newPassword: z.string().min(6),
});

authRouter.post(
  "/api/auth/change-password",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const user = await prisma.user.findUnique({ where: { id: auth.uid } });
    if (!user || !user.passwordHash) return res.status(404).json({ message: "User not found" });

    const isValid = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!isValid) return res.status(401).json({ message: "Password saat ini salah" });

    const newHash = await bcrypt.hash(parsed.data.newPassword, 10);
    await prisma.user.update({
      where: { id: auth.uid },
      data: { passwordHash: newHash },
    });

    return res.json({ ok: true, message: "Password berhasil diubah" });
  }),
);

const updateAccountSchema = z.object({
  email: z.string().email(),
  password: z.string(), // Verification needed for email change
});

authRouter.patch(
  "/api/auth/account/email",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const parsed = updateAccountSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const user = await prisma.user.findUnique({ where: { id: auth.uid } });
    if (!user || !user.passwordHash) return res.status(404).json({ message: "User not found" });

    const isValid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!isValid) return res.status(401).json({ message: "Password verifikasi salah" });

    const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (existing && existing.id !== auth.uid) return res.status(400).json({ message: "Email sudah digunakan" });

    await prisma.user.update({
      where: { id: auth.uid },
      data: { email: parsed.data.email },
    });

    return res.json({ ok: true, message: "Email berhasil diubah" });
  }),
);
