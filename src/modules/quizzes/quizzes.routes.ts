import { Router } from "express";
import { z } from "zod";
import type { Prisma as PrismaTypes } from "@prisma/client";
import { EnrollmentStatus } from "@prisma/client";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { ensureCourseEditableByUser, ensureStudentEnrolledInCourse, requireAuth, requireRole } from "../../middlewares/auth.js";
import { generateQuestions } from "../../lib/ai.js";

export const quizzesRouter = Router();

const createQuizSchema = z.object({
  courseId: z.string().min(1),
  batchId: z.string().nullable().optional(),
  title: z.string().min(3),
  description: z.string().optional(),
  timeLimit: z.number().int().positive().optional(),
  passScore: z.number().int().min(0).max(100).default(70),
  maxAttempts: z.number().int().min(1).default(1),
  isRandomized: z.boolean().default(false),
});

quizzesRouter.post(
  "/api/quizzes",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = createQuizSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const course = await prisma.course.findUnique({ where: { id: parsed.data.courseId }, select: { id: true, teachers: { select: { id: true } } } });
    if (!course) return res.status(404).json({ message: "Course not found" });
    if (auth.role === "TEACHER" && !course.teachers.some((t: any) => t.id === auth.uid)) return res.status(403).json({ message: "Forbidden" });

    const quiz = await prisma.quiz.create({ data: { ...parsed.data, batchId: parsed.data.batchId || null } });
    return res.status(201).json({ quiz });
  }),
);

quizzesRouter.post(
  "/api/quizzes/generate-ai",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const { prompt, context } = req.body;
    if (!prompt) return res.status(400).json({ message: "Prompt is required" });

    try {
      const questions = await generateQuestions(prompt, context);
      return res.json({ questions });
    } catch (error: any) {
      console.error("AI Generation Error:", error);
      return res.status(500).json({
        message: error.message || "Failed to generate questions with AI",
      });
    }
  }),
);

const createQuestionSchema = z.object({
  question: z.string().min(3),
  type: z.string().min(1),
  points: z.number().int().min(1).default(1),
  orderNumber: z.number().int().min(1).optional(),
  correctAnswer: z.string().optional(),
  optionsJson: z.any().optional(),
});

quizzesRouter.post(
  "/api/quizzes/:quizId/questions",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const quizId = String(req.params.quizId);
    const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true, courseId: true } });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });
    if (!(await ensureCourseEditableByUser(auth, quiz.courseId))) return res.status(403).json({ message: "Forbidden" });

    const parsed = createQuestionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const nextOrder = parsed.data.orderNumber
      ? parsed.data.orderNumber
      : (await prisma.quizQuestion.count({ where: { quizId } })) + 1;

    const question = await prisma.quizQuestion.create({
      data: { quizId, ...parsed.data, orderNumber: nextOrder },
    });
    return res.status(201).json({ question });
  }),
);

quizzesRouter.get(
  "/api/quizzes",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;

    let where: Record<string, unknown> = {};

    if (auth.role === "STUDENT") {
      const enrollments = await prisma.enrollment.findMany({
        where: { studentId: auth.uid, status: EnrollmentStatus.ACTIVE },
        select: { courseId: true, batchId: true },
      });

      const courseIds = enrollments.map((e) => e.courseId);
      const batchIds = enrollments.map((e) => e.batchId).filter(Boolean) as string[];

      if (courseIds.length === 0) {
        return res.json({ quizzes: [] });
      }

      const batchCondition = batchIds.length > 0
        ? [ { courseId: { in: courseIds }, batchId: null }, { batchId: { in: batchIds } } ]
        : [ { courseId: { in: courseIds }, batchId: null } ];

      where = {
        OR: batchCondition,
        ...(courseId ? { courseId } : {}),
      };
    } else if (auth.role === "TEACHER") {
      where = { ...(courseId ? { courseId } : {}), course: { teachers: { some: { id: auth.uid } } } };
    } else {
      where = { ...(courseId ? { courseId } : {}) };
    }

    const quizzes = await prisma.quiz.findMany({
      where,
      include: { course: { select: { id: true, title: true } } },
      orderBy: { createdAt: "desc" },
    });

    return res.json({ quizzes });
  }),
);

quizzesRouter.get(
  "/api/quizzes/:quizId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const quizId = String(req.params.quizId);
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: { questions: { orderBy: { orderNumber: "asc" } }, course: { select: { id: true, title: true } } },
    });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });

    if (auth.role === "STUDENT") {
      const enrolled = await ensureStudentEnrolledInCourse(auth.uid, quiz.courseId);
      if (!enrolled) return res.status(403).json({ message: "Forbidden" });

      const sanitized = {
        ...quiz,
        questions: quiz.questions.map((q) => ({
          id: q.id,
          quizId: q.quizId,
          question: q.question,
          type: q.type,
          points: q.points,
          orderNumber: q.orderNumber,
          optionsJson: q.optionsJson,
        })),
      };
      return res.json({ quiz: sanitized });
    }

    if (auth.role === "TEACHER") {
      if (!(await ensureCourseEditableByUser(auth, quiz.courseId))) return res.status(403).json({ message: "Forbidden" });
    }

    return res.json({ quiz });
  }),
);

const updateQuizSchema = z.object({
  courseId: z.string().min(1).optional(),
  batchId: z.string().nullable().optional(),
  title: z.string().min(3).optional(),
  description: z.string().optional(),
  timeLimit: z.number().int().positive().nullable().optional(),
  passScore: z.number().int().min(0).max(100).optional(),
  maxAttempts: z.number().int().min(1).optional(),
  isRandomized: z.boolean().optional(),
});

