import { Router, type Request, type Response, type NextFunction } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { TryoutStatus, TryoutSubtest } from "@prisma/client";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { type AuthPayload } from "../../jwt.js";
import { isUserPremium, PREMIUM_REQUIRED_MESSAGE } from "./tryout-access.js";
import {
  calculateAndSaveAttemptResult,
  computeAndSaveTryoutRankings,
  getSubtestRulesMap,
  recalculateTryoutScores,
  updateQuestionAnswerKeyAndLog,
} from "./tryout-scoring.js";
import { runTryoutScheduledJobs } from "./tryout-jobs.js";

export const tryoutsRouter = Router();

interface AuthedRequest extends Request {
  auth?: AuthPayload;
}

async function authenticateStudentForAnswerSave(req: AuthedRequest, res: Response, next: NextFunction) {
  const auth = await requireAuth(req);
  if (!auth) return res.status(401).json({ message: "Unauthorized" });
  if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });
  req.auth = auth;
  next();
}

export const answerSaveRateLimit = rateLimit({
  windowMs: 10_000,
  max: 60, // Maksimal 60 simpan jawaban per 10 detik per peserta
  keyGenerator: (req: AuthedRequest) => req.auth?.uid ?? req.ip ?? "anon",
  validate: { keyGeneratorIpFallback: false },
  message: { message: "Terlalu banyak permintaan simpan jawaban. Mohon tunggu sebentar." },
  standardHeaders: true,
  legacyHeaders: false,
});

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

async function syncTryoutLifecycleIfNeeded(tryoutId: string) {
  const now = new Date();
  const tryout = await prisma.tryout.findUnique({ where: { id: tryoutId } });
  if (!tryout) return null;

  if (tryout.status === "SCHEDULED" && tryout.openAt && tryout.openAt <= now) {
    if (!tryout.closeAt || tryout.closeAt > now) {
      return prisma.tryout.update({
        where: { id: tryout.id },
        data: { status: "ONGOING" },
      });
    }
  }

  if ((tryout.status === "SCHEDULED" || tryout.status === "ONGOING") && tryout.closeAt && tryout.closeAt <= now) {
    await runTryoutScheduledJobs(prisma, now);
    return prisma.tryout.findUnique({ where: { id: tryout.id } });
  }

  return tryout;
}

async function finalizeExpiredAttempt(attemptId: string, expiresAt: Date) {
  await prisma.tryoutAttempt.update({
    where: { id: attemptId },
    data: { status: "EXPIRED", submittedAt: expiresAt },
  });
  return calculateAndSaveAttemptResult(attemptId, { prismaClient: prisma });
}

async function computeTryoutStatistics(tryoutId: string) {
  const tryout = await prisma.tryout.findUnique({
    where: { id: tryoutId },
    include: {
      questions: {
        orderBy: { orderNumber: "asc" },
        include: {
          question: {
            include: {
              options: { orderBy: { orderNumber: "asc" } },
            },
          },
        },
      },
      _count: { select: { registrations: true, attempts: true } },
    },
  });

  if (!tryout) return null;

  const results = await prisma.tryoutResult.findMany({
    where: { tryoutId },
    orderBy: [{ scoreTotal: "desc" }, { scoreTkp: "desc" }, { scoreTiu: "desc" }],
  });

  const finishedCount = results.length;
  const passCount = results.filter((r) => r.passed).length;

  const avg = (arr: number[]) =>
    arr.length === 0 ? 0 : Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100;

  const buckets = [
    { label: "0 - 150", min: 0, max: 150, count: 0 },
    { label: "151 - 250", min: 151, max: 250, count: 0 },
    { label: "251 - 350", min: 251, max: 350, count: 0 },
    { label: "351 - 450", min: 351, max: 450, count: 0 },
    { label: "451 - 550", min: 451, max: 550, count: 0 },
  ];

  for (const r of results) {
    const bucket = buckets.find((b) => r.scoreTotal >= b.min && r.scoreTotal <= b.max);
    if (bucket) bucket.count += 1;
  }

  const finishedAttempts = await prisma.tryoutAttempt.findMany({
    where: { tryoutId, status: { in: ["SUBMITTED", "EXPIRED"] } },
    select: { id: true },
  });
  const finishedAttemptIds = finishedAttempts.map((a) => a.id);

  const answers = finishedAttemptIds.length > 0
    ? await prisma.tryoutAnswer.findMany({
        where: { attemptId: { in: finishedAttemptIds } },
        select: { questionId: true, selectedOptionId: true },
      })
    : [];

  const answersByQuestion = new Map<string, string[]>();
  for (const a of answers) {
    if (!a.selectedOptionId) continue;
    const list = answersByQuestion.get(a.questionId) ?? [];
    list.push(a.selectedOptionId);
    answersByQuestion.set(a.questionId, list);
  }

  const questionStats = tryout.questions.map((tq) => {
    const selectedIds = answersByQuestion.get(tq.questionId) ?? [];
    const optionMap = new Map(tq.question.options.map((o) => [o.id, o]));

    let correctOrMaxCount = 0;
    let totalWeight = 0;
    for (const optId of selectedIds) {
      const opt = optionMap.get(optId);
      if (!opt) continue;
      if (tq.subtest === "TKP") {
        totalWeight += opt.weight;
        if (opt.weight === 5) correctOrMaxCount += 1;
      } else if (opt.isCorrect) {
        correctOrMaxCount += 1;
      }
    }

    const denominator = finishedCount > 0 ? finishedCount : 1;
    return {
      questionId: tq.questionId,
      subtest: tq.subtest,
      orderNumber: tq.orderNumber,
      topic: tq.question.topic,
      questionText: tq.question.questionText,
      answeredCount: selectedIds.length,
      correctCount: correctOrMaxCount,
      correctPercentage: finishedCount === 0 ? 0 : Math.round((correctOrMaxCount / denominator) * 10000) / 100,
      avgWeight: tq.subtest === "TKP" && selectedIds.length > 0
        ? Math.round((totalWeight / selectedIds.length) * 100) / 100
        : null,
    };
  });

  return {
    tryoutId: tryout.id,
    title: tryout.title,
    status: tryout.status,
    registrationsCount: tryout._count.registrations,
    attemptsCount: tryout._count.attempts,
    finishedCount,
    passCount,
    passRate: finishedCount === 0 ? 0 : Math.round((passCount / finishedCount) * 10000) / 100,
    averages: {
      total: avg(results.map((r) => r.scoreTotal)),
      twk: avg(results.map((r) => r.scoreTwk)),
      tiu: avg(results.map((r) => r.scoreTiu)),
      tkp: avg(results.map((r) => r.scoreTkp)),
    },
    highestScore: results[0]?.scoreTotal ?? 0,
    lowestScore: results[results.length - 1]?.scoreTotal ?? 0,
    scoreDistribution: buckets,
    questionStats,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. ATURAN SUBTES & BANK SOAL (TEACHER & ADMIN)
// ═════════════════════════════════════════════════════════════════════════════

tryoutsRouter.get(
  "/api/tryouts/subtest-rules",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    const rules = await prisma.subtestRule.findMany({ orderBy: { subtest: "asc" } });
    return res.json({ rules });
  }),
);

tryoutsRouter.get(
  "/api/question-bank",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const subtest = typeof req.query.subtest === "string" ? req.query.subtest : undefined;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: Record<string, unknown> = {};
    if (subtest && ["TWK", "TIU", "TKP"].includes(subtest)) {
      where.subtest = subtest as TryoutSubtest;
    }
    if (search) {
      where.OR = [
        { questionText: { contains: search, mode: "insensitive" } },
        { topic: { contains: search, mode: "insensitive" } },
      ];
    }

    const questions = await prisma.questionBank.findMany({
      where,
      include: {
        options: { orderBy: { orderNumber: "asc" } },
        createdBy: { select: { id: true, name: true, role: true } },
      },
      orderBy: [{ subtest: "asc" }, { createdAt: "desc" }],
    });

    return res.json({ questions });
  }),
);

