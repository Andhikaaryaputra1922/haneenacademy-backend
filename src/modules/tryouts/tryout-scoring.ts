import type { PrismaClient, TryoutSubtest } from "@prisma/client";
import { prisma as defaultPrisma } from "../../prisma.js";

export interface ScoringOption {
  id: string;
  isCorrect: boolean;
  weight: number;
}

export interface ScoringQuestion {
  questionId: string;
  subtest: TryoutSubtest;
  options: ScoringOption[];
}

export interface ScoringAnswer {
  questionId: string;
  selectedOptionId: string | null | undefined;
}

export interface SubtestRuleConfig {
  correctScore: number;
  passingGrade: number;
}

export type SubtestRulesMap = Record<TryoutSubtest, SubtestRuleConfig>;

export const DEFAULT_SUBTEST_RULES: SubtestRulesMap = {
  TWK: { correctScore: 5, passingGrade: 65 },
  TIU: { correctScore: 5, passingGrade: 80 },
  TKP: { correctScore: 5, passingGrade: 166 },
};

export interface ScoreBreakdown {
  scoreTwk: number;
  scoreTiu: number;
  scoreTkp: number;
  scoreTotal: number;
  passingTwk: number;
  passingTiu: number;
  passingTkp: number;
  passed: boolean;
  correctTwk: number;
  correctTiu: number;
}

/**
 * Menghitung skor SKD CPNS untuk satu attempt secara deterministik.
 * - TWK & TIU: benar = correctScore (default 5), salah atau kosong = 0.
 * - TKP: skor = bobot opsi (1..5), kosong = 0.
 * - Lulus hanya jika seluruh subtes mencapai passing grade masing-masing.
 */
export function scoreTryoutAttempt(
  questions: ScoringQuestion[],
  answers: ScoringAnswer[],
  rules: SubtestRulesMap = DEFAULT_SUBTEST_RULES,
): ScoreBreakdown {
  const answerMap = new Map<string, string | null | undefined>();
  for (const ans of answers) {
    answerMap.set(ans.questionId, ans.selectedOptionId);
  }

  let scoreTwk = 0;
  let scoreTiu = 0;
  let scoreTkp = 0;
  let correctTwk = 0;
  let correctTiu = 0;

  for (const q of questions) {
    const selectedId = answerMap.get(q.questionId);
    if (!selectedId) continue;

    const chosen = q.options.find((o) => o.id === selectedId);
    if (!chosen) continue;

    if (q.subtest === "TWK") {
      if (chosen.isCorrect) {
        scoreTwk += rules.TWK.correctScore;
        correctTwk += 1;
      }
    } else if (q.subtest === "TIU") {
      if (chosen.isCorrect) {
        scoreTiu += rules.TIU.correctScore;
        correctTiu += 1;
      }
    } else if (q.subtest === "TKP") {
      const weight = Math.max(0, Math.min(5, Math.trunc(chosen.weight)));
      scoreTkp += weight;
    }
  }

  const scoreTotal = scoreTwk + scoreTiu + scoreTkp;
  const passingTwk = rules.TWK.passingGrade;
  const passingTiu = rules.TIU.passingGrade;
  const passingTkp = rules.TKP.passingGrade;
  const passed =
    scoreTwk >= passingTwk &&
    scoreTiu >= passingTiu &&
    scoreTkp >= passingTkp;

  return {
    scoreTwk,
    scoreTiu,
    scoreTkp,
    scoreTotal,
    passingTwk,
    passingTiu,
    passingTkp,
    passed,
    correctTwk,
    correctTiu,
  };
}

export interface RankingInput {
  attemptId: string;
  userId: string;
  scoreTotal: number;
  scoreTkp: number;
  scoreTiu: number;
  scoreTwk: number;
  submittedAt: Date;
}

export interface RankedEntry extends RankingInput {
  rank: number;
  percentile: number;
}

/**
 * Mengurutkan peringkat peserta SKD CPNS:
 * 1) skor total tertinggi, 2) TKP tertinggi, 3) TIU tertinggi, 4) waktu kumpul paling awal.
 */
export function rankTryoutResults(entries: RankingInput[]): RankedEntry[] {
  const sorted = [...entries].sort((a, b) => {
    if (b.scoreTotal !== a.scoreTotal) return b.scoreTotal - a.scoreTotal;
    if (b.scoreTkp !== a.scoreTkp) return b.scoreTkp - a.scoreTkp;
    if (b.scoreTiu !== a.scoreTiu) return b.scoreTiu - a.scoreTiu;
    const timeDiff = a.submittedAt.getTime() - b.submittedAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.attemptId.localeCompare(b.attemptId);
  });

  const total = sorted.length;
  return sorted.map((entry, idx) => {
    const rank = idx + 1;
    const percentile =
      total <= 1
        ? 100
        : Math.round(((total - rank + 1) / total) * 10000) / 100;
    return {
      ...entry,
      rank,
      percentile,
    };
  });
}

