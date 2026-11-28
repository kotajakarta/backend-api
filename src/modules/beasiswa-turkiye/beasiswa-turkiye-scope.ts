import { ForbiddenException } from '@nestjs/common';
import { VISA_CHECKLIST_DOCS } from './beasiswa-turkiye.constants.js';

export interface UserKonteksTurkiye {
  scope: string;
  cabangId?: string | null;
  wilayahId?: string | null;
  activeRole?: { code?: string | null } | null;
  activeScopes?: string[];
  isGlobalScope?: boolean;
  genderScope?: 'L' | 'P' | null;
}

/**
 * Menentukan filter gender legacy berdasarkan activeScopes:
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

/**
 * Menentukan filter gender efektif dari konteks user:
 * - SUPERADMIN atau isGlobalScope -> null (semua gender)
 * - Jika token sudah membawa `genderScope` (dari ProgramScope.genderScope) -> pakai nilai tersebut
 * - Fallback legacy (token lama tanpa `genderScope`) -> hanya berlaku untuk WILAYAH via DAIMI/KIZ
 */
export function resolveGenderFilterFromUser(user: UserKonteksTurkiye): 'L' | 'P' | null {
  if (user.activeRole?.code === 'SUPERADMIN' || user.isGlobalScope) {
    return null;
  }
  if (user.genderScope !== undefined) {
    return user.genderScope === 'L' || user.genderScope === 'P' ? user.genderScope : null;
  }
  if (user.scope === 'WILAYAH') {
    return resolveGenderFilter(user.activeScopes ?? [], Boolean(user.isGlobalScope));
  }
  return null;
}

/** Memastikan user berhak mengakses data peserta berdasarkan teritorial dan gender scope. */
export function assertAksesPeserta(
  user: UserKonteksTurkiye,
  peserta: { cabangId: string; wilayahId: string; jenisKelamin: string },
): void {
  const genderFilter = resolveGenderFilterFromUser(user);

  const assertGender = (): void => {
    if (genderFilter && peserta.jenisKelamin !== genderFilter) {
      throw new ForbiddenException(
        `Akses ditolak: Scope Anda hanya berwenang memeriksa santri ${genderFilter === 'L' ? 'Putra' : 'Putri'}.`,
      );
    }
  };

  if (user.scope === 'GLOBAL' || user.scope === 'AUDITOR') {
    assertGender();
    return;
  }

  if (user.scope === 'CABANG') {
    if (!user.cabangId || peserta.cabangId !== user.cabangId) {
      throw new ForbiddenException('Akses ditolak: Anda hanya dapat mengakses peserta di cabang Anda.');
    }
    assertGender();
    return;
  }

  if (user.scope === 'WILAYAH') {
    if (!user.wilayahId || peserta.wilayahId !== user.wilayahId) {
      throw new ForbiddenException('Akses ditolak: Anda hanya dapat mengakses peserta di wilayah Anda.');
    }
    assertGender();
    return;
  }

  throw new ForbiddenException('Akses ditolak: Scope pengguna tidak diizinkan mengakses modul ini.');
}