const questionOptionInputSchema = z.object({
  label: z.string().min(1).max(4),
  text: z.string().min(1),
  isCorrect: z.boolean().default(false),
  weight: z.number().int().min(0).max(5).default(0),
});

const createQuestionBankSchema = z.object({
  subtest: z.enum(["TWK", "TIU", "TKP"]),
  topic: z.string().max(120).optional(),
  questionText: z.string().min(5, "Teks soal minimal 5 karakter"),
  explanation: z.string().optional(),
  isSample: z.boolean().optional().default(false),
  options: z.array(questionOptionInputSchema).length(5, "Setiap soal SKD harus memiliki 5 opsi (A-E)"),
});

function validateOptionsBySubtest(
  subtest: TryoutSubtest,
  options: Array<{ label: string; text: string; isCorrect: boolean; weight: number }>,
): string | null {
  if (subtest === "TWK" || subtest === "TIU") {
    const correctCount = options.filter((o) => o.isCorrect).length;
    if (correctCount !== 1) {
      return `Soal ${subtest} wajib memiliki tepat 1 opsi benar.`;
    }
  } else {
    for (const o of options) {
      if (o.weight < 1 || o.weight > 5) {
        return "Setiap opsi soal TKP wajib memiliki bobot 1 sampai 5.";
      }
    }
  }
  return null;
}

tryoutsRouter.post(
  "/api/question-bank",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const parsed = createQuestionBankSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Input soal tidak valid", errors: parsed.error.issues });
    }

    const validationError = validateOptionsBySubtest(parsed.data.subtest, parsed.data.options);
    if (validationError) return res.status(400).json({ message: validationError });

    const created = await prisma.questionBank.create({
      data: {
        subtest: parsed.data.subtest,
        topic: parsed.data.topic ?? null,
        questionText: parsed.data.questionText,
        explanation: parsed.data.explanation ?? null,
        isSample: parsed.data.isSample,
        createdById: auth.uid,
        options: {
          create: parsed.data.options.map((opt, idx) => ({
            label: opt.label,
            text: opt.text,
            isCorrect: parsed.data.subtest === "TKP" ? opt.weight === 5 : opt.isCorrect,
            weight: parsed.data.subtest === "TKP" ? opt.weight : opt.isCorrect ? 5 : 0,
            orderNumber: idx + 1,
          })),
        },
      },
      include: { options: { orderBy: { orderNumber: "asc" } } },
    });

    return res.status(201).json({ question: created });
  }),
);

const updateQuestionBankSchema = z.object({
  topic: z.string().max(120).nullable().optional(),
  questionText: z.string().min(5).optional(),
  explanation: z.string().nullable().optional(),
  options: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1).max(4).optional(),
        text: z.string().min(1).optional(),
        isCorrect: z.boolean().optional(),
        weight: z.number().int().min(0).max(5).optional(),
      }),
    )
    .optional(),
});

tryoutsRouter.patch(
  "/api/question-bank/:questionId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const questionId = String(req.params.questionId);
    const existing = await prisma.questionBank.findUnique({
      where: { id: questionId },
      include: { options: { orderBy: { orderNumber: "asc" } } },
    });
    if (!existing) return res.status(404).json({ message: "Soal tidak ditemukan" });

    // Teacher hanya boleh edit soal buatannya sendiri atau mengisi pembahasan pada paket draf miliknya
    if (auth.role === "TEACHER" && existing.createdById !== auth.uid) {
      const usedInOwnDraft = await prisma.tryoutQuestion.findFirst({
        where: {
          questionId,
          tryout: { createdById: auth.uid, status: "DRAFT" },
        },
        select: { id: true },
      });
      if (!usedInOwnDraft) {
        return res.status(403).json({ message: "Anda hanya dapat mengubah soal buatan sendiri atau pembahasan pada tryout draf milik Anda." });
      }
    }

    const parsed = updateQuestionBankSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Input pembaruan soal tidak valid", errors: parsed.error.issues });
    }

    // Jika bukan pembuat soal (mis. teacher mengisi pembahasan soal bank bersama di drafnya), batasi hanya boleh ubah explanation
    if (auth.role === "TEACHER" && existing.createdById !== auth.uid && (parsed.data.options || parsed.data.questionText)) {
      return res.status(403).json({ message: "Anda hanya dapat mengisi pembahasan untuk soal dari bank bersama." });
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.options && parsed.data.options.length > 0) {
        const merged = existing.options.map((opt) => {
          const patch = parsed.data.options!.find((o) => o.id === opt.id);
          return {
            id: opt.id,
            label: patch?.label ?? opt.label,
            text: patch?.text ?? opt.text,
            isCorrect: patch?.isCorrect ?? opt.isCorrect,
            weight: patch?.weight ?? opt.weight,
          };
        });
        const errMsg = validateOptionsBySubtest(existing.subtest, merged);
        if (errMsg) throw new Error(errMsg);

        for (const opt of merged) {
          await tx.questionOption.update({
            where: { id: opt.id },
            data: {
              label: opt.label,
              text: opt.text,
              isCorrect: existing.subtest === "TKP" ? opt.weight === 5 : opt.isCorrect,
              weight: existing.subtest === "TKP" ? opt.weight : opt.isCorrect ? 5 : 0,
            },
          });
        }
      }

      return tx.questionBank.update({
        where: { id: questionId },
        data: {
          ...(parsed.data.topic !== undefined ? { topic: parsed.data.topic } : {}),
          ...(parsed.data.questionText !== undefined ? { questionText: parsed.data.questionText } : {}),
          ...(parsed.data.explanation !== undefined ? { explanation: parsed.data.explanation } : {}),
        },
        include: { options: { orderBy: { orderNumber: "asc" } } },
      });
    });

    return res.json({ question: updated });
  }),
);

// ═════════════════════════════════════════════════════════════════════════════
// 2. TEACHER ENDPOINTS
// ═════════════════════════════════════════════════════════════════════════════

const teacherCreateTryoutSchema = z.object({
  title: z.string().min(3, "Judul tryout minimal 3 karakter").max(180),
  description: z.string().max(2000).optional(),
  access: z.enum(["FREE", "PREMIUM"]).optional().default("FREE"),
  durationMinutes: z.coerce.number().int().min(10).max(300).optional().default(100),
  quota: z.coerce.number().int().positive().nullable().optional(),
});

tryoutsRouter.get(
  "/api/teacher/tryouts",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const where = auth.role === "TEACHER" ? { createdById: auth.uid } : {};
    const tryouts = await prisma.tryout.findMany({
      where,
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        reviewedBy: { select: { id: true, name: true } },
        questions: { select: { subtest: true } },
        _count: { select: { registrations: true, attempts: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const formatted = tryouts.map((t) => {
      const subtestCounts = { TWK: 0, TIU: 0, TKP: 0 };
      for (const q of t.questions) subtestCounts[q.subtest] += 1;
      const { questions: _q, ...rest } = t;
      return { ...rest, subtestCounts, totalQuestions: t.questions.length };
    });

    return res.json({ tryouts: formatted });
  }),
);

tryoutsRouter.get(
  "/api/teacher/tryouts/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const tryout = await prisma.tryout.findUnique({
      where: { id },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        reviewedBy: { select: { id: true, name: true } },
        questions: {
          orderBy: { orderNumber: "asc" },
          include: {
            question: { include: { options: { orderBy: { orderNumber: "asc" } } } },
          },
        },
        _count: { select: { registrations: true, attempts: true } },
      },
    });

    if (!tryout) return res.status(404).json({ message: "Tryout tidak ditemukan" });
    if (auth.role === "TEACHER" && tryout.createdById !== auth.uid) {
      return res.status(403).json({ message: "Anda hanya dapat mengakses tryout buatan Anda sendiri." });
    }

    return res.json({ tryout });
  }),
);

