import type { Request, Response, NextFunction } from "express";

/**
 * Middleware to verify Google reCAPTCHA v3 token
 */
export async function verifyRecaptcha(req: Request, res: Response, next: NextFunction) {
  const secretKey = process.env.RECAPTCHA_SECRET_KEY;
  
  // If no secret key is provided, bypass verification (useful for dev or if not yet configured)
  if (!secretKey) {
    console.warn("RECAPTCHA_SECRET_KEY is missing. Skipping verification.");
    return next();
  }

  const token = req.body.recaptchaToken;
  if (!token) {
    return res.status(400).json({ message: "reCAPTCHA token is required" });
  }

  try {
    const response = await fetch("https://www.google.com/recaptcha/api/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `secret=${secretKey}&response=${token}`,
    });

    const data = await response.json() as any;

    if (!data.success || data.score < 0.5) {
      console.error("reCAPTCHA failed:", data);
      return res.status(403).json({ 
        message: "Aktivitas mencurigakan terdeteksi. Silakan coba lagi.",
        error: data["error-codes"] 
      });
    }

    next();
  } catch (err) {
    console.error("reCAPTCHA Error:", err);
    return res.status(500).json({ message: "Gagal memverifikasi reCAPTCHA" });
  }
}
