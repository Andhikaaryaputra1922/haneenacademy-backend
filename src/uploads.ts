import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import multer from "multer";

export const uploadRoot = path.resolve("uploads");
mkdirSync(uploadRoot, { recursive: true });

const allowedMimes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

export const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadRoot),
    filename: (_req, file, cb) => cb(null, `${randomUUID()}-${file.originalname}`),
  }),
  fileFilter: (_req, file, cb) => {
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only JPG, PNG, WEBP, and PDF are allowed."));
    }
  },
  limits: { fileSize: 5 * 1024 * 1024 },
});
