import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import {
  scoreTryoutAttempt,
  rankTryoutResults,
  DEFAULT_SUBTEST_RULES,
  updateQuestionAnswerKeyAndLog,
  calculateAndSaveAttemptResult,
  type ScoringQuestion,
  type ScoringAnswer,
} from "./tryout-scoring.js";

function buildStandardSkdQuestions(): ScoringQuestion[] {
  const questions: ScoringQuestion[] = [];
  for (let i = 0; i < 30; i++) {
    questions.push({
      questionId: `twk-${i}`,
      subtest: "TWK",
      options: [
        { id: `twk-${i}-a`, isCorrect: true, weight: 5 },
        { id: `twk-${i}-b`, isCorrect: false, weight: 0 },
        { id: `twk-${i}-c`, isCorrect: false, weight: 0 },
        { id: `twk-${i}-d`, isCorrect: false, weight: 0 },
        { id: `twk-${i}-e`, isCorrect: false, weight: 0 },
      ],
    });
  }
  for (let i = 0; i < 35; i++) {
    questions.push({
      questionId: `tiu-${i}`,
      subtest: "TIU",
      options: [
        { id: `tiu-${i}-a`, isCorrect: false, weight: 0 },
        { id: `tiu-${i}-b`, isCorrect: true, weight: 5 },
        { id: `tiu-${i}-c`, isCorrect: false, weight: 0 },
        { id: `tiu-${i}-d`, isCorrect: false, weight: 0 },
        { id: `tiu-${i}-e`, isCorrect: false, weight: 0 },
      ],
    });
  }
  for (let i = 0; i < 45; i++) {
    questions.push({
      questionId: `tkp-${i}`,
      subtest: "TKP",
      options: [
        { id: `tkp-${i}-1`, isCorrect: false, weight: 1 },
        { id: `tkp-${i}-2`, isCorrect: false, weight: 2 },
        { id: `tkp-${i}-3`, isCorrect: false, weight: 3 },
        { id: `tkp-${i}-4`, isCorrect: false, weight: 4 },
        { id: `tkp-${i}-5`, isCorrect: true, weight: 5 },
      ],
    });
  }
  return questions;
}

