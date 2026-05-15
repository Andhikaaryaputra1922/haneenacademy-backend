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
      where: { teachers: { some: { id: teacherId } } },
      select: { id: true },
    });

    const courseIds = courses.map((c) => c.id);

    // 1. Total Students (Unique across all courses)
    const uniqueStudents = await prisma.enrollment.findMany({
      where: { courseId: { in: courseIds }, student: { isActive: true } },
      distinct: ["studentId"],
      select: { studentId: true },
    });

    // 2. Active Assignments
    const activeAssignments = await prisma.assignment.count({
      where: { courseId: { in: courseIds } },
    });

    // 3. Total Materials (Lessons)
    const totalMaterials = await prisma.lesson.count({
      where: { chapter: { courseId: { in: courseIds } } },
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

    // 6. Average Grade (Assignments + Quizzes)
    const [avgAssignment, avgQuiz] = await Promise.all([
      prisma.assignmentSubmission.aggregate({
        where: { assignment: { courseId: { in: courseIds } }, score: { not: null } },
        _avg: { score: true }
      }),
      prisma.quizAttempt.aggregate({
        where: { quiz: { courseId: { in: courseIds } }, score: { not: null } },
        _avg: { score: true }
      })
    ]);

    const assignmentScore = avgAssignment._avg.score || 0;
    const quizScore = avgQuiz._avg.score || 0;
    const totalAvg = (assignmentScore + quizScore) / (avgAssignment._avg.score && avgQuiz._avg.score ? 2 : 1);

    // 7. Attendance Rate
    const totalAttendance = await prisma.attendance.count({ where: { courseId: { in: courseIds } } });
    const presentAttendance = await prisma.attendance.count({
      where: { courseId: { in: courseIds }, status: "HADIR" }
    });
    const attendanceRate = totalAttendance > 0 ? (presentAttendance / totalAttendance) * 100 : 100;

    return res.json({
      stats: {
        totalStudents: uniqueStudents.length,
        activeAssignments,
        totalMaterials,
        pendingSubmissions,
        activeQuizzes,
        attendanceRate: Math.round(attendanceRate),
        averageGrade: Math.round(totalAvg * 10) / 10,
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
      where: { teachers: { some: { id: auth.uid } } },
      select: {
        id: true,
        title: true,
        slug: true,
        thumbnailUrl: true,
        category: true,
        level: true,
        status: true,
        accessType: true,
        _count: { select: { enrollments: true, chapters: true } },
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
      select: { teachers: { select: { id: true } } },
    });

    if (!course || (!course.teachers.some((t: any) => t.id === auth.uid) && auth.role !== "ADMIN")) {
      return res.status(403).json({ message: "Not your course" });
    }

    const students = await prisma.enrollment.findMany({
      where: { courseId, status: "ACTIVE", student: { isActive: true } },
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
// Today's Schedule for Teacher
// =========================
teacherRouter.get(
  "/api/teacher/dashboard/schedule",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const teacherId = auth.uid;
    const { all } = req.query;

    // Get start and end of today
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    const schedules = await prisma.courseSchedule.findMany({
      where: {
        ...(all === "true" ? {} : {
          date: {
            gte: startOfToday,
            lte: endOfToday
          }
        }),
        course: { teachers: { some: { id: teacherId } } }
      },
      include: {
        course: { select: { title: true } }
      },
      orderBy: [
        { date: "asc" },
        { startTime: "asc" }
      ]
    });

    return res.json({ schedules });
  })
);

// =========================
// Recent Activities (Combined Feed)
// =========================
teacherRouter.get(
  "/api/teacher/dashboard/activities",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const teacherId = auth.uid;
    const courses = await prisma.course.findMany({ where: { teachers: { some: { id: teacherId } } }, select: { id: true } });
    const courseIds = courses.map(c => c.id);

    const [submissions, enrollments, progress] = await Promise.all([
      // 1. Assignment Submissions
      prisma.assignmentSubmission.findMany({
        where: { 
          assignment: { courseId: { in: courseIds } },
          student: { isActive: true }
        },
        orderBy: { submittedAt: "desc" },
        take: 10,
        include: {
          student: { select: { name: true, image: true } },
          assignment: { select: { title: true } }
        }
      }),
      // 2. New Enrollments
      prisma.enrollment.findMany({
        where: { courseId: { in: courseIds }, student: { isActive: true } },
        orderBy: { enrolledAt: "desc" },
        take: 10,
        include: {
          student: { select: { name: true, image: true } },
          course: { select: { title: true } }
        }
      }),
      // 3. Lesson Progress (Completions)
      prisma.lessonProgress.findMany({
        where: {
          isCompleted: true,
          lesson: { chapter: { courseId: { in: courseIds } } },
          user: { isActive: true }
        },
        orderBy: { updatedAt: "desc" },
        take: 10,
        include: {
          user: { select: { name: true, image: true } },
          lesson: { select: { title: true } }
        }
      })
    ]);

    // Format and combine
    const feed = [
      ...submissions.map(s => ({
        id: s.id,
        type: "ASSIGNMENT",
        user: s.student,
        target: s.assignment.title,
        timestamp: s.submittedAt,
        status: s.status
      })),
      ...enrollments.map(e => ({
        id: e.id,
        type: "ENROLLMENT",
        user: e.student,
        target: e.course.title,
        timestamp: e.enrolledAt,
        status: "NEW"
      })),
      ...progress.map(p => ({
        id: p.id,
        type: "LESSON_COMPLETE",
        user: p.user,
        target: p.lesson.title,
        timestamp: p.updatedAt,
        status: "COMPLETED"
      }))
    ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 15);

    return res.json({ activities: feed });
  }),
);
