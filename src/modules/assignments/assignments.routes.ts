import { Router } from "express";
import { z } from "zod";
import { EnrollmentStatus } from "@prisma/client";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { ensureCourseEditableByUser, ensureStudentEnrolledInCourse, requireAuth, requireRole } from "../../middlewares/auth.js";

export const assignmentsRouter = Router();

const attachmentSchema = z.object({
  title: z.string().min(1).optional(),
  url: z.string().min(1),
});

const createAssignmentSchema = z.object({
  courseId: z.string().min(1),
  title: z.string().min(3),
  description: z.string().min(3),
  dueDate: z.string().min(1),
  maxScore: z.number().int().min(1).default(100),
  attachments: z.array(attachmentSchema).optional(),
});

assignmentsRouter.post(
  "/api/assignments",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = createAssignmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const course = await prisma.course.findUnique({ where: { id: parsed.data.courseId }, select: { id: true, teachers: { select: { id: true } } } });
    if (!course) return res.status(404).json({ message: "Course not found" });
    if (auth.role === "TEACHER" && !course.teachers.some((t: any) => t.id === auth.uid)) return res.status(403).json({ message: "Forbidden" });

    const dueDate = new Date(parsed.data.dueDate);
    if (Number.isNaN(dueDate.getTime())) return res.status(400).json({ message: "Invalid dueDate" });

    const result = await prisma.$transaction(async (tx) => {
      const assignment = await tx.assignment.create({
        data: { courseId: parsed.data.courseId, title: parsed.data.title, description: parsed.data.description, dueDate, maxScore: parsed.data.maxScore },
        include: { course: { select: { id: true, title: true } }, attachments: { orderBy: { createdAt: "asc" } } },
      });

      const attachments = (parsed.data.attachments ?? []).filter((a) => typeof a.url === "string" && a.url.trim().length > 0);
      if (attachments.length > 0) {
        await tx.assignmentAttachment.createMany({
          data: attachments.map((a) => ({ assignmentId: assignment.id, title: a.title?.trim() ? a.title.trim() : null, url: a.url.trim() })),
        });
      }

      const withAttachments = await tx.assignment.findUnique({
        where: { id: assignment.id },
        include: { course: { select: { id: true, title: true } }, attachments: { orderBy: { createdAt: "asc" } } },
      });

      return withAttachments ?? assignment;
    });

    return res.status(201).json({ assignment: result });
  }),
);

assignmentsRouter.get(
  "/api/assignments",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courseId = typeof req.query.courseId === "string" ? req.query.courseId : undefined;

    const where =
      auth.role === "STUDENT"
        ? {
            ...(courseId ? { courseId } : {}),
            course: { enrollments: { some: { studentId: auth.uid, status: EnrollmentStatus.ACTIVE } } },
          }
        : auth.role === "TEACHER"
          ? { ...(courseId ? { courseId } : {}), course: { teachers: { some: { id: auth.uid } } } }
          : { ...(courseId ? { courseId } : {}) };

    const assignments = await prisma.assignment.findMany({
      where,
      include: { course: { select: { id: true, title: true } } },
      orderBy: { createdAt: "desc" },
    });

    return res.json({ assignments });
  }),
);

assignmentsRouter.get(
  "/api/assignments/:assignmentId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({
      where: { id: assignmentId },
      include: { course: { select: { id: true, title: true } }, attachments: { orderBy: { createdAt: "asc" } } },
    });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });

    if (auth.role === "STUDENT") {
      const enrolled = await ensureStudentEnrolledInCourse(auth.uid, assignment.courseId);
      if (!enrolled) return res.status(403).json({ message: "Forbidden" });
    }

    if (auth.role === "TEACHER") {
      if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });
    }

    return res.json({ assignment });
  }),
);

const submitAssignmentSchema = z.object({
  submissionUrl: z.string().min(1),
});

assignmentsRouter.post(
  "/api/assignments/:assignmentId/submit",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true } });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });

    const enrolled = await ensureStudentEnrolledInCourse(auth.uid, assignment.courseId);
    if (!enrolled) return res.status(403).json({ message: "Forbidden" });

    const parsed = submitAssignmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const submission = await prisma.assignmentSubmission.upsert({
      where: { assignmentId_studentId: { assignmentId, studentId: auth.uid } },
      update: { submissionUrl: parsed.data.submissionUrl, submittedAt: new Date(), status: "SUBMITTED" },
      create: {
        assignmentId,
        studentId: auth.uid,
        submissionUrl: parsed.data.submissionUrl,
        status: "SUBMITTED",
      },
    });

    return res.status(201).json({ submission });
  }),
);

assignmentsRouter.get(
  "/api/assignments/:assignmentId/submissions/me",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["STUDENT"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true } });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });

    const enrolled = await ensureStudentEnrolledInCourse(auth.uid, assignment.courseId);
    if (!enrolled) return res.status(403).json({ message: "Forbidden" });

    const submission = await prisma.assignmentSubmission.findUnique({
      where: { assignmentId_studentId: { assignmentId, studentId: auth.uid } },
    });

    return res.json({ submission: submission ?? null });
  }),
);

