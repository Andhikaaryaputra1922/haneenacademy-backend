import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import { uploadRoot } from "./uploads.js";
import { errorHandler } from "./middlewares/error-handler.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { uploadsRouter } from "./modules/uploads/uploads.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { announcementsRouter } from "./modules/announcements/announcements.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { coursesRouter } from "./modules/courses/courses.routes.js";
import { enrollmentsRouter } from "./modules/enrollments/enrollments.routes.js";
import { quizzesRouter } from "./modules/quizzes/quizzes.routes.js";
import { assignmentsRouter } from "./modules/assignments/assignments.routes.js";
import { certificatesRouter } from "./modules/certificates/certificates.routes.js";
import { lessonsRouter } from "./modules/lessons/lessons.routes.js";
import { chaptersRouter } from "./modules/chapters/chapters.routes.js";
import { packagesRouter } from "./modules/packages/packages.routes.js";
import { usersRouter } from "./modules/users/users.routes.js";
import { transactionsRouter } from "./modules/transactions/transactions.routes.js";
import { paymentsRouter } from "./modules/payments/payments.routes.js";
import { teacherRouter } from "./modules/teacher/teacher.routes.js";


import { securityHeaders, manualRateLimit, corsMiddleware } from "./middlewares/security.js";

export const app = express();
app.use(corsMiddleware);
app.use(securityHeaders);
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());

// Rate limiting for auth and payments (Relaxed for dev/testing)
const authLimit = manualRateLimit({ windowMs: 15 * 60 * 1000, max: 100 });
app.use("/api/auth", authLimit);
app.use("/api/payments", authLimit);

app.use("/uploads", express.static(uploadRoot));
app.use(healthRouter);
app.use(authRouter);
app.use(uploadsRouter);
app.use(announcementsRouter);
app.use(dashboardRouter);
app.use(coursesRouter);
app.use(enrollmentsRouter);
app.use(quizzesRouter);
app.use(assignmentsRouter);
app.use(certificatesRouter);
app.use(lessonsRouter);
app.use(chaptersRouter);
app.use(packagesRouter);
app.use(usersRouter);
app.use(transactionsRouter);
app.use(paymentsRouter);
app.use(teacherRouter);

app.use(errorHandler);
