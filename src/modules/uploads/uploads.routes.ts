import { Router } from "express";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { upload } from "../../uploads.js";
import { prisma } from "../../prisma.js";

export const uploadsRouter = Router();

// Generic file upload (for payment proofs, assignments, etc.)
uploadsRouter.post(
  "/api/uploads",
  upload.single("file"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT", "TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const file = req.file;
    if (!file) return res.status(400).json({ message: "file is required" });
    return res.status(201).json({ url: `/uploads/${file.filename}` });
  }),
);

// Dedicated profile avatar upload — saves URL directly to DB
uploadsRouter.post(
  "/api/users/me/avatar",
  upload.single("avatar"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const file = req.file;
    if (!file) return res.status(400).json({ message: "Avatar file is required" });

    // Only allow images
    if (!file.mimetype.startsWith("image/")) {
      return res.status(400).json({ message: "Hanya file gambar yang diperbolehkan" });
    }

    const imageUrl = `/uploads/${file.filename}`;

    await prisma.user.update({
      where: { id: auth.uid },
      data: { image: imageUrl },
    });

    return res.status(200).json({ url: imageUrl, message: "Foto profil berhasil diperbarui" });
  }),
);
