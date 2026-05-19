import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import multer from "multer";

export const uploadRoot = process.env.VERCEL 
  ? path.join("/tmp", "uploads") 
  : path.resolve("uploads");

try {
  mkdirSync(uploadRoot, { recursive: true });
} catch (error) {
  console.warn("Could not create uploads directory:", error);
}

const allowedMimes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const allowedExtensions = [".jpg", ".jpeg", ".png", ".webp", ".pdf"];

export const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadRoot),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      // Sanitize the original name to remove potential directory traversal or odd characters
      const safeName = path.basename(file.originalname, ext).replace(/[^a-z0-9]/gi, "_").substring(0, 50);
      cb(null, `${randomUUID()}-${safeName}${ext}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const isMimeValid = allowedMimes.includes(file.mimetype);
    const isExtValid = allowedExtensions.includes(ext);

    if (isMimeValid && isExtValid) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only JPG, PNG, WEBP, and PDF are allowed."));
    }
  },
  limits: { fileSize: 5 * 1024 * 1024 },
});
