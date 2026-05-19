import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../prisma.js";
import { asyncHandler } from "../../middlewares/async.js";
import { requireAuth, requireRole } from "../../middlewares/auth.js";
import { upload } from "../../uploads.js";

export const certificatesRouter = Router();

certificatesRouter.get(
  "/api/certificates",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth) return res.status(401).json({ message: "Unauthorized" });

    const packageId = typeof req.query.packageId === "string" ? req.query.packageId : undefined;
    const userId = typeof req.query.userId === "string" ? req.query.userId : undefined;

    const where: any = {
      ...(userId ? { userId } : {}),
      ...(packageId ? { packageId } : {}),
    };

    if (auth.role === "STUDENT") {
      where.userId = auth.uid;
    }

    const certificates = await prisma.certificate.findMany({
      where,
      include: {
        package: { select: { id: true, name: true } },
        course: { select: { id: true, title: true } },
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { issuedAt: "desc" },
    });

    return res.json({ certificates });
  }),
);

certificatesRouter.delete(
  "/api/certificates/:id",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const id = req.params.id as string;
    await prisma.certificate.delete({ where: { id } });
    return res.json({ ok: true, message: "Certificate revoked" });
  }),
);


// GET /api/certificates/eligible - List students eligible for certificates PER COURSE within a package
certificatesRouter.get(
  "/api/certificates/eligible",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) {
      return res.status(403).json({ message: "Forbidden: Only admins can check eligibility" });
    }

    const { packageId, batchId } = req.query;
    if (!packageId || !batchId) {
      return res.status(400).json({ message: "packageId and batchId are required" });
    }

    // 1. Get all courses in this package
    const pkg = await prisma.package.findUnique({
      where: { id: String(packageId) },
      include: { packageCourses: { include: { course: { select: { id: true, title: true } } } } }
    });

    if (!pkg) return res.status(404).json({ message: "Package not found" });

    const courses = pkg.packageCourses.map(pc => pc.course);

    // 2. Get all students enrolled in this package
    const enrollments = await prisma.packageEnrollment.findMany({
      where: { packageId: String(packageId), status: "ACTIVE" },
      include: { student: { select: { id: true, name: true, email: true, image: true } } }
    });

    // 3. For each student and EACH course, check attendance
    const eligibilityMatrix: any[] = [];

    for (const enrollment of enrollments) {
      for (const course of courses) {
        const totalSessions = await prisma.courseSchedule.count({
          where: { courseId: course.id, batchId: String(batchId) }
        });

        if (totalSessions === 0) continue; // Skip courses with no sessions yet

        const attendanceCount = await prisma.attendance.count({
          where: {
            studentId: enrollment.studentId,
            courseId: course.id,
            batchId: String(batchId),
            status: "HADIR"
          }
        });

        const existingCert = await prisma.certificate.findFirst({
          where: { userId: enrollment.studentId, courseId: course.id }
        });

        const attendanceRate = (attendanceCount / totalSessions) * 100;

        eligibilityMatrix.push({
          student: enrollment.student,
          course: course,
          attendanceCount,
          totalSessions,
          attendanceRate,
          isEligible: attendanceCount >= totalSessions,
          hasCertificate: !!existingCert
        });
      }
    }

    return res.json({ 
      eligibilityMatrix,
      courses
    });
  })
);

const bulkIssueSchema = z.object({
  items: z.array(z.object({
    userId: z.string().min(1),
    courseId: z.string().min(1),
  })).min(1),
});

certificatesRouter.post(
  "/api/certificates/bulk-issue",
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const parsed = bulkIssueSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid payload", errors: parsed.error.issues });

    const { items } = parsed.data;

    const created = await prisma.$transaction(
      items.map((item) =>
        prisma.certificate.create({
          data: {
            userId: item.userId,
            courseId: item.courseId,
            certificateCode: `CERT-${randomUUID()}`,
          },
        })
      )
    );

    return res.status(201).json({ message: `${created.length} sertifikat mata kuliah berhasil diterbitkan.`, count: created.length });
  }),
);


// POST /api/certificates/manual — Admin issues a certificate manually to a student with optional PDF upload
certificatesRouter.post(
  "/api/certificates/manual",
  upload.single("pdf"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const { userId, courseId, packageId, title } = req.body;
    if (!userId) return res.status(400).json({ message: "userId wajib diisi" });

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ message: "Siswa tidak ditemukan" });

    let pdfUrl: string | undefined;
    if (req.file) {
      pdfUrl = `/uploads/${req.file.filename}`;
    }

    const cert = await prisma.certificate.create({
      data: {
        userId,
        ...(courseId ? { courseId } : {}),
        ...(packageId ? { packageId } : {}),
        certificateCode: `CERT-${randomUUID()}`,
        ...(pdfUrl ? { pdfUrl } : {}),
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
        course: { select: { id: true, title: true } },
        package: { select: { id: true, name: true } },
      },
    });

    return res.status(201).json({ message: "Sertifikat berhasil diterbitkan", certificate: cert });
  }),
);


// PATCH /api/certificates/:id/pdf — Upload or replace PDF for an existing certificate
certificatesRouter.patch(
  "/api/certificates/:id/pdf",
  upload.single("pdf"),
  asyncHandler(async (req, res) => {
    const auth = await requireAuth(req);
    if (!auth || !requireRole(auth, ["ADMIN"])) return res.status(403).json({ message: "Forbidden" });

    const { id } = req.params;
    if (!req.file) return res.status(400).json({ message: "File PDF wajib disertakan" });

    const pdfUrl = `/uploads/${req.file.filename}`;

    const cert = await prisma.certificate.update({
      where: { id: id as string },
      data: { pdfUrl },
      include: {
        user: { select: { id: true, name: true, email: true } },
        course: { select: { id: true, title: true } },
        package: { select: { id: true, name: true } },
      },
    });

    return res.json({ message: "PDF sertifikat berhasil diperbarui", certificate: cert });
  }),
);

