import { Router } from "express";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";

export const teacherRouter = Router();

// =========================
// Dashboard Stats
// =========================
teacherRouter.get(
  "/api/teacher/dashboard/stats",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });
    if (!requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const teacherId = auth.uid;

    // Get courses taught by this teacher
    const courses = await prisma.course.findMany({
      where: { teacherId },
      select: { id: true },
    });

    const courseIds = courses.map((c) => c.id);

    // 1. Total Students (Unique across all courses)
    const uniqueStudents = await prisma.enrollment.findMany({
      where: { courseId: { in: courseIds } },
      distinct: ["studentId"],
      select: { studentId: true },
    });

    // 2. Active Assignments
    const activeAssignments = await prisma.assignment.count({
      where: { courseId: { in: courseIds } },
    });

    // 3. Total Materials (Lessons)
    const totalMaterials = await prisma.lesson.count({
      where: { courseId: { in: courseIds } },
    });

    // 4. Pending Submissions (Assignments not yet graded)
    const pendingSubmissions = await prisma.assignmentSubmission.count({
      where: {
        assignment: { courseId: { in: courseIds } },
        status: "SUBMITTED",
      },
    });

    // 5. Active Quizzes
    const activeQuizzes = await prisma.quiz.count({
      where: { courseId: { in: courseIds } },
    });

    return res.json({
      stats: {
        totalStudents: uniqueStudents.length,
        activeAssignments,
        totalMaterials,
        pendingSubmissions,
        activeQuizzes,
        attendanceRate: 94, // Mock for now until enough data
        averageGrade: 85,    // Mock for now
      },
    });
  }),
);

// Get courses taught by this teacher
teacherRouter.get(
  "/api/teacher/courses",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const courses = await prisma.course.findMany({
      where: { teacherId: auth.uid },
      select: {
        id: true,
        title: true,
        category: true,
        _count: { select: { enrollments: true } },
      },
    });

    return res.json({ courses });
  }),
);

// =========================
// Attendance Management
// =========================

// Get students for a specific course
teacherRouter.get(
  "/api/teacher/attendance/students/:courseId",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const { courseId } = req.params as { courseId: string };

    // Verify ownership
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      select: { teacherId: true },
    });

    if (!course || (course.teacherId !== auth.uid && auth.role !== "ADMIN")) {
      return res.status(403).json({ message: "Not your course" });
    }

    const students = await prisma.enrollment.findMany({
      where: { courseId, status: "ACTIVE" },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
          },
        },
      },
    });

    return res.json({ students: students.map((s) => s.student) });
  }),
);

// Save bulk attendance
teacherRouter.post(
  "/api/teacher/attendance",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const { courseId, records } = req.body; // records: { studentId: string, status: string }[]

    if (!courseId || !records || !Array.isArray(records)) {
      return res.status(400).json({ message: "Invalid data" });
    }

    const created = await Promise.all(
      records.map((r) =>
        prisma.attendance.create({
          data: {
            courseId,
            studentId: r.studentId,
            status: r.status, // HADIR, ALPA, IZIN, SAKIT
            checkedAt: new Date(),
          },
        })
      )
    );

    return res.json({ ok: true, count: created.length });
  }),
);

// =========================
// Recent Activities
// =========================
teacherRouter.get(
  "/api/teacher/dashboard/activities",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const teacherId = auth.uid;

    const submissions = await prisma.assignmentSubmission.findMany({
      where: {
        assignment: { courseId: { in: (await prisma.course.findMany({ where: { teacherId }, select: { id: true } })).map(c => c.id) } }
      },
      orderBy: { submittedAt: "desc" },
      take: 5,
      include: {
        student: { select: { name: true, image: true } },
        assignment: { select: { title: true } }
      }
    });

    return res.json({ activities: submissions });
  }),
);
