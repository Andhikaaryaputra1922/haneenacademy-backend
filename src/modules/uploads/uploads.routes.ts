import { Router } from "express";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { upload } from "../../uploads.js";

export const uploadsRouter = Router();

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