assignmentsRouter.get(
  "/api/assignments/:assignmentId/submissions",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({
      where: { id: assignmentId },
      select: { id: true, courseId: true, title: true },
    });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });

    const submissions = await prisma.assignmentSubmission.findMany({
      where: { assignmentId, student: { isActive: true } },
      include: { student: { select: { id: true, name: true, email: true } } },
      orderBy: { submittedAt: "desc" },
      take: 100,
    });

    return res.json({ assignment, submissions });
  }),
);

const gradeSubmissionSchema = z.object({
  score: z.number().min(0).max(100).optional(),
  feedback: z.string().optional(),
  status: z.enum(["SUBMITTED", "GRADED", "REVISION_REQUESTED"]).optional(),
});

assignmentsRouter.patch(
  "/api/assignments/:assignmentId/submissions/:submissionId/grade",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const submissionId = String(req.params.submissionId);

    const assignment = await prisma.assignment.findUnique({
      where: { id: assignmentId },
      select: { id: true, courseId: true, maxScore: true },
    });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });

    const submission = await prisma.assignmentSubmission.findUnique({ where: { id: submissionId } });
    if (!submission || submission.assignmentId !== assignmentId) return res.status(404).json({ message: "Submission not found" });

    const parsed = gradeSubmissionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const nextScore = typeof parsed.data.score === "number" ? parsed.data.score : undefined;
    if (typeof nextScore === "number" && nextScore > assignment.maxScore) {
      return res.status(400).json({ message: "score exceeds maxScore" });
    }

    const updated = await prisma.assignmentSubmission.update({
      where: { id: submissionId },
      data: {
        ...(typeof parsed.data.score === "number" ? { score: parsed.data.score } : {}),
        ...(typeof parsed.data.feedback === "string" ? { feedback: parsed.data.feedback } : {}),
        ...(parsed.data.status ? { status: parsed.data.status } : { status: "GRADED" }),
      },
    });

    return res.json({ submission: updated });
  }),
);

const updateAssignmentSchema = z.object({
  courseId: z.string().min(1).optional(),
  title: z.string().min(3).optional(),
  description: z.string().min(3).optional(),
  dueDate: z.string().min(1).optional(),
  maxScore: z.number().int().min(1).optional(),
});

assignmentsRouter.patch(
  "/api/assignments/:assignmentId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true } });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });

    const parsed = updateAssignmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const nextCourseId = parsed.data.courseId ?? assignment.courseId;
    if (!(await ensureCourseEditableByUser(auth, nextCourseId))) return res.status(403).json({ message: "Forbidden" });

    const dueDate = parsed.data.dueDate ? new Date(parsed.data.dueDate) : undefined;
    if (dueDate && Number.isNaN(dueDate.getTime())) return res.status(400).json({ message: "Invalid dueDate" });

    const updated = await prisma.assignment.update({
      where: { id: assignmentId },
      data: {
        ...parsed.data,
        courseId: nextCourseId,
        ...(dueDate ? { dueDate } : {}),
      },
      include: { course: { select: { id: true, title: true } }, attachments: { orderBy: { createdAt: "asc" } } },
    });

    return res.json({ assignment: updated });
  }),
);

assignmentsRouter.delete(
  "/api/assignments/:assignmentId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true } });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });

    await prisma.$transaction([
      prisma.assignmentAttachment.deleteMany({ where: { assignmentId } }),
      prisma.assignmentSubmission.deleteMany({ where: { assignmentId } }),
      prisma.assignment.delete({ where: { id: assignmentId } }),
    ]);

    return res.json({ ok: true });
  }),
);

assignmentsRouter.get(
  "/api/assignments/:assignmentId/attachments",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true } });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });

    if (auth.role === "STUDENT") {
      const enrolled = await ensureStudentEnrolledInCourse(auth.uid, assignment.courseId);
      if (!enrolled) return res.status(403).json({ message: "Forbidden" });
    }

    if (auth.role === "TEACHER") {
      if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });
    }

    const attachments = await prisma.assignmentAttachment.findMany({
      where: { assignmentId },
      orderBy: { createdAt: "asc" },
    });

    return res.json({ attachments });
  }),
);

assignmentsRouter.post(
  "/api/assignments/:assignmentId/attachments",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true } });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });

    const parsed = attachmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const attachment = await prisma.assignmentAttachment.create({
      data: { assignmentId, title: parsed.data.title?.trim() ? parsed.data.title.trim() : null, url: parsed.data.url.trim() },
    });

    return res.status(201).json({ attachment });
  }),
);

assignmentsRouter.delete(
  "/api/assignments/:assignmentId/attachments/:attachmentId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const assignmentId = String(req.params.assignmentId);
    const attachmentId = String(req.params.attachmentId);

    const assignment = await prisma.assignment.findUnique({ where: { id: assignmentId }, select: { id: true, courseId: true } });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    if (!(await ensureCourseEditableByUser(auth, assignment.courseId))) return res.status(403).json({ message: "Forbidden" });

    const attachment = await prisma.assignmentAttachment.findUnique({ where: { id: attachmentId }, select: { id: true, assignmentId: true } });
    if (!attachment || attachment.assignmentId !== assignmentId) return res.status(404).json({ message: "Attachment not found" });

    await prisma.assignmentAttachment.delete({ where: { id: attachmentId } });
    return res.json({ ok: true });
  }),
);
