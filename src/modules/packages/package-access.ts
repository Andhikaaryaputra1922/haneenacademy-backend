import { prisma } from "../../prisma.js";

const UNLIMITED = Number.MAX_SAFE_INTEGER;

function normalizeLimit(limit: number | null | undefined): number {
  if (!limit || limit <= 0) return UNLIMITED;
  return limit;
}

export type CourseLessonLimitMap = Map<string, number>;

/**
 * Menghitung limit lesson (jumlah pertemuan) yang boleh diakses student per course.
 * - Jika student punya beberapa paket untuk course yang sama, dipakai limit TERBESAR.
 * - Jika paket defaultLessonLimit / override <= 0, dianggap unlimited.
 */
export async function getActivePackageCourseLimits(studentId: string): Promise<CourseLessonLimitMap> {
  const now = new Date();

  const enrollments = await prisma.packageEnrollment.findMany({
    where: {
      studentId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      package: { isActive: true },
    },
    select: {
      package: {
        select: {
          defaultLessonLimit: true,
          packageCourses: {
            select: { courseId: true, lessonLimit: true },
          },
        },
      },
    },
  });

  const map: CourseLessonLimitMap = new Map();

  for (const pe of enrollments) {
    const pkgDefault = normalizeLimit(pe.package.defaultLessonLimit);
    for (const pc of pe.package.packageCourses) {
      const effective = normalizeLimit(pc.lessonLimit ?? pkgDefault);
      const current = map.get(pc.courseId) ?? 0;
      if (effective > current) map.set(pc.courseId, effective);
    }
  }

  return map;
}

export async function getLessonLimitForStudentCourse(studentId: string, courseId: string): Promise<number | null> {
  const limits = await getActivePackageCourseLimits(studentId);
  return limits.get(courseId) ?? null;
}