quizzesRouter.patch(
  "/api/quizzes/:quizId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const quizId = String(req.params.quizId);
    const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true, courseId: true } });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });
    if (!(await ensureCourseEditableByUser(auth, quiz.courseId))) return res.status(403).json({ message: "Forbidden" });

    const parsed = updateQuizSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const nextCourseId = parsed.data.courseId ?? quiz.courseId;
    if (!(await ensureCourseEditableByUser(auth, nextCourseId))) return res.status(403).json({ message: "Forbidden" });

    const updatedData = { ...parsed.data, courseId: nextCourseId };
    if (parsed.data.batchId === "") updatedData.batchId = null;

    const updated = await prisma.quiz.update({ where: { id: quizId }, data: updatedData });
    return res.json({ quiz: updated });
  }),
);

quizzesRouter.delete(
  "/api/quizzes/:quizId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const quizId = String(req.params.quizId);
    const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true, courseId: true } });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });
    if (!(await ensureCourseEditableByUser(auth, quiz.courseId))) return res.status(403).json({ message: "Forbidden" });

    await prisma.$transaction([
      prisma.quizAttempt.deleteMany({ where: { quizId } }),
      prisma.quizQuestion.deleteMany({ where: { quizId } }),
      prisma.quiz.delete({ where: { id: quizId } }),
    ]);

    return res.json({ ok: true });
  }),
);

const updateQuestionSchema = z.object({
  question: z.string().min(3).optional(),
  type: z.string().min(1).optional(),
  points: z.number().int().min(1).optional(),
  orderNumber: z.number().int().min(1).optional(),
  correctAnswer: z.string().optional(),
  optionsJson: z.any().optional(),
});

quizzesRouter.patch(
  "/api/quizzes/:quizId/questions/:questionId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const quizId = String(req.params.quizId);
    const questionId = String(req.params.questionId);

    const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true, courseId: true } });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });
    if (!(await ensureCourseEditableByUser(auth, quiz.courseId))) return res.status(403).json({ message: "Forbidden" });

    const existing = await prisma.quizQuestion.findUnique({ where: { id: questionId }, select: { id: true, quizId: true } });
    if (!existing || existing.quizId !== quizId) return res.status(404).json({ message: "Question not found" });

    const parsed = updateQuestionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const updated = await prisma.quizQuestion.update({ where: { id: questionId }, data: parsed.data });
    return res.json({ question: updated });
  }),
);

quizzesRouter.delete(
  "/api/quizzes/:quizId/questions/:questionId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const quizId = String(req.params.quizId);
    const questionId = String(req.params.questionId);

    const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true, courseId: true } });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });
    if (!(await ensureCourseEditableByUser(auth, quiz.courseId))) return res.status(403).json({ message: "Forbidden" });

    const existing = await prisma.quizQuestion.findUnique({ where: { id: questionId }, select: { id: true, quizId: true } });
    if (!existing || existing.quizId !== quizId) return res.status(404).json({ message: "Question not found" });

    await prisma.quizQuestion.delete({ where: { id: questionId } });
    return res.json({ ok: true });
  }),
);

quizzesRouter.get(
  "/api/quizzes/:quizId/attempts",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const quizId = String(req.params.quizId);
    const quiz = await prisma.quiz.findUnique({ where: { id: quizId }, select: { id: true, courseId: true, title: true } });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });
    if (!(await ensureCourseEditableByUser(auth, quiz.courseId))) return res.status(403).json({ message: "Forbidden" });

    const attempts = await prisma.quizAttempt.findMany({
      where: { quizId, student: { isActive: true } },
      include: { student: { select: { id: true, name: true, email: true } } },
      orderBy: { startedAt: "desc" },
      take: 100,
    });

    return res.json({ quiz, attempts });
  }),
);

const submitQuizSchema = z.object({
  answersJson: z.record(z.string(), z.any()).default({}),
});

quizzesRouter.post(
  "/api/quizzes/:quizId/submit",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const quizId = String(req.params.quizId);
    const quiz = await prisma.quiz.findUnique({
      where: { id: quizId },
      include: { questions: true },
    });
    if (!quiz) return res.status(404).json({ message: "Quiz not found" });

    const enrolled = await ensureStudentEnrolledInCourse(auth.uid, quiz.courseId);
    if (!enrolled) return res.status(403).json({ message: "Forbidden" });

    const attemptsCount = await prisma.quizAttempt.count({ where: { quizId, studentId: auth.uid } });
    if (attemptsCount >= quiz.maxAttempts) return res.status(400).json({ message: "Max attempts reached" });

    const parsed = submitQuizSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const answers = parsed.data.answersJson;
    const totalPoints = quiz.questions.reduce((sum, q) => sum + (q.points ?? 0), 0);
    const earnedPoints = quiz.questions.reduce((sum, q) => {
      const given = answers[q.id];
      if (typeof q.correctAnswer !== "string" || q.correctAnswer.length === 0) return sum;
      if (given === q.correctAnswer) return sum + (q.points ?? 0);
      return sum;
    }, 0);

    const score = totalPoints > 0 ? (earnedPoints / totalPoints) * 100 : 0;

    const attempt = await prisma.quizAttempt.create({
      data: {
        quizId,
        studentId: auth.uid,
        submittedAt: new Date(),
        score,
        answersJson: answers as unknown as PrismaTypes.InputJsonValue,
      },
    });

    return res.status(201).json({
      attempt,
      result: { score, passScore: quiz.passScore, passed: score >= quiz.passScore },
    });
  }),
);