describe("Mesin Penilaian & Ranking SKD CPNS", () => {
  it("semua benar menghasilkan skor maksimum 550 (TWK 150, TIU 175, TKP 225) dan lulus", () => {
    const questions = buildStandardSkdQuestions();
    const answers: ScoringAnswer[] = questions.map((q) => {
      if (q.subtest === "TWK") return { questionId: q.questionId, selectedOptionId: `${q.questionId}-a` };
      if (q.subtest === "TIU") return { questionId: q.questionId, selectedOptionId: `${q.questionId}-b` };
      return { questionId: q.questionId, selectedOptionId: `${q.questionId}-5` };
    });

    const result = scoreTryoutAttempt(questions, answers, DEFAULT_SUBTEST_RULES);
    assert.equal(result.scoreTwk, 150);
    assert.equal(result.scoreTiu, 175);
    assert.equal(result.scoreTkp, 225);
    assert.equal(result.scoreTotal, 550);
    assert.equal(result.correctTwk, 30);
    assert.equal(result.correctTiu, 35);
    assert.equal(result.passed, true);
  });

  it("semua kosong menghasilkan skor 0 di semua subtes dan tidak lulus", () => {
    const questions = buildStandardSkdQuestions();
    const result = scoreTryoutAttempt(questions, [], DEFAULT_SUBTEST_RULES);
    assert.equal(result.scoreTwk, 0);
    assert.equal(result.scoreTiu, 0);
    assert.equal(result.scoreTkp, 0);
    assert.equal(result.scoreTotal, 0);
    assert.equal(result.passed, false);
  });

  it("TKP campuran dan syarat lulus: total tinggi tidak lulus bila satu subtes di bawah passing grade", () => {
    const questions = buildStandardSkdQuestions();
    const answers: ScoringAnswer[] = [];

    // TWK benar 12 => 60 (passing grade 65 -> TIDAK LULUS)
    for (let i = 0; i < 30; i++) {
      answers.push({
        questionId: `twk-${i}`,
        selectedOptionId: i < 12 ? `twk-${i}-a` : `twk-${i}-b`,
      });
    }
    // TIU benar 35 => 175 (lulus)
    for (let i = 0; i < 35; i++) {
      answers.push({ questionId: `tiu-${i}`, selectedOptionId: `tiu-${i}-b` });
    }
    // TKP campuran bobot 1..5 => 9 * (1+2+3+4+5) = 135; naikkan agar >= 166
    // 35 soal bobot 5 (175) + 5 soal bobot 3 (15) + 5 soal bobot 1 (5) = 195
    for (let i = 0; i < 45; i++) {
      const w = i < 35 ? 5 : i < 40 ? 3 : 1;
      answers.push({ questionId: `tkp-${i}`, selectedOptionId: `tkp-${i}-${w}` });
    }

    const resFailTwk = scoreTryoutAttempt(questions, answers, DEFAULT_SUBTEST_RULES);
    assert.equal(resFailTwk.scoreTwk, 60);
    assert.equal(resFailTwk.scoreTiu, 175);
    assert.equal(resFailTwk.scoreTkp, 195);
    assert.equal(resFailTwk.scoreTotal, 430);
    assert.equal(resFailTwk.passed, false);

    // Tambah 1 TWK benar lagi -> 65 (tepat passing grade) -> LULUS
    answers[12] = { questionId: "twk-12", selectedOptionId: "twk-12-a" };
    const resPassAll = scoreTryoutAttempt(questions, answers, DEFAULT_SUBTEST_RULES);
    assert.equal(resPassAll.scoreTwk, 65);
    assert.equal(resPassAll.passed, true);
  });

  it("ranking skor seri memprioritaskan total, lalu TKP, lalu TIU, lalu waktu kumpul paling awal, serta menghitung persentil", () => {
    const tEarly = new Date("2026-12-18T10:00:00Z");
    const tLate = new Date("2026-12-18T10:05:00Z");

    const ranked = rankTryoutResults([
      // Total 400, TKP 180, TIU 120, kumpul lambat
      { attemptId: "att-4", userId: "u4", scoreTotal: 400, scoreTkp: 180, scoreTiu: 120, scoreTwk: 100, submittedAt: tLate },
      // Total 400, TKP 185, TIU 110 -> harus di atas att-3 karena TKP lebih tinggi
      { attemptId: "att-2", userId: "u2", scoreTotal: 400, scoreTkp: 185, scoreTiu: 110, scoreTwk: 105, submittedAt: tLate },
      // Total 400, TKP 185, TIU 120 -> harus rank 1 (TKP 185 sama, TIU lebih tinggi)
      { attemptId: "att-1", userId: "u1", scoreTotal: 400, scoreTkp: 185, scoreTiu: 120, scoreTwk: 95, submittedAt: tLate },
      // Total 400, TKP 180, TIU 120, kumpul lebih awal -> harus di atas att-4
      { attemptId: "att-3", userId: "u3", scoreTotal: 400, scoreTkp: 180, scoreTiu: 120, scoreTwk: 100, submittedAt: tEarly },
    ]);

    assert.deepEqual(
      ranked.map((r) => r.attemptId),
      ["att-1", "att-2", "att-3", "att-4"],
    );
    assert.deepEqual(
      ranked.map((r) => r.rank),
      [1, 2, 3, 4],
    );
    assert.equal(ranked[0].percentile, 100);
    assert.equal(ranked[1].percentile, 75);
    assert.equal(ranked[2].percentile, 50);
    assert.equal(ranked[3].percentile, 25);
  });

  it("hitung-ulang saat kunci jawaban diubah memperbarui skor dan mencatat riwayat perubahan", async () => {
    const prisma = new PrismaClient();
    try {
      const admin = await prisma.user.findFirst({ where: { role: "ADMIN" } });
      const student = await prisma.user.findFirst({ where: { role: "STUDENT" } });
      assert.ok(admin && student, "Admin dan Student harus ada di DB untuk tes hitung-ulang");

      // Buat 1 soal TWK + 1 tryout sementara di DB, lalu bersihkan di akhir
      const question = await prisma.questionBank.create({
        data: {
          subtest: "TWK",
          topic: "Tes Hitung Ulang",
          questionText: "Soal uji hitung ulang kunci jawaban",
          createdById: admin.id,
          options: {
            create: [
              { label: "A", text: "Opsi A", isCorrect: true, weight: 5, orderNumber: 1 },
              { label: "B", text: "Opsi B", isCorrect: false, weight: 0, orderNumber: 2 },
            ],
          },
        },
        include: { options: { orderBy: { orderNumber: "asc" } } },
      });

      const tryout = await prisma.tryout.create({
        data: {
          title: "__TEST_RECALC_TRYOUT__",
          status: "ONGOING",
          access: "FREE",
          createdById: admin.id,
          questions: {
            create: [{ questionId: question.id, subtest: "TWK", orderNumber: 1 }],
          },
        },
      });

      const attempt = await prisma.tryoutAttempt.create({
        data: {
          userId: student.id,
          tryoutId: tryout.id,
          status: "SUBMITTED",
          expiresAt: new Date(Date.now() + 60_000),
          submittedAt: new Date(),
          questionOrderJson: [question.id],
          optionOrderJson: { [question.id]: question.options.map((o) => o.id) },
          answers: {
            create: [
              {
                questionId: question.id,
                selectedOptionId: question.options[1].id, // Memilih B (awal salah)
              },
            ],
          },
        },
      });

      const initialResult = await calculateAndSaveAttemptResult(attempt.id, { prismaClient: prisma });
      assert.equal(initialResult.scoreTwk, 0);

      // Admin mengubah kunci jawaban dari A ke B dan memicu hitung-ulang
      const { changeLog, recalculatedTryoutIds } = await updateQuestionAnswerKeyAndLog({
        questionId: question.id,
        changedById: admin.id,
        tryoutId: tryout.id,
        reason: "Revisi kunci jawaban uji",
        recalculateAffectedTryouts: true,
        options: [
          { optionId: question.options[0].id, isCorrect: false },
          { optionId: question.options[1].id, isCorrect: true },
        ],
        prismaClient: prisma,
      });

      assert.equal(changeLog.changedById, admin.id);
      assert.equal(changeLog.questionId, question.id);
      assert.ok(changeLog.changedAt instanceof Date);
      assert.deepEqual(recalculatedTryoutIds, [tryout.id]);

      const updatedResult = await prisma.tryoutResult.findUnique({ where: { attemptId: attempt.id } });
      assert.equal(updatedResult?.scoreTwk, 5);
      assert.ok(updatedResult?.recalculatedAt);

      // Cleanup data uji
      await prisma.tryout.delete({ where: { id: tryout.id } });
      await prisma.questionBank.delete({ where: { id: question.id } });
    } finally {
      await prisma.$disconnect();
    }
  });
});
