import type { Request } from "express";
import { COOKIE_NAME, type AuthPayload, verifyJwt } from "../jwt.js";
import { prisma } from "../prisma.js";

export async function requireAuth(req: Request): Promise<AuthPayload | null> {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return null;
  try {
    return await verifyJwt(token);
  } catch {
    return null;
  }
}

export function requireRole(auth: AuthPayload, roles: Array<"ADMIN" | "TEACHER" | "STUDENT" | "PARENT">) {
  return roles.includes(auth.role as never);
}

export async function ensureCourseEditableByUser(auth: AuthPayload, courseId: string) {
  if (auth.role === "ADMIN") return true;
  if (auth.role !== "TEACHER") return false;
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { teachers: { select: { id: true } } } });
  if (!course) return false;
  return course.teachers.some((t: any) => t.id === auth.uid);
}

export async function ensureStudentEnrolledInCourse(studentId: string, courseId: string) {
  const enrollment = await prisma.enrollment.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    select: { id: true, status: true },
  });
  return Boolean(enrollment && enrollment.status === "ACTIVE");
}