tryoutsRouter.post(
  "/api/teacher/tryouts",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const parsed = teacherCreateTryoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Data tryout tidak valid", errors: parsed.error.issues });
    }

    const tryout = await prisma.tryout.create({
      data: {
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        access: parsed.data.access,
        durationMinutes: parsed.data.durationMinutes,
        quota: parsed.data.quota ?? null,
        status: "DRAFT",
        createdById: auth.uid,
      },
    });

    return res.status(201).json({ tryout });
  }),
);

tryoutsRouter.patch(
  "/api/teacher/tryouts/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const existing = await prisma.tryout.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    if (auth.role === "TEACHER") {
      if (existing.createdById !== auth.uid) {
        return res.status(403).json({ message: "Anda tidak memiliki izin mengubah tryout milik pengajar lain." });
      }
      if (existing.status !== "DRAFT") {
        return res.status(403).json({ message: "Teacher hanya dapat mengubah tryout yang berstatus draf." });
      }
    }

    const parsed = teacherCreateTryoutSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Data pembaruan tidak valid", errors: parsed.error.issues });
    }

    const updated = await prisma.tryout.update({
      where: { id },
      data: {
        ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.access !== undefined ? { access: parsed.data.access } : {}),
        ...(parsed.data.durationMinutes !== undefined ? { durationMinutes: parsed.data.durationMinutes } : {}),
        ...(parsed.data.quota !== undefined ? { quota: parsed.data.quota } : {}),
      },
    });

    return res.json({ tryout: updated });
  }),
);

const composeQuestionsSchema = z.object({
  questionIds: z.array(z.string().min(1)).min(1, "Pilih minimal 1 soal"),
});

tryoutsRouter.put(
  "/api/teacher/tryouts/:id/questions",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const existing = await prisma.tryout.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    if (auth.role === "TEACHER") {
      if (existing.createdById !== auth.uid) {
        return res.status(403).json({ message: "Anda tidak memiliki izin mengubah soal tryout ini." });
      }
      if (existing.status !== "DRAFT") {
        return res.status(403).json({ message: "Komposisi soal hanya dapat diubah saat status tryout masih draf." });
      }
    }

    const parsed = composeQuestionsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Daftar soal tidak valid", errors: parsed.error.issues });
    }

    const uniqueIds = Array.from(new Set(parsed.data.questionIds));
    const bankQuestions = await prisma.questionBank.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, subtest: true },
    });

    if (bankQuestions.length !== uniqueIds.length) {
      return res.status(400).json({ message: "Sebagian soal tidak ditemukan di bank soal." });
    }

    const byId = new Map(bankQuestions.map((q) => [q.id, q]));
    const subtestRank: Record<TryoutSubtest, number> = { TWK: 1, TIU: 2, TKP: 3 };
    const ordered = uniqueIds
      .map((qid) => byId.get(qid)!)
      .sort((a, b) => subtestRank[a.subtest] - subtestRank[b.subtest]);

    await prisma.$transaction(async (tx) => {
      await tx.tryoutQuestion.deleteMany({ where: { tryoutId: id } });
      await tx.tryoutQuestion.createMany({
        data: ordered.map((q, idx) => ({
          tryoutId: id,
          questionId: q.id,
          subtest: q.subtest,
          orderNumber: idx + 1,
        })),
      });
    });

    const subtestCounts = { TWK: 0, TIU: 0, TKP: 0 };
    for (const q of ordered) subtestCounts[q.subtest] += 1;

    return res.json({
      ok: true,
      totalQuestions: ordered.length,
      subtestCounts,
    });
  }),
);

tryoutsRouter.post(
  "/api/teacher/tryouts/:id/auto-compose",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const existing = await prisma.tryout.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    if (auth.role === "TEACHER") {
      if (existing.createdById !== auth.uid) {
        return res.status(403).json({ message: "Forbidden" });
      }
      if (existing.status !== "DRAFT") {
        return res.status(403).json({ message: "Hanya tryout draf yang dapat disusun ulang." });
      }
    }

    const rules = await prisma.subtestRule.findMany();
    const ruleCount = {
      TWK: rules.find((r) => r.subtest === "TWK")?.questionCount ?? 30,
      TIU: rules.find((r) => r.subtest === "TIU")?.questionCount ?? 35,
      TKP: rules.find((r) => r.subtest === "TKP")?.questionCount ?? 45,
    };

    const chosen: Array<{ questionId: string; subtest: TryoutSubtest }> = [];
    for (const subtest of ["TWK", "TIU", "TKP"] as TryoutSubtest[]) {
      const pool = await prisma.questionBank.findMany({
        where: { subtest },
        select: { id: true },
        take: ruleCount[subtest],
        orderBy: { createdAt: "asc" },
      });
      if (pool.length < ruleCount[subtest]) {
        return res.status(400).json({
          message: `Bank soal ${subtest} belum mencukupi (${pool.length}/${ruleCount[subtest]}). Tambahkan soal terlebih dahulu.`,
        });
      }
      for (const q of pool) {
        chosen.push({ questionId: q.id, subtest });
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.tryoutQuestion.deleteMany({ where: { tryoutId: id } });
      await tx.tryoutQuestion.createMany({
        data: chosen.map((q, idx) => ({
          tryoutId: id,
          questionId: q.questionId,
          subtest: q.subtest,
          orderNumber: idx + 1,
        })),
      });
    });

    return res.json({ ok: true, subtestCounts: ruleCount, totalQuestions: chosen.length });
  }),
);

tryoutsRouter.post(
  "/api/teacher/tryouts/:id/submit",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const existing = await prisma.tryout.findUnique({
      where: { id },
      include: { questions: { select: { subtest: true } } },
    });
    if (!existing) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    if (auth.role === "TEACHER" && existing.createdById !== auth.uid) {
      return res.status(403).json({ message: "Anda hanya dapat mengajukan tryout buatan sendiri." });
    }
    if (existing.status !== "DRAFT") {
      return res.status(400).json({ message: "Hanya tryout berstatus draf yang dapat diajukan." });
    }

    const rules = await prisma.subtestRule.findMany();
    const expected = {
      TWK: rules.find((r) => r.subtest === "TWK")?.questionCount ?? 30,
      TIU: rules.find((r) => r.subtest === "TIU")?.questionCount ?? 35,
      TKP: rules.find((r) => r.subtest === "TKP")?.questionCount ?? 45,
    };
    const actual = { TWK: 0, TIU: 0, TKP: 0 };
    for (const q of existing.questions) actual[q.subtest] += 1;

    if (actual.TWK !== expected.TWK || actual.TIU !== expected.TIU || actual.TKP !== expected.TKP) {
      return res.status(400).json({
        message: `Komposisi soal harus sesuai aturan SKD (${expected.TWK} TWK, ${expected.TIU} TIU, ${expected.TKP} TKP). Saat ini: ${actual.TWK} TWK, ${actual.TIU} TIU, ${actual.TKP} TKP.`,
      });
    }

    const updated = await prisma.tryout.update({
      where: { id },
      data: {
        status: "SUBMITTED",
        submittedAt: new Date(),
        reviewNote: null,
      },
    });

    return res.json({ tryout: updated });
  }),
);

