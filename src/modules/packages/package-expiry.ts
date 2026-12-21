const DAY_MS = 24 * 60 * 60 * 1000;

type PackageDuration = {
  durationInDays: number;
  defaultLessonLimit: number;
};

type ExistingEnrollment = {
  status: string;
  startedAt: Date;
  expiresAt: Date | null;
} | null | undefined;

/**
 * Jumlah hari masa aktif paket.
 * - Memakai `durationInDays` jika diisi (> 0).
 * - Jika kosong, jatuh ke perilaku lama (`defaultLessonLimit` dihitung sebagai hari)
 *   agar paket yang sudah ada tidak berubah masa aktifnya.
 * - 0 berarti tanpa batas waktu.
 */
export function getPackageDurationDays(pkg: PackageDuration): number {
  if (pkg.durationInDays > 0) return pkg.durationInDays;
  if (pkg.defaultLessonLimit > 0) return pkg.defaultLessonLimit;
  return 0;
}

/**
 * Menghitung startedAt & expiresAt untuk enrollment paket.
 * Jika siswa masih punya enrollment aktif yang belum habis, masa aktif baru
 * DITAMBAHKAN dari tanggal berakhir lama (sisa hari tidak hilang).
 * Jika tidak, dihitung dari sekarang.
 */
export function computeEnrollmentPeriod(
  pkg: PackageDuration,
  existing: ExistingEnrollment,
  now: Date = new Date()
): { startedAt: Date; expiresAt: Date | null } {
  const days = getPackageDurationDays(pkg);
  if (days <= 0) return { startedAt: now, expiresAt: null };

  const stillActive =
    !!existing && existing.status === "ACTIVE" && !!existing.expiresAt && existing.expiresAt > now;

  const base = stillActive ? existing!.expiresAt! : now;
  return {
    startedAt: stillActive ? existing!.startedAt : now,
    expiresAt: new Date(base.getTime() + days * DAY_MS),
  };
}
