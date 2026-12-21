-- CreateEnum
CREATE TYPE "TryoutStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'SCHEDULED', 'ONGOING', 'CLOSED');

-- CreateEnum
CREATE TYPE "TryoutAccess" AS ENUM ('FREE', 'PREMIUM');

-- CreateEnum
CREATE TYPE "TryoutSubtest" AS ENUM ('TWK', 'TIU', 'TKP');

-- CreateEnum
CREATE TYPE "TryoutAttemptStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "question_bank" (
    "id" TEXT NOT NULL,
    "subtest" "TryoutSubtest" NOT NULL,
    "topic" TEXT,
    "questionText" TEXT NOT NULL,
    "explanation" TEXT,
    "isSample" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "question_bank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_options" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "isCorrect" BOOLEAN NOT NULL DEFAULT false,
    "weight" INTEGER NOT NULL DEFAULT 0,
    "orderNumber" INTEGER NOT NULL,

    CONSTRAINT "question_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subtest_rules" (
    "id" TEXT NOT NULL,
    "subtest" "TryoutSubtest" NOT NULL,
    "questionCount" INTEGER NOT NULL,
    "correctScore" INTEGER NOT NULL DEFAULT 5,
    "passingGrade" INTEGER NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subtest_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tryouts" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "TryoutStatus" NOT NULL DEFAULT 'DRAFT',
    "access" "TryoutAccess" NOT NULL DEFAULT 'FREE',
    "openAt" TIMESTAMP(3),
    "closeAt" TIMESTAMP(3),
    "durationMinutes" INTEGER NOT NULL DEFAULT 100,
    "quota" INTEGER,
    "createdById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "reminderH1SentAt" TIMESTAMP(3),
    "reminder1HSentAt" TIMESTAMP(3),
    "rankingsCalculatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tryouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tryout_questions" (
    "id" TEXT NOT NULL,
    "tryoutId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "subtest" "TryoutSubtest" NOT NULL,
    "orderNumber" INTEGER NOT NULL,

    CONSTRAINT "tryout_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registrations" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tryoutId" TEXT NOT NULL,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tryoutId" TEXT NOT NULL,
    "status" "TryoutAttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "extraMinutesAdded" INTEGER NOT NULL DEFAULT 0,
    "timeExtendedAt" TIMESTAMP(3),
    "timeExtendedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "questionOrderJson" JSONB NOT NULL,
    "optionOrderJson" JSONB NOT NULL,

    CONSTRAINT "attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "answers" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "selectedOptionId" TEXT,
    "isDoubtful" BOOLEAN NOT NULL DEFAULT false,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "results" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tryoutId" TEXT NOT NULL,
    "scoreTwk" INTEGER NOT NULL DEFAULT 0,
    "scoreTiu" INTEGER NOT NULL DEFAULT 0,
    "scoreTkp" INTEGER NOT NULL DEFAULT 0,
    "scoreTotal" INTEGER NOT NULL DEFAULT 0,
    "passingTwk" INTEGER NOT NULL,
    "passingTiu" INTEGER NOT NULL,
    "passingTkp" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL DEFAULT false,
    "correctTwk" INTEGER NOT NULL DEFAULT 0,
    "correctTiu" INTEGER NOT NULL DEFAULT 0,
    "calculatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recalculatedAt" TIMESTAMP(3),

    CONSTRAINT "results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rankings" (
    "id" TEXT NOT NULL,
    "tryoutId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "percentile" DOUBLE PRECISION NOT NULL,
    "scoreTotal" INTEGER NOT NULL,
    "scoreTkp" INTEGER NOT NULL,
    "scoreTiu" INTEGER NOT NULL,
    "scoreTwk" INTEGER NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rankings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "answer_key_change_logs" (
    "id" TEXT NOT NULL,
    "tryoutId" TEXT,
    "questionId" TEXT NOT NULL,
    "changedById" TEXT NOT NULL,
    "previousKeyJson" JSONB NOT NULL,
    "newKeyJson" JSONB NOT NULL,
    "reason" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "answer_key_change_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "question_bank_subtest_idx" ON "question_bank"("subtest");

-- CreateIndex
CREATE INDEX "question_bank_createdById_idx" ON "question_bank"("createdById");

-- CreateIndex
CREATE INDEX "question_options_questionId_orderNumber_idx" ON "question_options"("questionId", "orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "subtest_rules_subtest_key" ON "subtest_rules"("subtest");

-- CreateIndex
CREATE INDEX "tryouts_status_idx" ON "tryouts"("status");

-- CreateIndex
CREATE INDEX "tryouts_access_idx" ON "tryouts"("access");

-- CreateIndex
CREATE INDEX "tryouts_createdById_idx" ON "tryouts"("createdById");

-- CreateIndex
CREATE INDEX "tryouts_openAt_closeAt_idx" ON "tryouts"("openAt", "closeAt");

-- CreateIndex
CREATE INDEX "tryout_questions_tryoutId_subtest_orderNumber_idx" ON "tryout_questions"("tryoutId", "subtest", "orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "tryout_questions_tryoutId_questionId_key" ON "tryout_questions"("tryoutId", "questionId");

-- CreateIndex
CREATE INDEX "registrations_tryoutId_idx" ON "registrations"("tryoutId");

-- CreateIndex
CREATE UNIQUE INDEX "registrations_userId_tryoutId_key" ON "registrations"("userId", "tryoutId");

-- CreateIndex
CREATE INDEX "attempts_tryoutId_status_idx" ON "attempts"("tryoutId", "status");

-- CreateIndex
CREATE INDEX "attempts_expiresAt_idx" ON "attempts"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_userId_tryoutId_key" ON "attempts"("userId", "tryoutId");

-- CreateIndex
CREATE INDEX "answers_attemptId_idx" ON "answers"("attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "answers_attemptId_questionId_key" ON "answers"("attemptId", "questionId");

-- CreateIndex
CREATE UNIQUE INDEX "results_attemptId_key" ON "results"("attemptId");

-- CreateIndex
CREATE INDEX "results_tryoutId_scoreTotal_scoreTkp_scoreTiu_idx" ON "results"("tryoutId", "scoreTotal", "scoreTkp", "scoreTiu");

-- CreateIndex
CREATE UNIQUE INDEX "rankings_attemptId_key" ON "rankings"("attemptId");

-- CreateIndex
CREATE INDEX "rankings_tryoutId_rank_idx" ON "rankings"("tryoutId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "rankings_tryoutId_userId_key" ON "rankings"("tryoutId", "userId");

-- CreateIndex
CREATE INDEX "answer_key_change_logs_questionId_idx" ON "answer_key_change_logs"("questionId");

-- CreateIndex
CREATE INDEX "answer_key_change_logs_tryoutId_idx" ON "answer_key_change_logs"("tryoutId");

-- AddForeignKey
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_options" ADD CONSTRAINT "question_options_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "question_bank"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subtest_rules" ADD CONSTRAINT "subtest_rules_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tryouts" ADD CONSTRAINT "tryouts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tryouts" ADD CONSTRAINT "tryouts_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tryout_questions" ADD CONSTRAINT "tryout_questions_tryoutId_fkey" FOREIGN KEY ("tryoutId") REFERENCES "tryouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tryout_questions" ADD CONSTRAINT "tryout_questions_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "question_bank"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_tryoutId_fkey" FOREIGN KEY ("tryoutId") REFERENCES "tryouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_tryoutId_fkey" FOREIGN KEY ("tryoutId") REFERENCES "tryouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "question_bank"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_selectedOptionId_fkey" FOREIGN KEY ("selectedOptionId") REFERENCES "question_options"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "results" ADD CONSTRAINT "results_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "results" ADD CONSTRAINT "results_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "results" ADD CONSTRAINT "results_tryoutId_fkey" FOREIGN KEY ("tryoutId") REFERENCES "tryouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rankings" ADD CONSTRAINT "rankings_tryoutId_fkey" FOREIGN KEY ("tryoutId") REFERENCES "tryouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rankings" ADD CONSTRAINT "rankings_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rankings" ADD CONSTRAINT "rankings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answer_key_change_logs" ADD CONSTRAINT "answer_key_change_logs_tryoutId_fkey" FOREIGN KEY ("tryoutId") REFERENCES "tryouts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answer_key_change_logs" ADD CONSTRAINT "answer_key_change_logs_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "question_bank"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answer_key_change_logs" ADD CONSTRAINT "answer_key_change_logs_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

