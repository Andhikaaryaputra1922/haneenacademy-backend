import { Router } from "express";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { z } from "zod";

export const attendanceRouter = Router();

// =========================
// TEACHER ROUTES
// =========================

// Open attendance for a session
attendanceRouter.post(
  "/api/teacher/attendance/sessions/:id/open",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;
    const session = await prisma.courseSchedule.findUnique({
      where: { id },
      include: { course: { select: { teachers: { select: { id: true } } } } }
    });

    if (!session) return res.status(404).json({ message: "Session not found" });
    if (auth.role === "TEACHER" && !session.course.teachers.some((t: any) => t.id === auth.uid)) {
      return res.status(403).json({ message: "Not your course" });
    }

    const updated = await prisma.courseSchedule.update({
      where: { id },
      data: { isAttendanceOpen: true, attendanceClosedAt: null }
    });

    return res.json({ message: "Attendance opened", session: updated });
  })
);

// Close attendance
attendanceRouter.post(
  "/api/teacher/attendance/sessions/:id/close",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;
    const updated = await prisma.courseSchedule.update({
      where: { id },
      data: { isAttendanceOpen: false, attendanceClosedAt: new Date() }
    });

    return res.json({ message: "Attendance closed", session: updated });
  })
);

// Get attendance list for a session (Teacher view)
attendanceRouter.get(
  "/api/teacher/attendance/sessions/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;
    const session = await prisma.courseSchedule.findUnique({
      where: { id },
      include: { 
        course: { select: { id: true, title: true } },
        batch: { select: { id: true, name: true } },
        attendances: {
          include: { student: { select: { id: true, name: true, image: true, email: true } } }
        }
      }
    });

    if (!session) return res.status(404).json({ message: "Session not found" });

    const enrolledStudents = await prisma.enrollment.findMany({
      where: { 
        courseId: session.courseId,
        batchId: session.batchId,
        status: "ACTIVE"
      },
      include: { student: { select: { id: true, name: true, image: true, email: true } } }
    });

    return res.json({ 
      session, 
      enrolledStudents: enrolledStudents.map(e => e.student) 
    });
  })
);

// Override or Create student attendance (Teacher)
attendanceRouter.post(
  "/api/teacher/attendance/upsert",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["TEACHER", "ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const { scheduleId, studentId, status, notes } = req.body;

    const session = await prisma.courseSchedule.findUnique({ where: { id: scheduleId } });
    if (!session) return res.status(404).json({ message: "Session not found" });

    // Check if exists
    const existing = await prisma.attendance.findFirst({
      where: { scheduleId, studentId }
    });

    let result;
    if (existing) {
      result = await prisma.attendance.update({
        where: { id: existing.id },
        data: { status, notes, checkedAt: new Date() }
      });
    } else {
      result = await prisma.attendance.create({
        data: {
          scheduleId,
          studentId,
          courseId: session.courseId,
          batchId: session.batchId,
          status,
          notes,
          checkedAt: new Date()
        }
      });
    }

    return res.json({ attendance: result });
  })
);

// =========================
// STUDENT ROUTES
// =========================

// Get today's active sessions for student
attendanceRouter.get(
  "/api/student/attendance/today",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const today = new Date();
    today.setHours(0,0,0,0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const enrollments = await prisma.enrollment.findMany({
      where: { studentId: auth.uid, status: "ACTIVE" },
      select: { batchId: true, courseId: true }
    });

    const batchIds = enrollments.map(e => e.batchId).filter(Boolean) as string[];

    const sessions = await prisma.courseSchedule.findMany({
      where: {
        batchId: { in: batchIds },
        date: { gte: today, lt: tomorrow }
      },
      include: {
        course: { select: { title: true } },
        attendances: { where: { studentId: auth.uid } }
      }
    });

    return res.json({ sessions });
  })
);

// Student Check-in
attendanceRouter.post(
  "/api/student/attendance/check-in",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const { scheduleId, latitude, longitude } = req.body;

    const session = await prisma.courseSchedule.findUnique({
      where: { id: scheduleId },
      include: { attendances: { where: { studentId: auth.uid } } }
    });

    if (!session) return res.status(404).json({ message: "Session not found" });
    if (!session.isAttendanceOpen) return res.status(403).json({ message: "Absensi sudah ditutup atau belum dibuka" });

    const enrollment = await prisma.enrollment.findFirst({
      where: { studentId: auth.uid, batchId: session.batchId, status: "ACTIVE" }
    });
    if (!enrollment) return res.status(403).json({ message: "Anda tidak terdaftar di angkatan ini" });

    if (session.attendances.length > 0) return res.status(400).json({ message: "Anda sudah melakukan absensi" });

    const attendance = await prisma.attendance.create({
      data: {
        studentId: auth.uid,
        courseId: session.courseId,
        batchId: session.batchId,
        scheduleId: session.id,
        status: "HADIR",
        latitude,
        longitude,
        checkedAt: new Date()
      }
    });

    return res.status(201).json({ attendance });
  })
);

// Get personal attendance history
attendanceRouter.get(
  "/api/student/attendance/history",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const history = await prisma.attendance.findMany({
      where: { studentId: auth.uid },
      include: {
        course: { select: { title: true } },
        schedule: { select: { date: true, topic: true } }
      },
      orderBy: { checkedAt: "desc" }
    });

    return res.json({ history });
  })
);

// =========================
// ADMIN ROUTES
// =========================

// Global audit
attendanceRouter.get(
  "/api/admin/attendance/all",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const attendances = await prisma.attendance.findMany({
      include: {
        student: { select: { name: true, email: true } },
        course: { select: { title: true } },
        batch: { select: { name: true } },
        schedule: { select: { topic: true, date: true } }
      },
      orderBy: { checkedAt: "desc" }
    });

    return res.json({ attendances });
  })
);
