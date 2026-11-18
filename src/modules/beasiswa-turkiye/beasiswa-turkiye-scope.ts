import { ForbiddenException } from '@nestjs/common';
import { VISA_CHECKLIST_DOCS } from './beasiswa-turkiye.constants.js';

export interface UserKonteksTurkiye {
  scope: string;
  cabangId?: string | null;
  wilayahId?: string | null;
  activeScopes?: string[];
  isGlobalScope?: boolean;
}

/**
 * Menentukan filter gender otomatis berdasarkan activeScopes:
 * - TURKIYE, ALL, isGlobalScope, atau gabungan DAIMI+KIZ -> null (semua gender)
 * - Hanya DAIMI -> 'L' (Putra)
 * - Hanya KIZ -> 'P' (Putri)
 */
export function resolveGenderFilter(
  activeScopes: string[] = [],
  isGlobalScope = false,
): 'L' | 'P' | null {
  if (isGlobalScope || activeScopes.includes('ALL') || activeScopes.includes('TURKIYE')) {
    return null;
  }
  const hasDaimi = activeScopes.includes('DAIMI');
  const hasKiz = activeScopes.includes('KIZ');
  if (hasDaimi && !hasKiz) return 'L';
  if (hasKiz && !hasDaimi) return 'P';
  return null;
}

/** Memastikan user berhak mengakses data peserta berdasarkan teritorial dan gender scope. */
export function assertAksesPeserta(
  user: UserKonteksTurkiye,
  peserta: { cabangId: string; wilayahId: string; jenisKelamin: string },
): void {
  if (user.scope === 'GLOBAL' || user.scope === 'AUDITOR') {
    return;
  }

  if (user.scope === 'CABANG') {
    if (!user.cabangId || peserta.cabangId !== user.cabangId) {
      throw new ForbiddenException('Akses ditolak: Anda hanya dapat mengakses peserta di cabang Anda.');
    }
    return;
  }

  if (user.scope === 'WILAYAH') {
    if (!user.wilayahId || peserta.wilayahId !== user.wilayahId) {
      throw new ForbiddenException('Akses ditolak: Anda hanya dapat mengakses peserta di wilayah Anda.');
    }
    const genderFilter = resolveGenderFilter(user.activeScopes ?? [], Boolean(user.isGlobalScope));
    if (genderFilter && peserta.jenisKelamin !== genderFilter) {
      throw new ForbiddenException(
        `Akses ditolak: Scope Anda hanya berwenang memeriksa santri ${genderFilter === 'L' ? 'Putra' : 'Putri'}.`,
      );
    }
    return;
  }

  throw new ForbiddenException('Akses ditolak: Scope pengguna tidak diizinkan mengakses modul ini.');
}

/** Menghitung persentase kelengkapan 18 item dokumen visa. */
export function hitungPersenKelengkapanVisa(
  peserta: { hardCopyFotoBiometrik: boolean; jenisSuratIzinWali?: string | null },
  berkasList: { jenisBerkas: string; statusVerifikasi: string }[],
): { lengkap: number; total: number; persentase: number } {
  const total = VISA_CHECKLIST_DOCS.length + 2; // 18 item
  const terunggah = new Set(
    berkasList
      .filter((b) => b.statusVerifikasi !== 'REVISI')
      .map((b) => b.jenisBerkas),
  );

  let lengkap = 0;
  for (const kode of VISA_CHECKLIST_DOCS) {
    if (terunggah.has(kode)) lengkap++;
  }
  if (peserta.hardCopyFotoBiometrik) lengkap++;
  if (peserta.jenisSuratIzinWali && peserta.jenisSuratIzinWali.trim().length > 0) lengkap++;

  const persentase = Math.round((lengkap / total) * 100);
  return { lengkap, total, persentase };
}

/** Menghitung usia dalam tahun dari tanggal lahir. */
export function hitungUsia(
  tanggalLahir: Date | string | null | undefined,
  sekarang: Date = new Date(),
): number | null {
  if (!tanggalLahir) return null;
  const lahir = tanggalLahir instanceof Date ? tanggalLahir : new Date(tanggalLahir);
  if (Number.isNaN(lahir.getTime())) return null;

  let usia = sekarang.getUTCFullYear() - lahir.getUTCFullYear();
  const bulanDiff = sekarang.getUTCMonth() - lahir.getUTCMonth();
  if (bulanDiff < 0 || (bulanDiff === 0 && sekarang.getUTCDate() < lahir.getUTCDate())) {
    usia--;
  }
  return Math.max(0, usia);
}
