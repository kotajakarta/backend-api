import { AssignmentStatus } from '@prisma/client';

/** Data pengguna minimum yang dibutuhkan untuk mengecek hak kelola tautan paket ↔ tugas. */
export interface PenggunaTautan {
  id?: string;
  scope?: string;
  cabangId?: string | null;
  activeRole?: { code?: string } | null;
}

/** Status tugas yang masih boleh ditautkan ke paket bank soal yang sudah ada. */
export const STATUS_BOLEH_DITAUTKAN: readonly AssignmentStatus[] = [
  AssignmentStatus.DITUGASKAN,
  AssignmentStatus.DALAM_PROSES,
];

/** Normalisasi label mapel/tingkat: trim, huruf kecil, spasi beruntun menjadi satu. */
export function normalisasiLabel(nilai: string | null | undefined): string {
  return (nilai ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function cocokMapelTingkat(
  bank: { subject: string; gradeLevel: string },
  tugas: { subjectName: string; gradeLevel: string },
): boolean {
  return (
    normalisasiLabel(bank.subject) === normalisasiLabel(tugas.subjectName) &&
    normalisasiLabel(bank.gradeLevel) === normalisasiLabel(tugas.gradeLevel)
  );
}

/**
 * Yang boleh mengelola tautan paket ke tugas:
 * Superadmin/GLOBAL, guru pemegang tugas, atau operator CABANG pada cabang tugas tersebut.
 */
export function bolehKelolaTugas(
  tugas: { teacherId: string | null; cabangId: string | null },
  user: PenggunaTautan | null | undefined,
): boolean {
  if (!user) return false;
  if (user.activeRole?.code === 'SUPERADMIN' || user.scope === 'GLOBAL') return true;
  if (user.id && tugas.teacherId === user.id) return true;
  return Boolean(user.scope === 'CABANG' && user.cabangId && tugas.cabangId === user.cabangId);
}