tryoutsRouter.get(
  "/api/teacher/tryouts/:id/stats",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const tryout = await prisma.tryout.findUnique({ where: { id }, select: { id: true, createdById: true } });
    if (!tryout) return res.status(404).json({ message: "Tryout tidak ditemukan" });
    if (auth.role === "TEACHER" && tryout.createdById !== auth.uid) {
      return res.status(403).json({ message: "Anda hanya dapat melihat statistik tryout buatan sendiri." });
    }

    const stats = await computeTryoutStatistics(id);
    return res.json({ stats });
  }),
);

// ═════════════════════════════════════════════════════════════════════════════
// 3. ADMIN ENDPOINTS
// ═════════════════════════════════════════════════════════════════════════════

tryoutsRouter.get(
  "/api/admin/tryouts",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const tryouts = await prisma.tryout.findMany({
      include: {
        createdBy: { select: { id: true, name: true, email: true, role: true } },
        reviewedBy: { select: { id: true, name: true } },
        questions: { select: { subtest: true } },
        _count: { select: { registrations: true, attempts: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const formatted = tryouts.map((t) => {
      const subtestCounts = { TWK: 0, TIU: 0, TKP: 0 };
      for (const q of t.questions) subtestCounts[q.subtest] += 1;
      const { questions: _q, ...rest } = t;
      return { ...rest, subtestCounts, totalQuestions: t.questions.length };
    });

    return res.json({ tryouts: formatted });
  }),
);

tryoutsRouter.get(
  "/api/admin/tryouts/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = String(req.params.id);
    await syncTryoutLifecycleIfNeeded(id);

    const tryout = await prisma.tryout.findUnique({
      where: { id },
      include: {
        createdBy: { select: { id: true, name: true, email: true, role: true } },
        reviewedBy: { select: { id: true, name: true } },
        questions: {
          orderBy: { orderNumber: "asc" },
          include: {
            question: { include: { options: { orderBy: { orderNumber: "asc" } } } },
          },
        },
        keyChangeLogs: {
          orderBy: { changedAt: "desc" },
          include: {
            changedBy: { select: { id: true, name: true, email: true } },
            question: { select: { id: true, subtest: true, questionText: true } },
          },
        },
        _count: { select: { registrations: true, attempts: true } },
      },
    });

    if (!tryout) return res.status(404).json({ message: "Tryout tidak ditemukan" });
    return res.json({ tryout });
  }),
);

const adminTryoutWriteSchema = z.object({
  title: z.string().min(3).max(180),
  description: z.string().max(2000).nullable().optional(),
  access: z.enum(["FREE", "PREMIUM"]).optional(),
  status: z.enum(["DRAFT", "SUBMITTED", "SCHEDULED", "ONGOING", "CLOSED"]).optional(),
  openAt: z.string().datetime().nullable().optional(),
  closeAt: z.string().datetime().nullable().optional(),
  durationMinutes: z.coerce.number().int().min(1).max(300).optional(),
  quota: z.coerce.number().int().positive().nullable().optional(),
});

tryoutsRouter.post(
  "/api/admin/tryouts",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = adminTryoutWriteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Input tidak valid", errors: parsed.error.issues });
    }

    const openAt = parsed.data.openAt ? new Date(parsed.data.openAt) : null;
    const closeAt = parsed.data.closeAt ? new Date(parsed.data.closeAt) : null;
    if (openAt && closeAt && closeAt <= openAt) {
      return res.status(400).json({ message: "Waktu tutup harus lebih lambat dari waktu buka." });
    }

    const tryout = await prisma.tryout.create({
      data: {
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        access: parsed.data.access ?? "FREE",
        status: parsed.data.status ?? "DRAFT",
        openAt,
        closeAt,
        durationMinutes: parsed.data.durationMinutes ?? 100,
        quota: parsed.data.quota ?? null,
        createdById: auth.uid,
        reviewedById: auth.uid,
        reviewedAt: new Date(),
      },
    });

    return res.status(201).json({ tryout });
  }),
);

tryoutsRouter.patch(
  "/api/admin/tryouts/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = String(req.params.id);
    const existing = await prisma.tryout.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    const parsed = adminTryoutWriteSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Data pembaruan tidak valid", errors: parsed.error.issues });
    }

    const openAt = parsed.data.openAt !== undefined
      ? (parsed.data.openAt ? new Date(parsed.data.openAt) : null)
      : existing.openAt;
    const closeAt = parsed.data.closeAt !== undefined
      ? (parsed.data.closeAt ? new Date(parsed.data.closeAt) : null)
      : existing.closeAt;

    if (openAt && closeAt && closeAt <= openAt) {
      return res.status(400).json({ message: "Waktu tutup harus lebih lambat dari waktu buka." });
    }

    const updated = await prisma.tryout.update({
      where: { id },
      data: {
        ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.access !== undefined ? { access: parsed.data.access } : {}),
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.openAt !== undefined ? { openAt } : {}),
        ...(parsed.data.closeAt !== undefined ? { closeAt } : {}),
        ...(parsed.data.durationMinutes !== undefined ? { durationMinutes: parsed.data.durationMinutes } : {}),
        ...(parsed.data.quota !== undefined ? { quota: parsed.data.quota } : {}),
      },
    });

    if (updated.status === "CLOSED") {
      await computeAndSaveTryoutRankings(updated.id, prisma);
    }

    return res.json({ tryout: updated });
  }),
);

const reviewTryoutSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  reviewNote: z.string().max(1000).optional(),
  openAt: z.string().datetime().optional(),
  closeAt: z.string().datetime().optional(),
  durationMinutes: z.coerce.number().int().min(1).max(300).optional(),
  quota: z.coerce.number().int().positive().nullable().optional(),
  access: z.enum(["FREE", "PREMIUM"]).optional(),
});

tryoutsRouter.post(
  "/api/admin/tryouts/:id/review",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    // Teacher tidak boleh menyetujui paketnya sendiri; hanya ADMIN yang berwenang.
    if (!requireRole(auth, ["ADMIN"])) {
      return res.status(403).json({ message: "Hanya Admin yang berwenang menyetujui atau menolak paket tryout." });
    }

    const id = String(req.params.id);
    const existing = await prisma.tryout.findUnique({
      where: { id },
      include: { _count: { select: { questions: true } } },
    });
    if (!existing) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    if (existing.createdById === auth.uid && req.body?.decision === "APPROVE" && auth.role !== "ADMIN") {
      return res.status(403).json({ message: "Pembuat paket tidak diperbolehkan menyetujui paketnya sendiri." });
    }

    const parsed = reviewTryoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Input review tidak valid", errors: parsed.error.issues });
    }

    const now = new Date();

    if (parsed.data.decision === "REJECT") {
      const note = parsed.data.reviewNote?.trim();
      if (!note) {
        return res.status(400).json({ message: "Catatan penolakan wajib diisi agar pengajar mengetahui perbaikannya." });
      }
      const rejected = await prisma.tryout.update({
        where: { id },
        data: {
          status: "DRAFT",
          reviewedById: auth.uid,
          reviewedAt: now,
          reviewNote: note,
        },
      });
      return res.json({ tryout: rejected });
    }

    if (existing._count.questions === 0) {
      return res.status(400).json({ message: "Tryout belum memiliki soal sehingga tidak dapat disetujui." });
    }

    const openAt = parsed.data.openAt ? new Date(parsed.data.openAt) : existing.openAt;
    const closeAt = parsed.data.closeAt ? new Date(parsed.data.closeAt) : existing.closeAt;
    if (!openAt || !closeAt) {
      return res.status(400).json({ message: "Waktu buka dan waktu tutup wajib ditentukan saat menyetujui tryout." });
    }
    if (closeAt <= openAt) {
      return res.status(400).json({ message: "Waktu tutup harus lebih lambat dari waktu buka." });
    }

    let nextStatus: TryoutStatus = "SCHEDULED";
    if (closeAt <= now) {
      nextStatus = "CLOSED";
    } else if (openAt <= now) {
      nextStatus = "ONGOING";
    }

    const approved = await prisma.tryout.update({
      where: { id },
      data: {
        status: nextStatus,
        openAt,
        closeAt,
        durationMinutes: parsed.data.durationMinutes ?? existing.durationMinutes,
        quota: parsed.data.quota !== undefined ? parsed.data.quota : existing.quota,
        access: parsed.data.access ?? existing.access,
        reviewedById: auth.uid,
        reviewedAt: now,
        reviewNote: parsed.data.reviewNote?.trim() || "Disetujui Admin",
      },
    });

    return res.json({ tryout: approved });
  }),
);

const updateRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        subtest: z.enum(["TWK", "TIU", "TKP"]),
        questionCount: z.coerce.number().int().min(1).max(100),
        correctScore: z.coerce.number().int().min(1).max(20),
        passingGrade: z.coerce.number().int().min(0).max(500),
      }),
    )
    .min(1),
});

tryoutsRouter.put(
  "/api/admin/subtest-rules",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = updateRulesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Aturan subtes tidak valid", errors: parsed.error.issues });
    }

    const updated = [];
    for (const r of parsed.data.rules) {
      const row = await prisma.subtestRule.upsert({
        where: { subtest: r.subtest },
        create: {
          subtest: r.subtest,
          questionCount: r.questionCount,
          correctScore: r.correctScore,
          passingGrade: r.passingGrade,
          updatedById: auth.uid,
        },
        update: {
          questionCount: r.questionCount,
          correctScore: r.correctScore,
          passingGrade: r.passingGrade,
          updatedById: auth.uid,
        },
      });
      updated.push(row);
    }

    return res.json({ rules: updated });
  }),
);

const updateAnswerKeySchema = z.object({
  tryoutId: z.string().optional(),
  reason: z.string().max(500).optional(),
  recalculateAffectedTryouts: z.boolean().optional().default(true),
  options: z
    .array(
      z.object({
        optionId: z.string().min(1),
        isCorrect: z.boolean().optional(),
        weight: z.number().int().min(1).max(5).optional(),
      }),
    )
    .min(1),
});

tryoutsRouter.patch(
  "/api/admin/questions/:questionId/answer-key",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = updateAnswerKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Data kunci jawaban tidak valid", errors: parsed.error.issues });
    }

    try {
      const result = await updateQuestionAnswerKeyAndLog({
        questionId: String(req.params.questionId),
        changedById: auth.uid,
        tryoutId: parsed.data.tryoutId,
        reason: parsed.data.reason,
        recalculateAffectedTryouts: parsed.data.recalculateAffectedTryouts,
        options: parsed.data.options,
        prismaClient: prisma,
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(400).json({ message: err.message || "Gagal memperbarui kunci jawaban" });
    }
  }),
);

tryoutsRouter.get(
  "/api/admin/tryouts/:id/active-attempts",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = String(req.params.id);
    const now = new Date();
    const attempts = await prisma.tryoutAttempt.findMany({
      where: { tryoutId: id, status: "IN_PROGRESS" },
      include: {
        user: { select: { id: true, name: true, email: true } },
        answers: { select: { selectedOptionId: true, isDoubtful: true } },
      },
      orderBy: { startedAt: "asc" },
    });

    const formatted = attempts.map((a) => ({
      attemptId: a.id,
      user: a.user,
      startedAt: a.startedAt,
      expiresAt: a.expiresAt,
      remainingSeconds: Math.max(0, Math.floor((a.expiresAt.getTime() - now.getTime()) / 1000)),
      extraMinutesAdded: a.extraMinutesAdded,
      answeredCount: a.answers.filter((ans) => Boolean(ans.selectedOptionId)).length,
      doubtfulCount: a.answers.filter((ans) => ans.isDoubtful).length,
    }));

    return res.json({ activeAttempts: formatted });
  }),
);

const extendTimeSchema = z.object({
  attemptId: z.string().optional(),
  extraMinutes: z.coerce.number().int().min(1).max(60),
});

tryoutsRouter.post(
  "/api/admin/tryouts/:id/extend-time",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = String(req.params.id);
    const tryout = await prisma.tryout.findUnique({ where: { id } });
    if (!tryout) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    const parsed = extendTimeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Durasi penambahan waktu tidak valid (1-60 menit).", errors: parsed.error.issues });
    }

    const targets = await prisma.tryoutAttempt.findMany({
      where: {
        tryoutId: id,
        status: "IN_PROGRESS",
        ...(parsed.data.attemptId ? { id: parsed.data.attemptId } : {}),
      },
    });

    if (targets.length === 0) {
      return res.status(404).json({ message: "Tidak ada attempt aktif yang dapat ditambah waktunya." });
    }

    const eligible = targets.filter((a) => a.extraMinutesAdded === 0);
    if (eligible.length === 0) {
      return res.status(400).json({ message: "Penambahan waktu hanya dapat dilakukan satu kali untuk setiap peserta." });
    }

    const now = new Date();
    const extraMs = parsed.data.extraMinutes * 60_000;
    let updatedCount = 0;

    for (const att of eligible) {
      let nextExpires = new Date(att.expiresAt.getTime() + extraMs);
      if (tryout.closeAt && nextExpires > tryout.closeAt) {
        nextExpires = tryout.closeAt;
      }
      await prisma.tryoutAttempt.update({
        where: { id: att.id },
        data: {
          expiresAt: nextExpires,
          extraMinutesAdded: parsed.data.extraMinutes,
          timeExtendedAt: now,
          timeExtendedById: auth.uid,
        },
      });
      updatedCount += 1;
    }

    return res.json({
      ok: true,
      updatedCount,
      extraMinutes: parsed.data.extraMinutes,
    });
  }),
);

tryoutsRouter.post(
  "/api/admin/tryouts/:id/recalculate",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = String(req.params.id);
    const exists = await prisma.tryout.findUnique({ where: { id }, select: { id: true } });
    if (!exists) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    const summary = await recalculateTryoutScores(id, auth.uid, prisma);
    return res.json({ ok: true, ...summary });
  }),
);

tryoutsRouter.get(
  "/api/admin/tryouts/:id/stats",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = String(req.params.id);
    const stats = await computeTryoutStatistics(id);
    if (!stats) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    const keyChangeLogs = await prisma.answerKeyChangeLog.findMany({
      where: {
        OR: [
          { tryoutId: id },
          { question: { tryoutQuestions: { some: { tryoutId: id } } } },
        ],
      },
      include: {
        changedBy: { select: { id: true, name: true, email: true } },
        question: { select: { id: true, subtest: true, questionText: true } },
      },
      orderBy: { changedAt: "desc" },
      take: 50,
    });

    return res.json({ stats, keyChangeLogs });
  }),
);

