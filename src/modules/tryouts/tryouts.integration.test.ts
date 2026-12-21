import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { app } from "../../app.js";
import { COOKIE_NAME, signJwt } from "../../jwt.js";
import { runTryoutScheduledJobs } from "./tryout-jobs.js";

const prisma = new PrismaClient();
let server: http.Server;
let baseUrl = "";

const createdUserIds: string[] = [];
const createdTryoutIds: string[] = [];
const createdQuestionIds: string[] = [];
const createdPackageIds: string[] = [];
const createdBatchIds: string[] = [];

async function apiReq(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, body: json, rawText: text };
}

async function makeUserCookie(uid: string, role: string) {
  const token = await signJwt({ uid, role });
  return `${COOKIE_NAME}=${token}`;
}

describe("Integrasi & Keamanan API Tryout SKD CPNS", () => {
  let adminId = "";
  let adminCookie = "";
  let teacher1Id = "";
  let teacher1Cookie = "";
  let teacher2Id = "";
  let teacher2Cookie = "";
  let freeStudentId = "";
  let freeStudentCookie = "";
  let premiumStudentId = "";
  let premiumStudentCookie = "";
  let sampleTryoutId = "";

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", 1024, () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const ts = Date.now();
    const admin = await prisma.user.create({
      data: { email: `test-admin-${ts}@haneen.test`, name: "Test Admin", role: "ADMIN", isActive: true },
    });
    const t1 = await prisma.user.create({
      data: { email: `test-t1-${ts}@haneen.test`, name: "Test Teacher 1", role: "TEACHER", isActive: true },
    });
    const t2 = await prisma.user.create({
      data: { email: `test-t2-${ts}@haneen.test`, name: "Test Teacher 2", role: "TEACHER", isActive: true },
    });
    const sFree = await prisma.user.create({
      data: { email: `test-free-${ts}@haneen.test`, name: "Test Free Student", role: "STUDENT", isActive: true },
    });
    const sPrem = await prisma.user.create({
      data: { email: `test-prem-${ts}@haneen.test`, name: "Test Premium Student", role: "STUDENT", isActive: true },
    });
    createdUserIds.push(admin.id, t1.id, t2.id, sFree.id, sPrem.id);

    const batch = await prisma.batch.create({
      data: { name: `Test Batch ${ts}`, isActive: true },
    });
    createdBatchIds.push(batch.id);

    const freePkg = await prisma.package.create({
      data: { name: `Paket Gratis Uji ${ts}`, batchId: batch.id, price: 0, isActive: true },
    });
    const premPkg = await prisma.package.create({
      data: { name: `Paket Premium Uji ${ts}`, batchId: batch.id, price: 150000, isActive: true },
    });
    createdPackageIds.push(freePkg.id, premPkg.id);

    await prisma.packageEnrollment.create({
      data: { studentId: sFree.id, packageId: freePkg.id, status: "ACTIVE" },
    });
    await prisma.packageEnrollment.create({
      data: { studentId: sPrem.id, packageId: premPkg.id, status: "ACTIVE" },
    });

    adminId = admin.id;
    teacher1Id = t1.id;
    teacher2Id = t2.id;
    freeStudentId = sFree.id;
    premiumStudentId = sPrem.id;

    adminCookie = await makeUserCookie(adminId, "ADMIN");
    teacher1Cookie = await makeUserCookie(teacher1Id, "TEACHER");
    teacher2Cookie = await makeUserCookie(teacher2Id, "TEACHER");
    freeStudentCookie = await makeUserCookie(freeStudentId, "STUDENT");
    premiumStudentCookie = await makeUserCookie(premiumStudentId, "STUDENT");

    const seeded = await prisma.tryout.findFirst({ where: { status: "ONGOING" }, select: { id: true } });
    assert.ok(seeded, "Seeded tryout harus tersedia");
    sampleTryoutId = seeded.id;
  });

  after(async () => {
    if (createdTryoutIds.length > 0) {
      await prisma.tryout.deleteMany({ where: { id: { in: createdTryoutIds } } });
    }
    if (createdQuestionIds.length > 0) {
      await prisma.questionBank.deleteMany({ where: { id: { in: createdQuestionIds } } });
    }
    if (createdPackageIds.length > 0) {
      await prisma.packageEnrollment.deleteMany({ where: { packageId: { in: createdPackageIds } } });
      await prisma.package.deleteMany({ where: { id: { in: createdPackageIds } } });
    }
    if (createdBatchIds.length > 0) {
      await prisma.batch.deleteMany({ where: { id: { in: createdBatchIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.auditLog.deleteMany({ where: { actorUserId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("akses tanpa hak untuk tiap role selalu ditolak 401/403 di server", async () => {
    // Unauthenticated
    const unauth = await apiReq("/api/tryouts");
    assert.equal(unauth.status, 401);

    // Student tidak boleh akses endpoint Teacher & Admin
    const sTeacher = await apiReq("/api/teacher/tryouts", { cookie: freeStudentCookie });
    assert.equal(sTeacher.status, 403);
    const sBank = await apiReq("/api/question-bank", { cookie: freeStudentCookie });
    assert.equal(sBank.status, 403);
    const sAdmin = await apiReq("/api/admin/tryouts", { cookie: freeStudentCookie });
    assert.equal(sAdmin.status, 403);
    const sRules = await apiReq("/api/admin/subtest-rules", {
      method: "PUT",
      cookie: freeStudentCookie,
      body: { rules: [{ subtest: "TWK", questionCount: 30, correctScore: 5, passingGrade: 65 }] },
    });
    assert.equal(sRules.status, 403);

    // Teacher tidak boleh akses endpoint Admin atau menyetujui paket
    const tAdminList = await apiReq("/api/admin/tryouts", { cookie: teacher1Cookie });
    assert.equal(tAdminList.status, 403);
    const tReview = await apiReq(`/api/admin/tryouts/${sampleTryoutId}/review`, {
      method: "POST",
      cookie: teacher1Cookie,
      body: { decision: "APPROVE" },
    });
    assert.equal(tReview.status, 403);
    const tRecalc = await apiReq(`/api/admin/tryouts/${sampleTryoutId}/recalculate`, {
      method: "POST",
      cookie: teacher1Cookie,
    });
    assert.equal(tRecalc.status, 403);
    const tCsv = await apiReq(`/api/admin/tryouts/${sampleTryoutId}/export-csv`, { cookie: teacher1Cookie });
    assert.equal(tCsv.status, 403);

    // Teacher/Admin tidak boleh mendaftar sebagai peserta
    const tReg = await apiReq(`/api/tryouts/${sampleTryoutId}/register`, {
      method: "POST",
      cookie: teacher1Cookie,
    });
    assert.equal(tReg.status, 403);

    // Teacher 1 membuat draf, Teacher 2 tidak boleh mengakses/mengubahnya
    const createDraft = await apiReq("/api/teacher/tryouts", {
      method: "POST",
      cookie: teacher1Cookie,
      body: { title: "Draft Rahasia Teacher 1", access: "FREE", durationMinutes: 100 },
    });
    assert.equal(createDraft.status, 201);
    const draftId = createDraft.body.tryout.id;
    createdTryoutIds.push(draftId);

    const t2Get = await apiReq(`/api/teacher/tryouts/${draftId}`, { cookie: teacher2Cookie });
    assert.equal(t2Get.status, 403);
    const t2Patch = await apiReq(`/api/teacher/tryouts/${draftId}`, {
      method: "PATCH",
      cookie: teacher2Cookie,
      body: { title: "Dibajak" },
    });
    assert.equal(t2Patch.status, 403);
    const t2Submit = await apiReq(`/api/teacher/tryouts/${draftId}/submit`, {
      method: "POST",
      cookie: teacher2Cookie,
    });
    assert.equal(t2Submit.status, 403);
  });

  it("paket gratis ditolak saat akses tryout premium & tidak melihat ranking, sedangkan premium bisa akses", async () => {
    const now = new Date();
    const q1 = await prisma.questionBank.findFirst({ where: { subtest: "TWK" }, select: { id: true } });
    assert.ok(q1);

    const premTryout = await prisma.tryout.create({
      data: {
        title: "Tryout Premium Khusus",
        status: "ONGOING",
        access: "PREMIUM",
        openAt: new Date(now.getTime() - 60_000),
        closeAt: new Date(now.getTime() + 60 * 60_000),
        durationMinutes: 100,
        createdById: adminId,
        questions: { create: [{ questionId: q1.id, subtest: "TWK", orderNumber: 1 }] },
      },
    });
    createdTryoutIds.push(premTryout.id);

    // Paket gratis ditolak daftar dan ditolak mulai
    const freeReg = await apiReq(`/api/tryouts/${premTryout.id}/register`, {
      method: "POST",
      cookie: freeStudentCookie,
    });
    assert.equal(freeReg.status, 403);
    assert.equal(freeReg.body.code, "PREMIUM_REQUIRED");
    assert.match(freeReg.body.message, /Premium/i);

    const freeStart = await apiReq(`/api/tryouts/${premTryout.id}/start`, {
      method: "POST",
      cookie: freeStudentCookie,
    });
    assert.equal(freeStart.status, 403);
    assert.equal(freeStart.body.code, "PREMIUM_REQUIRED");

    // Paket premium diterima
    const premReg = await apiReq(`/api/tryouts/${premTryout.id}/register`, {
      method: "POST",
      cookie: premiumStudentCookie,
    });
    assert.equal(premReg.status, 201);
    const premStart = await apiReq(`/api/tryouts/${premTryout.id}/start`, {
      method: "POST",
      cookie: premiumStudentCookie,
    });
    assert.equal(premStart.status, 201);

    const premSubmit = await apiReq(`/api/tryouts/${premTryout.id}/attempt/submit`, {
      method: "POST",
      cookie: premiumStudentCookie,
    });
    assert.equal(premSubmit.status, 200);

    const premResult = await apiReq(`/api/tryouts/${premTryout.id}/result`, {
      cookie: premiumStudentCookie,
    });
    assert.equal(premResult.status, 200);
    assert.equal(premResult.body.isPremiumUser, true);
    assert.ok(premResult.body.ranking, "Peserta premium harus melihat ranking");
  });

  it("alur lengkap: teacher susun & ajukan -> admin setujui -> peserta ujian tanpa bocor kunci -> kumpul -> kunci jawaban -> tutup & pembahasan terbuka", async () => {
    // 1. Teacher buat tryout draf, auto-compose 110 soal, lalu ajukan
    const createRes = await apiReq("/api/teacher/tryouts", {
      method: "POST",
      cookie: teacher1Cookie,
      body: { title: "Tryout Alur Lengkap SKD", description: "Uji alur lengkap", access: "FREE", durationMinutes: 100 },
    });
    assert.equal(createRes.status, 201);
    const tryoutId = createRes.body.tryout.id;
    createdTryoutIds.push(tryoutId);

    const composeRes = await apiReq(`/api/teacher/tryouts/${tryoutId}/auto-compose`, {
      method: "POST",
      cookie: teacher1Cookie,
    });
    assert.equal(composeRes.status, 200);
    assert.equal(composeRes.body.totalQuestions, 110);

    const submitPkgRes = await apiReq(`/api/teacher/tryouts/${tryoutId}/submit`, {
      method: "POST",
      cookie: teacher1Cookie,
    });
    assert.equal(submitPkgRes.status, 200);
    assert.equal(submitPkgRes.body.tryout.status, "SUBMITTED");

    // Teacher tidak boleh edit lagi setelah diajukan (bukan DRAFT)
    const editAfterSubmit = await apiReq(`/api/teacher/tryouts/${tryoutId}`, {
      method: "PATCH",
      cookie: teacher1Cookie,
      body: { title: "Coba Edit Setelah Diajukan" },
    });
    assert.equal(editAfterSubmit.status, 403);

    // Teacher tidak boleh menyetujui paketnya sendiri
    const selfApprove = await apiReq(`/api/admin/tryouts/${tryoutId}/review`, {
      method: "POST",
      cookie: teacher1Cookie,
      body: { decision: "APPROVE" },
    });
    assert.equal(selfApprove.status, 403);

    // 2. Admin menyetujui & menjadwalkan sebagai ONGOING
    const now = new Date();
    const approveRes = await apiReq(`/api/admin/tryouts/${tryoutId}/review`, {
      method: "POST",
      cookie: adminCookie,
      body: {
        decision: "APPROVE",
        openAt: new Date(now.getTime() - 60_000).toISOString(),
        closeAt: new Date(now.getTime() + 60 * 60_000).toISOString(),
        durationMinutes: 100,
      },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.tryout.status, "ONGOING");

    // 3. Peserta gratis daftar, mulai, ambil soal
    const regRes = await apiReq(`/api/tryouts/${tryoutId}/register`, {
      method: "POST",
      cookie: freeStudentCookie,
    });
    assert.equal(regRes.status, 201);

    const startRes = await apiReq(`/api/tryouts/${tryoutId}/start`, {
      method: "POST",
      cookie: freeStudentCookie,
    });
    assert.equal(startRes.status, 201);
    assert.equal(startRes.body.resumed, false);

    // Masuk lagi -> resume dengan attempt yang sama
    const resumeRes = await apiReq(`/api/tryouts/${tryoutId}/start`, {
      method: "POST",
      cookie: freeStudentCookie,
    });
    assert.equal(resumeRes.status, 200);
    assert.equal(resumeRes.body.resumed, true);
    assert.equal(resumeRes.body.attempt.id, startRes.body.attempt.id);

    const attemptRes = await apiReq(`/api/tryouts/${tryoutId}/attempt`, {
      cookie: freeStudentCookie,
    });
    assert.equal(attemptRes.status, 200);
    assert.equal(attemptRes.body.questions.length, 110);

    // Pastikan kunci jawaban & pembahasan TIDAK ADA dalam respons JSON attempt!
    assert.equal(attemptRes.rawText.includes("isCorrect"), false, "isCorrect bocor di API!");
    assert.equal(attemptRes.rawText.includes('"weight"'), false, "weight bocor di API!");
    assert.equal(attemptRes.rawText.includes("explanation"), false, "explanation bocor di API!");

    // Simpan jawaban & tandai ragu
    const qFirst = attemptRes.body.questions[0];
    const saveAns = await apiReq(`/api/tryouts/${tryoutId}/attempt/answer`, {
      method: "PUT",
      cookie: freeStudentCookie,
      body: {
        questionId: qFirst.questionId,
        selectedOptionId: qFirst.options[0].id,
        isDoubtful: true,
      },
    });
    assert.equal(saveAns.status, 200);
    assert.equal(saveAns.body.answer.isDoubtful, true);

    // Kumpulkan jawaban
    const submitAttempt = await apiReq(`/api/tryouts/${tryoutId}/attempt/submit`, {
      method: "POST",
      cookie: freeStudentCookie,
    });
    assert.equal(submitAttempt.status, 200);

    // Jawaban terkunci setelah kumpul
    const lockedSave = await apiReq(`/api/tryouts/${tryoutId}/attempt/answer`, {
      method: "PUT",
      cookie: freeStudentCookie,
      body: { questionId: qFirst.questionId, selectedOptionId: qFirst.options[1].id },
    });
    assert.equal(lockedSave.status, 409);

    // Hasil saat tryout masih berlangsung: pembahasan belum terbuka, ranking terkunci untuk gratis
    const resWhileOpen = await apiReq(`/api/tryouts/${tryoutId}/result`, {
      cookie: freeStudentCookie,
    });
    assert.equal(resWhileOpen.status, 200);
    assert.equal(resWhileOpen.body.pembahasanUnlocked, false);
    assert.equal(resWhileOpen.body.review.length, 0);
    assert.equal(resWhileOpen.body.ranking, null);
    assert.ok(resWhileOpen.body.rankingLockedReason);

    // Admin menutup tryout -> pembahasan terbuka dan CSV bisa diunduh
    const closeRes = await apiReq(`/api/admin/tryouts/${tryoutId}`, {
      method: "PATCH",
      cookie: adminCookie,
      body: { status: "CLOSED" },
    });
    assert.equal(closeRes.status, 200);

    const resAfterClose = await apiReq(`/api/tryouts/${tryoutId}/result`, {
      cookie: freeStudentCookie,
    });
    assert.equal(resAfterClose.status, 200);
    assert.equal(resAfterClose.body.pembahasanUnlocked, true);
    assert.equal(resAfterClose.body.review.length, 110);

    const csvRes = await apiReq(`/api/admin/tryouts/${tryoutId}/export-csv`, {
      cookie: adminCookie,
    });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.rawText, /Peringkat,Persentil,Nama Peserta/);
  });

  it("waktu habis mengumpulkan otomatis via job terjadwal & mengirim pengingat H-1 serta 1 jam", async () => {
    const now = new Date();
    const q1 = await prisma.questionBank.findFirst({ where: { subtest: "TWK" }, select: { id: true } });
    assert.ok(q1);

    // Tryout 1: waktu pengerjaan peserta sudah habis
    const expiredTryout = await prisma.tryout.create({
      data: {
        title: "Tryout Uji Waktu Habis",
        status: "ONGOING",
        access: "FREE",
        openAt: new Date(now.getTime() - 120 * 60_000),
        closeAt: new Date(now.getTime() + 120 * 60_000),
        durationMinutes: 100,
        createdById: adminId,
        questions: { create: [{ questionId: q1.id, subtest: "TWK", orderNumber: 1 }] },
      },
    });
    createdTryoutIds.push(expiredTryout.id);

    await prisma.tryoutRegistration.create({
      data: { userId: freeStudentId, tryoutId: expiredTryout.id },
    });
    await prisma.tryoutAttempt.create({
      data: {
        userId: freeStudentId,
        tryoutId: expiredTryout.id,
        status: "IN_PROGRESS",
        startedAt: new Date(now.getTime() - 101 * 60_000),
        expiresAt: new Date(now.getTime() - 60_000), // Sudah lewat 1 menit
        questionOrderJson: [q1.id],
        optionOrderJson: {},
      },
    });

    // Tryout 2 & 3: untuk pengingat H-1 dan 1 jam sebelum buka
    const h1Tryout = await prisma.tryout.create({
      data: {
        title: "Tryout Pengingat H-1",
        status: "SCHEDULED",
        access: "FREE",
        openAt: new Date(now.getTime() + 12 * 60 * 60_000),
        closeAt: new Date(now.getTime() + 36 * 60 * 60_000),
        createdById: adminId,
      },
    });
    const oneHTryout = await prisma.tryout.create({
      data: {
        title: "Tryout Pengingat 1 Jam",
        status: "SCHEDULED",
        access: "FREE",
        openAt: new Date(now.getTime() + 30 * 60_000),
        closeAt: new Date(now.getTime() + 120 * 60_000),
        createdById: adminId,
      },
    });
    createdTryoutIds.push(h1Tryout.id, oneHTryout.id);

    await prisma.tryoutRegistration.createMany({
      data: [
        { userId: freeStudentId, tryoutId: h1Tryout.id },
        { userId: freeStudentId, tryoutId: oneHTryout.id },
      ],
    });

    const jobSummary = await runTryoutScheduledJobs(prisma, now);
    assert.ok(jobSummary.autoSubmittedAttempts >= 1);
    assert.ok(jobSummary.h1RemindersSent >= 1);
    assert.ok(jobSummary.oneHourRemindersSent >= 1);

    const updatedAttempt = await prisma.tryoutAttempt.findUnique({
      where: { userId_tryoutId: { userId: freeStudentId, tryoutId: expiredTryout.id } },
      include: { result: true },
    });
    assert.equal(updatedAttempt?.status, "EXPIRED");
    assert.ok(updatedAttempt?.result, "Attempt expired harus langsung memiliki hasil");

    const notifs = await prisma.notification.findMany({ where: { userId: freeStudentId } });
    assert.ok(notifs.some((n) => n.title.includes("H-1")));
    assert.ok(notifs.some((n) => n.title.includes("1 Jam")));

    // Simpan jawaban pada attempt yang sudah habis harus ditolak
    const lateSave = await apiReq(`/api/tryouts/${expiredTryout.id}/attempt/answer`, {
      method: "PUT",
      cookie: freeStudentCookie,
      body: { questionId: q1.id, isDoubtful: true },
    });
    assert.equal(lateSave.status, 409);
  });

  it("uji beban sederhana 500 peserta serentak pada simpan jawaban & laporkan waktu respons", async () => {
    const now = new Date();
    const q = await prisma.questionBank.findFirst({
      where: { subtest: "TWK" },
      include: { options: { select: { id: true }, take: 1 } },
    });
    assert.ok(q && q.options[0]);
    const questionId = q.id;
    const optionId = q.options[0].id;

    const loadTryout = await prisma.tryout.create({
      data: {
        title: "Tryout Uji Beban 500 Peserta",
        status: "ONGOING",
        access: "FREE",
        openAt: new Date(now.getTime() - 60_000),
        closeAt: new Date(now.getTime() + 60 * 60_000),
        durationMinutes: 100,
        createdById: adminId,
        questions: { create: [{ questionId, subtest: "TWK", orderNumber: 1 }] },
      },
    });
    createdTryoutIds.push(loadTryout.id);

    const N = 500;
    const ts = Date.now();
    const loadUsersData = Array.from({ length: N }, (_, i) => ({
      email: `load-${ts}-${i}@haneen.test`,
      name: `Peserta Load ${i}`,
      role: "STUDENT" as const,
      isActive: true,
    }));
    await prisma.user.createMany({ data: loadUsersData });

    const loadUsers = await prisma.user.findMany({
      where: { email: { startsWith: `load-${ts}-` } },
      select: { id: true },
    });
    assert.equal(loadUsers.length, N);
    createdUserIds.push(...loadUsers.map((u) => u.id));

    await prisma.tryoutRegistration.createMany({
      data: loadUsers.map((u) => ({ userId: u.id, tryoutId: loadTryout.id })),
    });
    await prisma.tryoutAttempt.createMany({
      data: loadUsers.map((u) => ({
        userId: u.id,
        tryoutId: loadTryout.id,
        status: "IN_PROGRESS",
        startedAt: now,
        expiresAt: new Date(now.getTime() + 100 * 60_000),
        questionOrderJson: [questionId],
        optionOrderJson: {},
      })),
    });

    const cookies = await Promise.all(loadUsers.map((u) => makeUserCookie(u.id, "STUDENT")));

    const loadAgent = new http.Agent({ keepAlive: true, maxSockets: 100 });
    const sendHttpPut = (cookie: string, bodyObj: unknown) =>
      new Promise<{ status: number }>((resolve, reject) => {
        const payload = JSON.stringify(bodyObj);
        const url = new URL(`${baseUrl}/api/tryouts/${loadTryout.id}/attempt/answer`);
        const req = http.request(
          {
            hostname: url.hostname,
            port: url.port,
            path: url.pathname,
            method: "PUT",
            agent: loadAgent,
            headers: {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload),
              Cookie: cookie,
            },
          },
          (res) => {
            res.resume();
            res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
          },
        );
        req.on("error", reject);
        req.write(payload);
        req.end();
      });

    // Kirim 500 request PUT simpan jawaban secara serentak (500 peserta serentak)
    const tStart = performance.now();
    const durations: number[] = [];
    const statuses: number[] = [];
    const errors: string[] = [];

    const results = await Promise.allSettled(
      cookies.map(async (cookie, idx) => {
        const reqStart = performance.now();
        try {
          const res = await sendHttpPut(cookie, {
            questionId,
            selectedOptionId: optionId,
            isDoubtful: idx % 5 === 0,
          });
          durations.push(performance.now() - reqStart);
          statuses.push(res.status);
          return res.status;
        } catch (err: any) {
          durations.push(performance.now() - reqStart);
          errors.push(err?.message || String(err));
          return 0;
        }
      }),
    );
    loadAgent.destroy();

    const totalMs = performance.now() - tStart;
    durations.sort((a, b) => a - b);
    const okCount = statuses.filter((s) => s === 200).length;
    const p50 = durations[Math.floor(durations.length * 0.5)] ?? 0;
    const p95 = durations[Math.floor(durations.length * 0.95)] ?? 0;
    const p99 = durations[Math.floor(durations.length * 0.99)] ?? 0;
    const avg = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
    const max = durations[durations.length - 1] ?? 0;

    console.log(
      `[LOAD TEST 500 PESERTA] total_settled=${results.length}, sukses=${okCount}/${N}, err=${errors.length}, total=${totalMs.toFixed(1)}ms, avg=${avg.toFixed(1)}ms, p50=${p50.toFixed(1)}ms, p95=${p95.toFixed(1)}ms, p99=${p99.toFixed(1)}ms, max=${max.toFixed(1)}ms`,
    );

    assert.equal(errors.length, 0, `Tidak boleh ada network error: ${errors.slice(0, 3).join("; ")}`);
    assert.equal(okCount, N, `Semua ${N} request simpan jawaban serentak harus berhasil (200)`);
  });
});
