import type { Request, Response, NextFunction } from "express";

/**
 * Manual security headers middleware (Hardening)
 */
export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  // Prevent Clickjacking
  res.setHeader("X-Frame-Options", "DENY");
  
  // Prevent MIME-sniffing
  res.setHeader("X-Content-Type-Options", "nosniff");
  
  // Referrer Policy
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  
  // HSTS (Only for HTTPS)
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  // Hardened CSP for Google OAuth compatibility
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline' https://accounts.google.com; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; " +
    "img-src 'self' data: https:; " +
    "frame-src 'self' https://accounts.google.com; " +
    "connect-src 'self' https://accounts.google.com;"
  );

  next();
}

/**
 * Simple In-Memory Rate Limiter
 */
const rateLimits = new Map<string, { count: number; lastReset: number }>();

export function manualRateLimit(options: { windowMs: number; max: number }) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "OPTIONS") return next();
    const ip = req.ip || req.headers["x-forwarded-for"]?.toString() || "unknown";
    const now = Date.now();
    
    const record = rateLimits.get(ip) || { count: 0, lastReset: now };
    
    if (now - record.lastReset > options.windowMs) {
      record.count = 0;
      record.lastReset = now;
    }
    
    record.count++;
    rateLimits.set(ip, record);
    
    if (record.count > options.max) {
      return res.status(429).json({ message: "Too many requests, please try again later." });
    }
    
    next();
  };
}

/**
 * Manual CORS Middleware
 */
export function corsMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  
  // In development, allow localhost. In production, use FRONTEND_URL from .env
  const allowedOrigins = [
    process.env.FRONTEND_URL, 
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:3002"
  ].filter(Boolean);
  
  if (origin && (allowedOrigins.includes(origin) || process.env.NODE_ENV !== "production")) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Cookie");
  res.setHeader("Access-Control-Allow-Credentials", "true");

  // Handle preflight requests
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  
  next();
}