export async function getSubtestRulesMap(
  prisma: PrismaClient = defaultPrisma,
): Promise<SubtestRulesMap> {
  const rows = await prisma.subtestRule.findMany();
  const map: SubtestRulesMap = {
    TWK: { ...DEFAULT_SUBTEST_RULES.TWK },
    TIU: { ...DEFAULT_SUBTEST_RULES.TIU },
    TKP: { ...DEFAULT_SUBTEST_RULES.TKP },
  };
  for (const r of rows) {
    map[r.subtest] = {
      correctScore: r.correctScore,
      passingGrade: r.passingGrade,
    };
  }
  return map;
}

export async function calculateAndSaveAttemptResult(
  attemptId: string,
  options?: { isRecalculation?: boolean; prismaClient?: PrismaClient; rules?: SubtestRulesMap },
) {
  const prisma = options?.prismaClient ?? defaultPrisma;
  const rules = options?.rules ?? (await getSubtestRulesMap(prisma));

  const attempt = await prisma.tryoutAttempt.findUnique({
    where: { id: attemptId },
    include: {
      answers: {
        select: { questionId: true, selectedOptionId: true },
      },
      tryout: {
        include: {
          questions: {
            include: {
              question: {
                include: {
                  options: {
                    select: { id: true, isCorrect: true, weight: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!attempt) {
    throw new Error("Attempt tidak ditemukan");
  }

  const questions: ScoringQuestion[] = attempt.tryout.questions.map((tq) => ({
    questionId: tq.questionId,
    subtest: tq.subtest,
    options: tq.question.options,
  }));

  const breakdown = scoreTryoutAttempt(questions, attempt.answers, rules);
  const now = new Date();

  const result = await prisma.tryoutResult.upsert({
    where: { attemptId: attempt.id },
    create: {
      attemptId: attempt.id,
      userId: attempt.userId,
      tryoutId: attempt.tryoutId,
      ...breakdown,
      calculatedAt: now,
      recalculatedAt: options?.isRecalculation ? now : null,
    },
    update: {
      ...breakdown,
      recalculatedAt: options?.isRecalculation ? now : undefined,
    },
  });

  return result;
}

export async function computeAndSaveTryoutRankings(
  tryoutId: string,
  prisma: PrismaClient = defaultPrisma,
) {
  const attempts = await prisma.tryoutAttempt.findMany({
    where: {
      tryoutId,
      status: { in: ["SUBMITTED", "EXPIRED"] },
    },
    include: { result: true },
  });

  const rankingInputs: RankingInput[] = [];
  for (const att of attempts) {
    const res = att.result ?? (await calculateAndSaveAttemptResult(att.id, { prismaClient: prisma }));
    rankingInputs.push({
      attemptId: att.id,
      userId: att.userId,
      scoreTotal: res.scoreTotal,
      scoreTkp: res.scoreTkp,
      scoreTiu: res.scoreTiu,
      scoreTwk: res.scoreTwk,
      submittedAt: att.submittedAt ?? att.expiresAt,
    });
  }

  const ranked = rankTryoutResults(rankingInputs);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.tryoutRanking.deleteMany({ where: { tryoutId } });
    if (ranked.length > 0) {
      await tx.tryoutRanking.createMany({
        data: ranked.map((r) => ({
          tryoutId,
          attemptId: r.attemptId,
          userId: r.userId,
          rank: r.rank,
          percentile: r.percentile,
          scoreTotal: r.scoreTotal,
          scoreTkp: r.scoreTkp,
          scoreTiu: r.scoreTiu,
          scoreTwk: r.scoreTwk,
          submittedAt: r.submittedAt,
        })),
      });
    }
    await tx.tryout.update({
      where: { id: tryoutId },
      data: { rankingsCalculatedAt: now },
    });
  });

  return ranked;
}

export async function recalculateTryoutScores(
  tryoutId: string,
  actorUserId: string,
  prisma: PrismaClient = defaultPrisma,
) {
  const rules = await getSubtestRulesMap(prisma);
  const attempts = await prisma.tryoutAttempt.findMany({
    where: {
      tryoutId,
      status: { in: ["SUBMITTED", "EXPIRED"] },
    },
    select: { id: true },
  });

  for (const att of attempts) {
    await calculateAndSaveAttemptResult(att.id, {
      isRecalculation: true,
      prismaClient: prisma,
      rules,
    });
  }

  const rankings = await computeAndSaveTryoutRankings(tryoutId, prisma);

  await prisma.auditLog.create({
    data: {
      actorUserId,
      action: "TRYOUT_RECALCULATE_SCORES",
      targetType: "TRYOUT",
      targetId: tryoutId,
      metadata: {
        recalculatedAttempts: attempts.length,
        recalculatedAt: new Date().toISOString(),
      },
    },
  });

  return {
    recalculatedAttempts: attempts.length,
    rankingsCount: rankings.length,
  };
}

export interface KeyUpdateOptionInput {
  optionId: string;
  isCorrect?: boolean;
  weight?: number;
}

/**
 * Memperbarui kunci jawaban atau bobot opsi soal dan mencatat riwayat perubahan
 * (siapa, kapan, soal mana, sebelum & sesudah), lalu opsional menghitung ulang tryout terkait.
 */
export async function updateQuestionAnswerKeyAndLog(params: {
  questionId: string;
  changedById: string;
  options: KeyUpdateOptionInput[];
  tryoutId?: string;
  reason?: string;
  recalculateAffectedTryouts?: boolean;
  prismaClient?: PrismaClient;
}) {
  const prisma = params.prismaClient ?? defaultPrisma;

  const question = await prisma.questionBank.findUnique({
    where: { id: params.questionId },
    include: {
      options: { orderBy: { orderNumber: "asc" } },
      tryoutQuestions: { select: { tryoutId: true } },
    },
  });

  if (!question) {
    throw new Error("Soal tidak ditemukan di bank soal");
  }

  const optionById = new Map(question.options.map((o) => [o.id, o]));
  for (const item of params.options) {
    if (!optionById.has(item.optionId)) {
      throw new Error(`Opsi ${item.optionId} tidak dimiliki oleh soal ini`);
    }
  }

  // Validasi aturan SKD: TWK/TIU hanya boleh punya tepat 1 opsi benar, TKP bobot 1..5
  const mergedOptions = question.options.map((existing) => {
    const patch = params.options.find((p) => p.optionId === existing.id);
    if (!patch) {
      return {
        id: existing.id,
        label: existing.label,
        isCorrect: existing.isCorrect,
        weight: existing.weight,
      };
    }
    const nextIsCorrect = patch.isCorrect ?? existing.isCorrect;
    const nextWeight =
      question.subtest === "TKP"
        ? (patch.weight ?? existing.weight)
        : nextIsCorrect
          ? 5
          : 0;
    return {
      id: existing.id,
      label: existing.label,
      isCorrect: question.subtest === "TKP" ? nextWeight === 5 : nextIsCorrect,
      weight: nextWeight,
    };
  });

  if (question.subtest === "TWK" || question.subtest === "TIU") {
    const correctCount = mergedOptions.filter((o) => o.isCorrect).length;
    if (correctCount !== 1) {
      throw new Error(`Soal ${question.subtest} harus memiliki tepat 1 opsi benar`);
    }
  } else {
    for (const o of mergedOptions) {
      if (o.weight < 1 || o.weight > 5) {
        throw new Error("Bobot opsi TKP harus bernilai 1 sampai 5");
      }
    }
  }

  const previousKeyJson = question.options.map((o) => ({
    optionId: o.id,
    label: o.label,
    isCorrect: o.isCorrect,
    weight: o.weight,
  }));

  const newKeyJson = mergedOptions.map((o) => ({
    optionId: o.id,
    label: o.label,
    isCorrect: o.isCorrect,
    weight: o.weight,
  }));

  const changeLog = await prisma.$transaction(async (tx) => {
    for (const opt of mergedOptions) {
      await tx.questionOption.update({
        where: { id: opt.id },
        data: { isCorrect: opt.isCorrect, weight: opt.weight },
      });
    }

    return tx.answerKeyChangeLog.create({
      data: {
        tryoutId: params.tryoutId ?? null,
        questionId: question.id,
        changedById: params.changedById,
        previousKeyJson,
        newKeyJson,
        reason: params.reason ?? null,
      },
    });
  });

  const recalculatedTryoutIds: string[] = [];
  if (params.recalculateAffectedTryouts) {
    const targetTryoutIds = params.tryoutId
      ? [params.tryoutId]
      : Array.from(new Set(question.tryoutQuestions.map((tq) => tq.tryoutId)));

    for (const tid of targetTryoutIds) {
      await recalculateTryoutScores(tid, params.changedById, prisma);
      recalculatedTryoutIds.push(tid);
    }
  }

  return { changeLog, recalculatedTryoutIds };
}
