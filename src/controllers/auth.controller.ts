import { Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import { z } from "zod";

const prisma = new PrismaClient();

const loginSchema = z.object({
  email: z.string().email("Format email tidak valid"),
  password: z.string().min(6, "Password minimal 6 karakter"),
});

export const login = async (req: Request, res: Response) => {
  try {
    const validation = loginSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ 
        message: validation.error.issues[0].message 
      });
    }

    // Gunakan .trim() untuk menghindari spasi tak sengaja
    const emailInput = validation.data.email.trim();
    const passwordInput = validation.data.password;

    const user = await prisma.user.findUnique({
      where: { email: emailInput },
    });

    // Debugging di terminal
    console.log("=== LOGIN ATTEMPT ===");
    console.log("Email:", emailInput);
    console.log("User Found:", user ? "YES" : "NO");

    if (!user || !user.passwordHash) {
      return res.status(401).json({ message: "Email atau password salah" });
    }

    // Bandingkan password
    const isMatch = await bcrypt.compare(passwordInput, user.passwordHash);
    console.log("Password Match:", isMatch);
    console.log("=====================");

    if (!isMatch) {
      return res.status(401).json({ message: "Email atau password salah" });
    }

    // Generate JWT
    const secret = new TextEncoder().encode(process.env.JWT_SECRET || "rahasia_banget_123");
    const token = await new SignJWT({ 
      id: user.id, 
      email: user.email, 
      role: user.role 
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("24h")
      .sign(secret);

    res.cookie("token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 24 * 60 * 60 * 1000,
    });

    return res.status(200).json({
      message: "Login berhasil",
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
      },
      token
    });

  } catch (error) {
    console.error("Login Error:", error);
    return res.status(500).json({ message: "Terjadi kesalahan pada server" });
  }
};