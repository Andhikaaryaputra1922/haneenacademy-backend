import type { Request, Response, NextFunction } from "express";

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