/** Menghitung persentase kelengkapan 18 item dokumen visa. */
export function hitungPersenKelengkapanVisa(
  peserta: { hardCopyFotoBiometrik: boolean; jenisSuratIzinWali?: string | null },
  berkasList: { jenisBerkas: string; statusVerifikasi: string }[],
  customRequiredBerkas?: readonly string[] | null,
): { lengkap: number; total: number; persentase: number } {
  const terunggah = new Set(
    berkasList
      .filter((b) => b.statusVerifikasi !== 'REVISI')
      .map((b) => b.jenisBerkas),
  );

  const customDocs = (customRequiredBerkas ?? []).filter((k) => k && k !== 'SCAN_VISA');
  if (customDocs.length > 0) {
    const total = customDocs.length;
    let lengkap = 0;
    for (const kode of customDocs) {
      if (terunggah.has(kode)) lengkap++;
    }
    const persentase = Math.round((lengkap / total) * 100);
    return { lengkap, total, persentase };
  }

  const total = VISA_CHECKLIST_DOCS.length + 2; // 18 item default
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

export interface DiffFieldPaspor {
  field: string;
  label: string;
  lama: string | null;
  baru: string | null;
}

export interface DataPasporComparable {
  namaDepanPaspor?: string | null;
  namaBelakangPaspor?: string | null;
  nomorPaspor?: string | null;
  tempatLahirPaspor?: string | null;
  tanggalLahirPaspor?: Date | string | null;
  tanggalTerbitPaspor?: Date | string | null;
  tanggalExpiredPaspor?: Date | string | null;
  kantorPenerbitPaspor?: string | null;
}

const PASPOR_FIELD_DEFS: ReadonlyArray<{
  field: keyof DataPasporComparable;
  label: string;
  isDate?: boolean;
}> = [
  { field: 'namaDepanPaspor', label: 'Nama Depan Paspor' },
  { field: 'namaBelakangPaspor', label: 'Nama Belakang Paspor' },
  { field: 'nomorPaspor', label: 'Nomor Paspor' },
  { field: 'tempatLahirPaspor', label: 'Tempat Lahir Paspor' },
  { field: 'tanggalLahirPaspor', label: 'Tanggal Lahir Paspor', isDate: true },
  { field: 'tanggalTerbitPaspor', label: 'Tanggal Terbit Paspor', isDate: true },
  { field: 'tanggalExpiredPaspor', label: 'Tanggal Kadaluarsa Paspor', isDate: true },
  { field: 'kantorPenerbitPaspor', label: 'Kantor Imigrasi Penerbit' },
];

const normNilaiPaspor = (val: Date | string | null | undefined, isDate?: boolean): string | null => {
  if (val === null || val === undefined) return null;
  if (isDate) {
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString().slice(0, 10);
    const trimmed = val.trim();
    if (!trimmed) return null;
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  return str.length > 0 ? str : null;
};

/** Menghitung daftar perubahan 8 field paspor (untuk log audit paspor). */
export function hitungDiffPaspor(
  sebelum: DataPasporComparable,
  sesudah: DataPasporComparable,
): DiffFieldPaspor[] {
  const diffs: DiffFieldPaspor[] = [];
  for (const def of PASPOR_FIELD_DEFS) {
    const lama = normNilaiPaspor(sebelum[def.field], def.isDate);
    const baru = normNilaiPaspor(sesudah[def.field], def.isDate);
    if (lama !== baru) {
      diffs.push({ field: def.field, label: def.label, lama, baru });
    }
  }
  return diffs;
}

const PESERTA_LOG_FIELD_DEFS: ReadonlyArray<{
  field: string;
  label: string;
  isDate?: boolean;
}> = [
  ...PASPOR_FIELD_DEFS,
  { field: 'jenisKelamin', label: 'Gender' },
  { field: 'statusAlur', label: 'Status Alur' },
  { field: 'nik', label: 'NIK' },
  { field: 'glodemyNo', label: 'No. Glodemy' },
  { field: 'yurtAsal', label: 'Asrama Asal' },
  { field: 'namaGuruPembimbing', label: 'Guru Pembimbing' },
  { field: 'noHpGuruPembimbing', label: 'HP Pembimbing' },
  { field: 'validasiKursus', label: 'Validasi Tingkat Cabang' },
  { field: 'jenisVisa', label: 'Jenis Visa' },
  { field: 'validasiMintika', label: 'Validasi Mıntıka' },
  { field: 'validasiBolge', label: 'Validasi Bölge' },
  { field: 'validasiRikBolge', label: 'Validasi RİK Bölge' },
  { field: 'levelBahasaTurki', label: 'Bahasa Turki' },
  { field: 'levelBahasaArab', label: 'Bahasa Arab' },
  { field: 'statusHafalan', label: 'Hafalan' },
  { field: 'penilaianAkhlak', label: 'Akhlak' },
  { field: 'nilaiUjianTulis', label: 'Nilai Ujian Tulis' },
  { field: 'nilaiUjianLisan', label: 'Nilai Ujian Lisan' },
  { field: 'nilaiUjianTurki', label: 'Nilai Ujian Turki' },
  { field: 'jenisIjazah', label: 'Jenis Ijazah' },
  { field: 'kelasPenyetaraan', label: 'Kelas Penyetaraan' },
  { field: 'tingkatIjazah', label: 'Tingkat Ijazah' },
  { field: 'noHpPelajar', label: 'HP Pelajar' },
  { field: 'namaIbu', label: 'Nama Ibu' },
  { field: 'statusIbu', label: 'Status Ibu' },
  { field: 'noHpIbu', label: 'HP Ibu' },
  { field: 'namaAyah', label: 'Nama Ayah' },
  { field: 'statusAyah', label: 'Status Ayah' },
  { field: 'noHpAyah', label: 'HP Ayah' },
  { field: 'statusOrangTuaGabungan', label: 'Status Orang Tua' },
  { field: 'alamatJalan', label: 'Alamat Jalan' },
  { field: 'provinsi', label: 'Provinsi' },
  { field: 'kabupatenKota', label: 'Kabupaten/Kota' },
  { field: 'kecamatan', label: 'Kecamatan' },
  { field: 'desaKelurahan', label: 'Desa/Kelurahan' },
  { field: 'kodePos', label: 'Kode Pos' },
  { field: 'statusKebutuhanMuvafakat', label: 'Kebutuhan Muvafakat' },
  { field: 'statusKelengkapanMuvafakat', label: 'Kelengkapan Muvafakat' },
  { field: 'jenisSuratIzinWali', label: 'Surat Izin Wali' },
  { field: 'hardCopyFotoBiometrik', label: 'Foto Biometrik Fisik' },
  { field: 'basvuruDurumu', label: 'Başvuru Durumu' },
  { field: 'noReferansVisa', label: 'No Referans Visa' },
  { field: 'noPermohonanVisaVps', label: 'No VPS' },
  { field: 'mulakatTarihi', label: 'Mülakat Tarihi', isDate: true },
  { field: 'mulakatSaati', label: 'Mülakat Saati' },
  { field: 'mulakatDurumu', label: 'Mülakat Durumu' },
  { field: 'statusVisa', label: 'Vize Durumu' },
  { field: 'vizeAlinmaDurumu', label: 'Vize Alınma Durumu' },
  { field: 'nomorVisa', label: 'Nomor Visa' },
  { field: 'masaBerlakuVisa', label: 'Masa Berlaku Visa', isDate: true },
  { field: 'pasaportTeslimTarihi', label: 'Tgl Ambil Paspor', isDate: true },
  { field: 'teslimAlan', label: 'Pengambil Paspor' },
  { field: 'dernekAdi', label: 'Dernek Adı' },
  { field: 'dernekAdres', label: 'Dernek Adres' },
  { field: 'dernekTelp', label: 'Dernek Telp' },
  { field: 'dernekEmail', label: 'Dernek Email' },
  { field: 'arrivalDate', label: 'Arrival Date', isDate: true },
  { field: 'kloterKeberangkatan', label: 'Kloter' },
  { field: 'statusTiket', label: 'Status Tiket' },
  { field: 'maskapai', label: 'Maskapai' },
  { field: 'kodePenerbangan', label: 'Kode Penerbangan' },
  { field: 'bandaraBerangkat', label: 'Bandara Berangkat' },
  { field: 'tanggalBerangkat', label: 'Tgl Berangkat', isDate: true },
  { field: 'jamBerangkat', label: 'Jam Berangkat' },
  { field: 'tanggalTiba', label: 'Tgl Tiba', isDate: true },
  { field: 'jamTiba', label: 'Jam Tiba' },
  { field: 'bandaraTujuan', label: 'Bandara Tujuan' },
  { field: 'statusKedatangan', label: 'Status Kedatangan' },
  { field: 'bolgeTujuan', label: 'Bölge Tujuan' },
  { field: 'mintikaTujuan', label: 'Mıntıka Tujuan' },
  { field: 'yurtTujuan', label: 'Yurt Tujuan' },
  { field: 'daimiLevelTurki', label: 'Daimi Seviyesi' },
  { field: 'tanggalMulaiKursusTurki', label: 'Tgl Mulai Kursus', isDate: true },
];

const normNilaiUmum = (val: unknown, isDate?: boolean): string | null => {
  if (typeof val === 'boolean') return val ? 'Ya' : 'Tidak';
  return normNilaiPaspor(val as Date | string | null | undefined, isDate);
};

/** Menghitung daftar perubahan seluruh field peserta & visa untuk log aktivitas. */
export function hitungDiffPesertaLengkap(
  sebelum: Record<string, unknown>,
  sesudah: Record<string, unknown>,
): DiffFieldPaspor[] {
  const diffs: DiffFieldPaspor[] = [];
  for (const def of PESERTA_LOG_FIELD_DEFS) {
    const lama = normNilaiUmum(sebelum[def.field], def.isDate);
    const baru = normNilaiUmum(sesudah[def.field], def.isDate);
    if (lama !== baru) {
      diffs.push({ field: def.field, label: def.label, lama, baru });
    }
  }
  return diffs;
}
