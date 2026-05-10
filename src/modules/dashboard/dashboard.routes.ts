import { Router } from "express";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth } from "../../middlewares/auth.js";

export const dashboardRouter = Router();

dashboardRouter.get(
  "/api/dashboard",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const [totalUsers, totalCourses, totalEnrollments, totalAssignments, totalQuizzes, totalCertificates] = await Promise.all([
      prisma.user.count(),
      prisma.course.count(),
      prisma.enrollment.count(),
      prisma.assignment.count(),
      prisma.quiz.count(),
      prisma.certificate.count(),
    ]);

    return res.json({
      metrics: { totalUsers, totalCourses, totalEnrollments, totalAssignments, totalQuizzes, totalCertificates },
    });
  }),
);