tryoutsRouter.get(
  "/api/admin/tryouts/:id/export-csv",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = String(req.params.id);
    const tryout = await prisma.tryout.findUnique({ where: { id }, select: { id: true, title: true } });
    if (!tryout) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    await computeAndSaveTryoutRankings(id, prisma);

    const rankings = await prisma.tryoutRanking.findMany({
      where: { tryoutId: id },
      orderBy: { rank: "asc" },
      include: {
        user: { select: { name: true, email: true } },
        attempt: { include: { result: true } },
      },
    });

    const header = [
      "Peringkat",
      "Persentil",
      "Nama Peserta",
      "Email",
      "Skor TWK",
      "Skor TIU",
      "Skor TKP",
      "Skor Total",
      "Status Kelulusan",
      "Waktu Kumpul (UTC)",
    ].join(",");

    const rows = rankings.map((r) => {
      const passedLabel = r.attempt.result?.passed ? "LULUS" : "TIDAK LULUS";
      return [
        csvCell(r.rank),
        csvCell(`${r.percentile}%`),
        csvCell(r.user.name || "-"),
        csvCell(r.user.email),
        csvCell(r.scoreTwk),
        csvCell(r.scoreTiu),
        csvCell(r.scoreTkp),
        csvCell(r.scoreTotal),
        csvCell(passedLabel),
        csvCell(r.submittedAt.toISOString()),
      ].join(",");
    });

    const csvContent = [header, ...rows].join("\n");
    const safeFileName = tryout.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "tryout";

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="hasil-${safeFileName}.csv"`);
    return res.send(csvContent);
  }),
);

// ═════════════════════════════════════════════════════════════════════════════
// 4. PARTICIPANT (STUDENT / USER) ENDPOINTS
// ═════════════════════════════════════════════════════════════════════════════

tryoutsRouter.get(
  "/api/tryouts",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    await runTryoutScheduledJobs(prisma);

    const [isPremiumUser, rules, tryouts] = await Promise.all([
      auth.role === "STUDENT" ? isUserPremium(auth.uid, prisma) : Promise.resolve(true),
      getSubtestRulesMap(prisma),
      prisma.tryout.findMany({
        where: { status: { in: ["SCHEDULED", "ONGOING", "CLOSED"] } },
        include: {
          _count: { select: { questions: true, registrations: true } },
          registrations: { where: { userId: auth.uid }, select: { id: true, registeredAt: true } },
          attempts: {
            where: { userId: auth.uid },
            select: { id: true, status: true, startedAt: true, expiresAt: true, submittedAt: true },
          },
        },
        orderBy: [{ openAt: "asc" }, { createdAt: "desc" }],
      }),
    ]);

    const items = tryouts.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      access: t.access,
      openAt: t.openAt,
      closeAt: t.closeAt,
      durationMinutes: t.durationMinutes,
      quota: t.quota,
      totalQuestions: t._count.questions,
      registeredCount: t._count.registrations,
      isRegistered: t.registrations.length > 0,
      attempt: t.attempts[0] ?? null,
    }));

    return res.json({
      isPremiumUser,
      subtestRules: rules,
      tryouts: items,
      grouped: {
        upcoming: items.filter((i) => i.status === "SCHEDULED"),
        ongoing: items.filter((i) => i.status === "ONGOING"),
        closed: items.filter((i) => i.status === "CLOSED"),
      },
    });
  }),
);

tryoutsRouter.get(
  "/api/tryouts/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const id = String(req.params.id);
    const synced = await syncTryoutLifecycleIfNeeded(id);
    if (!synced || ["DRAFT", "SUBMITTED"].includes(synced.status)) {
      return res.status(404).json({ message: "Tryout tidak ditemukan" });
    }

    const [isPremiumUser, rules, detail] = await Promise.all([
      auth.role === "STUDENT" ? isUserPremium(auth.uid, prisma) : Promise.resolve(true),
      getSubtestRulesMap(prisma),
      prisma.tryout.findUnique({
        where: { id },
        include: {
          _count: { select: { questions: true, registrations: true } },
          registrations: { where: { userId: auth.uid }, select: { id: true, registeredAt: true } },
          attempts: {
            where: { userId: auth.uid },
            select: { id: true, status: true, startedAt: true, expiresAt: true, submittedAt: true },
          },
        },
      }),
    ]);

    if (!detail) return res.status(404).json({ message: "Tryout tidak ditemukan" });

    return res.json({
      isPremiumUser,
      subtestRules: rules,
      tryout: {
        id: detail.id,
        title: detail.title,
        description: detail.description,
        status: detail.status,
        access: detail.access,
        openAt: detail.openAt,
        closeAt: detail.closeAt,
        durationMinutes: detail.durationMinutes,
        quota: detail.quota,
        totalQuestions: detail._count.questions,
        registeredCount: detail._count.registrations,
        isRegistered: detail.registrations.length > 0,
        attempt: detail.attempts[0] ?? null,
      },
    });
  }),
);

tryoutsRouter.post(
  "/api/tryouts/:id/register",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) {
      return res.status(403).json({ message: "Hanya peserta (student) yang dapat mendaftar tryout." });
    }

    const id = String(req.params.id);
    const tryout = await syncTryoutLifecycleIfNeeded(id);
    if (!tryout || ["DRAFT", "SUBMITTED"].includes(tryout.status)) {
      return res.status(404).json({ message: "Tryout tidak ditemukan." });
    }
    if (tryout.status === "CLOSED") {
      return res.status(400).json({ message: "Pendaftaran ditutup karena tryout telah selesai." });
    }

    if (tryout.access === "PREMIUM") {
      const premium = await isUserPremium(auth.uid, prisma);
      if (!premium) {
        return res.status(403).json({ message: PREMIUM_REQUIRED_MESSAGE, code: "PREMIUM_REQUIRED" });
      }
    }

    const existingReg = await prisma.tryoutRegistration.findUnique({
      where: { userId_tryoutId: { userId: auth.uid, tryoutId: id } },
    });
    if (existingReg) {
      return res.json({ registration: existingReg, alreadyRegistered: true });
    }

    if (tryout.quota && tryout.quota > 0) {
      const count = await prisma.tryoutRegistration.count({ where: { tryoutId: id } });
      if (count >= tryout.quota) {
        return res.status(400).json({ message: "Kuota peserta tryout ini sudah penuh." });
      }
    }

    const registration = await prisma.tryoutRegistration.create({
      data: { userId: auth.uid, tryoutId: id },
    });

    return res.status(201).json({ registration });
  }),
);

tryoutsRouter.post(
  "/api/tryouts/:id/start",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) {
      return res.status(403).json({ message: "Hanya peserta yang dapat mengerjakan tryout." });
    }

    const id = String(req.params.id);
    const tryout = await syncTryoutLifecycleIfNeeded(id);
    if (!tryout || ["DRAFT", "SUBMITTED"].includes(tryout.status)) {
      return res.status(404).json({ message: "Tryout tidak ditemukan." });
    }

    if (tryout.access === "PREMIUM") {
      const premium = await isUserPremium(auth.uid, prisma);
      if (!premium) {
        return res.status(403).json({ message: PREMIUM_REQUIRED_MESSAGE, code: "PREMIUM_REQUIRED" });
      }
    }

    if (tryout.status !== "ONGOING") {
      return res.status(400).json({
        message:
          tryout.status === "SCHEDULED"
            ? "Tryout belum dibuka sesuai jadwal."
            : "Tryout sudah ditutup.",
      });
    }

    const registration = await prisma.tryoutRegistration.findUnique({
      where: { userId_tryoutId: { userId: auth.uid, tryoutId: id } },
    });
    if (!registration) {
      return res.status(400).json({ message: "Silakan daftar ke tryout terlebih dahulu sebelum memulai ujian." });
    }

    const now = new Date();
    const existingAttempt = await prisma.tryoutAttempt.findUnique({
      where: { userId_tryoutId: { userId: auth.uid, tryoutId: id } },
    });

    if (existingAttempt) {
      if (existingAttempt.status !== "IN_PROGRESS") {
        return res.status(409).json({ message: "Anda sudah menyelesaikan tryout ini (maksimal 1 kali pengerjaan)." });
      }
      if (now >= existingAttempt.expiresAt || (tryout.closeAt && now >= tryout.closeAt)) {
        await finalizeExpiredAttempt(existingAttempt.id, existingAttempt.expiresAt);
        return res.status(409).json({ message: "Waktu ujian Anda telah habis dan jawaban telah dikumpulkan otomatis." });
      }

      const remainingSeconds = Math.max(0, Math.floor((existingAttempt.expiresAt.getTime() - now.getTime()) / 1000));
      return res.json({
        attempt: {
          id: existingAttempt.id,
          status: existingAttempt.status,
          startedAt: existingAttempt.startedAt,
          expiresAt: existingAttempt.expiresAt,
          remainingSeconds,
        },
        resumed: true,
      });
    }

    const tryoutQuestions = await prisma.tryoutQuestion.findMany({
      where: { tryoutId: id },
      orderBy: { orderNumber: "asc" },
      include: {
        question: {
          include: {
            options: { orderBy: { orderNumber: "asc" }, select: { id: true } },
          },
        },
      },
    });

    if (tryoutQuestions.length === 0) {
      return res.status(400).json({ message: "Tryout belum memiliki soal." });
    }

    // Acak soal per subtes (TWK -> TIU -> TKP) dan acak opsi per soal, simpan per peserta
    const twkQs = shuffleArray(tryoutQuestions.filter((q) => q.subtest === "TWK"));
    const tiuQs = shuffleArray(tryoutQuestions.filter((q) => q.subtest === "TIU"));
    const tkpQs = shuffleArray(tryoutQuestions.filter((q) => q.subtest === "TKP"));
    const orderedQuestions = [...twkQs, ...tiuQs, ...tkpQs];

    const questionOrderJson = orderedQuestions.map((q) => q.questionId);
    const optionOrderJson: Record<string, string[]> = {};
    for (const q of orderedQuestions) {
      optionOrderJson[q.questionId] = shuffleArray(q.question.options.map((o) => o.id));
    }

    const rawEnd = new Date(now.getTime() + tryout.durationMinutes * 60_000);
    const expiresAt = tryout.closeAt && tryout.closeAt < rawEnd ? tryout.closeAt : rawEnd;

    const createdAttempt = await prisma.tryoutAttempt.create({
      data: {
        userId: auth.uid,
        tryoutId: id,
        status: "IN_PROGRESS",
        startedAt: now,
        expiresAt,
        questionOrderJson,
        optionOrderJson,
      },
    });

    const remainingSeconds = Math.max(0, Math.floor((createdAttempt.expiresAt.getTime() - now.getTime()) / 1000));
    return res.status(201).json({
      attempt: {
        id: createdAttempt.id,
        status: createdAttempt.status,
        startedAt: createdAttempt.startedAt,
        expiresAt: createdAttempt.expiresAt,
        remainingSeconds,
      },
      resumed: false,
    });
  }),
);

tryoutsRouter.get(
  "/api/tryouts/:id/attempt",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const tryout = await syncTryoutLifecycleIfNeeded(id);
    if (!tryout) return res.status(404).json({ message: "Tryout tidak ditemukan." });

    const attempt = await prisma.tryoutAttempt.findUnique({
      where: { userId_tryoutId: { userId: auth.uid, tryoutId: id } },
      include: {
        answers: {
          select: { questionId: true, selectedOptionId: true, isDoubtful: true, updatedAt: true },
        },
      },
    });

    if (!attempt || attempt.userId !== auth.uid) {
      return res.status(404).json({ message: "Sesi ujian tidak ditemukan. Silakan mulai tryout terlebih dahulu." });
    }

    const now = new Date();
    if (attempt.status === "IN_PROGRESS" && (now >= attempt.expiresAt || (tryout.closeAt && now >= tryout.closeAt))) {
      await finalizeExpiredAttempt(attempt.id, attempt.expiresAt);
      return res.status(409).json({
        status: "EXPIRED",
        remainingSeconds: 0,
        message: "Waktu ujian telah habis dan jawaban telah dikumpulkan otomatis.",
      });
    }

    if (attempt.status !== "IN_PROGRESS") {
      return res.status(409).json({
        status: attempt.status,
        remainingSeconds: 0,
        message: "Ujian sudah selesai dan dikumpulkan.",
      });
    }

    const questionIds = Array.isArray(attempt.questionOrderJson)
      ? (attempt.questionOrderJson as string[])
      : [];
    const optionOrderMap = (attempt.optionOrderJson ?? {}) as Record<string, string[]>;

    // Penting: Hanya select field yang aman — JANGAN PERNAH kirim isCorrect, weight, atau explanation!
    const bankRows = await prisma.questionBank.findMany({
      where: { id: { in: questionIds } },
      select: {
        id: true,
        subtest: true,
        topic: true,
        questionText: true,
        options: {
          select: {
            id: true,
            text: true,
          },
        },
      },
    });

    const bankById = new Map(bankRows.map((q) => [q.id, q]));
    const answerByQuestionId = new Map(attempt.answers.map((a) => [a.questionId, a]));

    const questions = questionIds
      .map((qid, idx) => {
        const q = bankById.get(qid);
        if (!q) return null;
        const optOrder = optionOrderMap[qid] ?? q.options.map((o) => o.id);
        const optById = new Map(q.options.map((o) => [o.id, o]));
        const orderedOptions = optOrder
          .map((oid, optIdx) => {
            const o = optById.get(oid);
            if (!o) return null;
            return {
              id: o.id,
              label: String.fromCharCode(65 + optIdx),
              text: o.text,
            };
          })
          .filter(Boolean);

        const saved = answerByQuestionId.get(qid);
        return {
          number: idx + 1,
          questionId: q.id,
          subtest: q.subtest,
          topic: q.topic,
          questionText: q.questionText,
          options: orderedOptions,
          selectedOptionId: saved?.selectedOptionId ?? null,
          isDoubtful: saved?.isDoubtful ?? false,
        };
      })
      .filter(Boolean);

    const remainingSeconds = Math.max(0, Math.floor((attempt.expiresAt.getTime() - now.getTime()) / 1000));

    return res.json({
      tryout: {
        id: tryout.id,
        title: tryout.title,
        durationMinutes: tryout.durationMinutes,
        closeAt: tryout.closeAt,
      },
      attempt: {
        id: attempt.id,
        status: attempt.status,
        startedAt: attempt.startedAt,
        expiresAt: attempt.expiresAt,
        serverNow: now.toISOString(),
        remainingSeconds,
      },
      questions,
    });
  }),
);

const saveAnswerSchema = z.object({
  questionId: z.string().min(1),
  selectedOptionId: z.string().min(1).nullable().optional(),
  isDoubtful: z.boolean().optional(),
});

tryoutsRouter.put(
  "/api/tryouts/:id/attempt/answer",
  authenticateStudentForAnswerSave,
  answerSaveRateLimit,
  asyncHandler(async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const id = String(req.params.id);

    const parsed = saveAnswerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Payload jawaban tidak valid", errors: parsed.error.issues });
    }

    const [attempt, tq, opt] = await Promise.all([
      prisma.tryoutAttempt.findUnique({
        where: { userId_tryoutId: { userId: auth.uid, tryoutId: id } },
        include: { tryout: { select: { closeAt: true } } },
      }),
      prisma.tryoutQuestion.findUnique({
        where: { tryoutId_questionId: { tryoutId: id, questionId: parsed.data.questionId } },
        select: { id: true },
      }),
      parsed.data.selectedOptionId
        ? prisma.questionOption.findUnique({
            where: { id: parsed.data.selectedOptionId },
            select: { id: true, questionId: true },
          })
        : Promise.resolve(null),
    ]);

    if (!attempt || attempt.userId !== auth.uid) {
      return res.status(404).json({ message: "Sesi ujian tidak ditemukan." });
    }

    if (attempt.status !== "IN_PROGRESS") {
      return res.status(409).json({ message: "Jawaban sudah terkunci karena ujian telah dikumpulkan." });
    }

    const now = new Date();
    if (now >= attempt.expiresAt || (attempt.tryout.closeAt && now >= attempt.tryout.closeAt)) {
      await finalizeExpiredAttempt(attempt.id, attempt.expiresAt);
      return res.status(409).json({ message: "Waktu ujian telah habis. Jawaban Anda dikumpulkan otomatis." });
    }

    if (!tq) {
      return res.status(400).json({ message: "Soal tidak terdaftar pada tryout ini." });
    }

    if (parsed.data.selectedOptionId && (!opt || opt.questionId !== parsed.data.questionId)) {
      return res.status(400).json({ message: "Opsi jawaban tidak valid untuk soal ini." });
    }

    const updateData: { selectedOptionId?: string | null; isDoubtful?: boolean; answeredAt: Date } = {
      answeredAt: now,
    };
    if (parsed.data.selectedOptionId !== undefined) {
      updateData.selectedOptionId = parsed.data.selectedOptionId;
    }
    if (parsed.data.isDoubtful !== undefined) {
      updateData.isDoubtful = parsed.data.isDoubtful;
    }

    const saved = await prisma.tryoutAnswer.upsert({
      where: {
        attemptId_questionId: {
          attemptId: attempt.id,
          questionId: parsed.data.questionId,
        },
      },
      create: {
        attemptId: attempt.id,
        questionId: parsed.data.questionId,
        selectedOptionId: parsed.data.selectedOptionId ?? null,
        isDoubtful: parsed.data.isDoubtful ?? false,
        answeredAt: now,
      },
      update: updateData,
    });

    return res.json({
      ok: true,
      answer: {
        questionId: saved.questionId,
        selectedOptionId: saved.selectedOptionId,
        isDoubtful: saved.isDoubtful,
        updatedAt: saved.updatedAt,
      },
      remainingSeconds: Math.max(0, Math.floor((attempt.expiresAt.getTime() - now.getTime()) / 1000)),
    });
  }),
);

tryoutsRouter.post(
  "/api/tryouts/:id/attempt/submit",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const attempt = await prisma.tryoutAttempt.findUnique({
      where: { userId_tryoutId: { userId: auth.uid, tryoutId: id } },
      include: { result: true },
    });

    if (!attempt || attempt.userId !== auth.uid) {
      return res.status(404).json({ message: "Sesi ujian tidak ditemukan." });
    }

    if (attempt.status !== "IN_PROGRESS") {
      const existingResult = attempt.result ?? (await calculateAndSaveAttemptResult(attempt.id, { prismaClient: prisma }));
      return res.json({ ok: true, alreadySubmitted: true, result: existingResult });
    }

    const now = new Date();
    const isExpired = now >= attempt.expiresAt;
    await prisma.tryoutAttempt.update({
      where: { id: attempt.id },
      data: {
        status: isExpired ? "EXPIRED" : "SUBMITTED",
        submittedAt: isExpired ? attempt.expiresAt : now,
      },
    });

    const result = await calculateAndSaveAttemptResult(attempt.id, { prismaClient: prisma });
    return res.json({ ok: true, alreadySubmitted: false, result });
  }),
);

tryoutsRouter.get(
  "/api/tryouts/:id/result",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const id = String(req.params.id);
    const tryout = await syncTryoutLifecycleIfNeeded(id);
    if (!tryout) return res.status(404).json({ message: "Tryout tidak ditemukan." });

    const attempt = await prisma.tryoutAttempt.findUnique({
      where: { userId_tryoutId: { userId: auth.uid, tryoutId: id } },
      include: {
        answers: true,
        result: true,
        ranking: true,
      },
    });

    if (!attempt || attempt.userId !== auth.uid) {
      return res.status(404).json({ message: "Anda belum mengerjakan tryout ini." });
    }

    const now = new Date();
    if (attempt.status === "IN_PROGRESS") {
      if (now >= attempt.expiresAt || (tryout.closeAt && now >= tryout.closeAt)) {
        await finalizeExpiredAttempt(attempt.id, attempt.expiresAt);
      } else {
        return res.status(400).json({ message: "Ujian belum dikumpulkan. Silakan selesaikan dan kumpulkan terlebih dahulu." });
      }
    }

    const [freshResult, isPremium] = await Promise.all([
      prisma.tryoutResult.findUnique({ where: { attemptId: attempt.id } }),
      isUserPremium(auth.uid, prisma),
    ]);

    const result = freshResult ?? (await calculateAndSaveAttemptResult(attempt.id, { prismaClient: prisma }));

    let ranking = null;
    let leaderboard: Array<{
      rank: number;
      percentile: number;
      name: string;
      scoreTotal: number;
      scoreTwk: number;
      scoreTiu: number;
      scoreTkp: number;
      isCurrentUser: boolean;
    }> = [];

    if (isPremium) {
      let ownRank = await prisma.tryoutRanking.findUnique({ where: { attemptId: attempt.id } });
      if (!ownRank) {
        await computeAndSaveTryoutRankings(id, prisma);
        ownRank = await prisma.tryoutRanking.findUnique({ where: { attemptId: attempt.id } });
      }
      ranking = ownRank;

      const topRows = await prisma.tryoutRanking.findMany({
        where: { tryoutId: id },
        orderBy: { rank: "asc" },
        take: 20,
        include: { user: { select: { name: true } } },
      });

      leaderboard = topRows.map((r) => ({
        rank: r.rank,
        percentile: r.percentile,
        name: r.user.name || "Peserta",
        scoreTotal: r.scoreTotal,
        scoreTwk: r.scoreTwk,
        scoreTiu: r.scoreTiu,
        scoreTkp: r.scoreTkp,
        isCurrentUser: r.userId === auth.uid,
      }));
    }

    // Pembahasan dan kunci jawaban HANYA terbuka setelah tryout berstatus CLOSED
    const pembahasanUnlocked = tryout.status === "CLOSED";
    let review: Array<unknown> = [];

    if (pembahasanUnlocked) {
      const questionIds = Array.isArray(attempt.questionOrderJson)
        ? (attempt.questionOrderJson as string[])
        : [];
      const optionOrderMap = (attempt.optionOrderJson ?? {}) as Record<string, string[]>;
      const answerByQ = new Map(attempt.answers.map((a) => [a.questionId, a]));

      const questions = await prisma.questionBank.findMany({
        where: { id: { in: questionIds } },
        include: { options: true },
      });
      const qById = new Map(questions.map((q) => [q.id, q]));

      review = questionIds
        .map((qid, idx) => {
          const q = qById.get(qid);
          if (!q) return null;
          const optOrder = optionOrderMap[qid] ?? q.options.map((o) => o.id);
          const optById = new Map(q.options.map((o) => [o.id, o]));
          const saved = answerByQ.get(qid);
          return {
            number: idx + 1,
            questionId: q.id,
            subtest: q.subtest,
            topic: q.topic,
            questionText: q.questionText,
            explanation: q.explanation,
            selectedOptionId: saved?.selectedOptionId ?? null,
            options: optOrder
              .map((oid, oIdx) => {
                const opt = optById.get(oid);
                if (!opt) return null;
                return {
                  id: opt.id,
                  label: String.fromCharCode(65 + oIdx),
                  text: opt.text,
                  isCorrect: opt.isCorrect,
                  weight: opt.weight,
                };
              })
              .filter(Boolean),
          };
        })
        .filter(Boolean);
    }

    return res.json({
      tryout: {
        id: tryout.id,
        title: tryout.title,
        status: tryout.status,
        access: tryout.access,
        closeAt: tryout.closeAt,
      },
      attempt: {
        id: attempt.id,
        status: attempt.status,
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt,
      },
      result,
      isPremiumUser: isPremium,
      ranking,
      leaderboard,
      rankingLockedReason: isPremium
        ? null
        : "Fitur ranking dan persentil hanya tersedia untuk peserta Paket Premium.",
      pembahasanUnlocked,
      review,
    });
  }),
);
