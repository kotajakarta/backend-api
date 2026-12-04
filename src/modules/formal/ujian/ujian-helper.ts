export interface UjianScopeUser {
  id?: string;
  scope?: string;
  cabangId?: string | null;
  wilayahId?: string | null;
  staffId?: string | null;
}

export interface UjianKelasFilter {
  wilayahId?: string;
  cabangId?: string;
  kelasId?: string;
}

export interface UjianDashboardJadwalInput {
  id: string;
  tingkat: string;
}

export interface UjianDashboardKelasInput {
  id: string;
  name: string;
  tingkat: string | null;
  cabangId: string | null;
  cabangName: string | null;
}

export interface UjianDashboardBapInput {
  jadwalUjianId: string;
  kelasId: string;
  cabangId: string;
  status: string;
  absensi: { status: string }[];
}

export interface UjianDashboardCabangRow {
  cabangId: string;
  cabangName: string;
  targetBap: number;
  bapSubmitted: number;
  bapDraft: number;
  bapBelumDiisi: number;
  kelengkapanPct: number;
  hadir: number;
  sakit: number;
  izin: number;
  alpa: number;
  kehadiranPct: number;
}

export interface UjianDashboardStats {
  totalJadwal: number;
  targetBap: number;
  bapSubmitted: number;
  bapDraft: number;
  bapBelumDiisi: number;
  kelengkapanPct: number;
  hadir: number;
  sakit: number;
  izin: number;
  alpa: number;
  totalAbsensi: number;
  kehadiranPct: number;
  perCabang: UjianDashboardCabangRow[];
}

/**
 * Mengekstrak angka tingkat kelas dari berbagai format ("10", "Kelas 10", "10-IPA-1").
 */
export function normalizeTingkat(value?: string | null): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed.toUpperCase() === 'SEMUA') return 'SEMUA';
  const match = trimmed.match(/\d{1,2}/);
  return match ? match[0] : trimmed.toUpperCase();
}

/**
 * Mengecek apakah tingkat pada jadwal cocok dengan tingkat sebuah kelas.
 * Nilai "SEMUA" pada jadwal cocok dengan seluruh kelas aktif.
 */
export function isTingkatMatch(jadwalTingkat?: string | null, kelasTingkat?: string | null): boolean {
  const jTingkat = normalizeTingkat(jadwalTingkat);
  if (!jTingkat) return false;
  if (jTingkat === 'SEMUA') return true;
  const kTingkat = normalizeTingkat(kelasTingkat);
  return Boolean(kTingkat) && kTingkat === jTingkat;
}

/**
 * Membangun Prisma `where` clause untuk tabel `Kelas` dengan penegakan scope tenant ketat.
 */
export function buildUjianKelasWhereClause(
  user?: UjianScopeUser | null,
  filter?: UjianKelasFilter,
): Record<string, unknown> {
  const andConditions: Record<string, unknown>[] = [{ isActive: true }];
  const scope = user?.scope;

  if (scope === 'CABANG') {
    andConditions.push({ cabangId: user?.cabangId || '__UNAUTHORIZED__' });
  } else if (scope === 'WALI_KELAS') {
    andConditions.push({ cabangId: user?.cabangId || '__UNAUTHORIZED__' });
    if (user?.staffId) {
      andConditions.push({ waliKelasId: user.staffId });
    }
  } else if (scope === 'WILAYAH') {
    andConditions.push({ cabang: { wilayahId: user?.wilayahId || '__UNAUTHORIZED__' } });
    if (filter?.cabangId) {
      andConditions.push({ cabangId: filter.cabangId });
    }
  } else if (scope === 'GLOBAL' || scope === 'AUDITOR') {
    if (filter?.wilayahId) {
      andConditions.push({ cabang: { wilayahId: filter.wilayahId } });
    }
    if (filter?.cabangId) {
      andConditions.push({ cabangId: filter.cabangId });
    }
  } else {
    andConditions.push({ id: '__UNAUTHORIZED__' });
  }

  if (filter?.kelasId) {
    andConditions.push({ id: filter.kelasId });
  }

  return { AND: andConditions };
}

/**
 * Validasi magic bytes & MIME type untuk upload foto dokumentasi BAP (JPEG, PNG, WEBP).
 */
export function validateImageMagicBytes(buffer: Buffer, mimeType?: string): boolean {
  if (!buffer || buffer.length < 12) {
    // JPEG & PNG headers need at least 4-8 bytes; WEBP needs 12 bytes
    if (!buffer || buffer.length < 4) return false;
  }

  const normalizedMime = (mimeType || '').toLowerCase();
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isWebp =
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50;

  if (normalizedMime === 'image/jpeg' || normalizedMime === 'image/jpg') {
    return isJpeg;
  }
  if (normalizedMime === 'image/png') {
    return isPng;
  }
  if (normalizedMime === 'image/webp') {
    return isWebp;
  }
  return false;
}

/**
 * Validasi magic bytes untuk file lampiran ujian (PDF, DOCX/XLSX, DOC/XLS, JPG/PNG/WEBP).
 */
export function validateLampiranMagicBytes(buffer: Buffer, ext: string): boolean {
  if (!buffer || buffer.length < 4) return false;
  const e = ext.toLowerCase();

  if (e === '.pdf') {
    return buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46; // %PDF
  }
  if (e === '.docx' || e === '.xlsx') {
    return buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05); // PK..
  }
  if (e === '.doc' || e === '.xls') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0xd0 &&
      buffer[1] === 0xcf &&
      buffer[2] === 0x11 &&
      buffer[3] === 0xe0
    );
  }
  if (e === '.jpg' || e === '.jpeg') {
    return validateImageMagicBytes(buffer, 'image/jpeg');
  }
  if (e === '.png') {
    return validateImageMagicBytes(buffer, 'image/png');
  }
  if (e === '.webp') {
    return validateImageMagicBytes(buffer, 'image/webp');
  }
  return false;
}

/**
 * Menghitung KPI dashboard pelaksanaan ujian dan agregasi kepatuhan BAP per cabang.
 */
export function computeUjianDashboardStats(
  jadwals: UjianDashboardJadwalInput[],
  kelasList: UjianDashboardKelasInput[],
  baps: UjianDashboardBapInput[],
): UjianDashboardStats {
  const bapMap = new Map<string, UjianDashboardBapInput>();
  for (const b of baps) {
    bapMap.set(`${b.jadwalUjianId}::${b.kelasId}`, b);
  }

  const cabangAcc = new Map<
    string,
    {
      cabangId: string;
      cabangName: string;
      targetBap: number;
      bapSubmitted: number;
      bapDraft: number;
      hadir: number;
      sakit: number;
      izin: number;
      alpa: number;
    }
  >();

  let targetBap = 0;
  let bapSubmitted = 0;
  let bapDraft = 0;
  let hadir = 0;
  let sakit = 0;
  let izin = 0;
  let alpa = 0;

  for (const j of jadwals) {
    const jTingkat = normalizeTingkat(j.tingkat);
    if (!jTingkat) continue;

    for (const k of kelasList) {
      if (!isTingkatMatch(jTingkat, k.tingkat || k.name)) continue;

      targetBap++;
      const cId = k.cabangId || 'UNKNOWN';
      const cName = k.cabangName || 'Tanpa Cabang';
      if (!cabangAcc.has(cId)) {
        cabangAcc.set(cId, {
          cabangId: cId,
          cabangName: cName,
          targetBap: 0,
          bapSubmitted: 0,
          bapDraft: 0,
          hadir: 0,
          sakit: 0,
          izin: 0,
          alpa: 0,
        });
      }
      const row = cabangAcc.get(cId)!;
      row.targetBap++;

      const bap = bapMap.get(`${j.id}::${k.id}`);
      if (bap) {
        if (bap.status === 'SUBMITTED') {
          bapSubmitted++;
          row.bapSubmitted++;
        } else {
          bapDraft++;
          row.bapDraft++;
        }

        for (const a of bap.absensi || []) {
          const st = (a.status || '').toUpperCase();
          if (st === 'HADIR') {
            hadir++;
            row.hadir++;
          } else if (st === 'SAKIT') {
            sakit++;
            row.sakit++;
          } else if (st === 'IZIN') {
            izin++;
            row.izin++;
          } else if (st === 'ALPA') {
            alpa++;
            row.alpa++;
          }
        }
      }
    }
  }

  const bapBelumDiisi = Math.max(0, targetBap - bapSubmitted - bapDraft);
  const kelengkapanPct = targetBap > 0 ? Math.round((bapSubmitted / targetBap) * 1000) / 10 : 0;
  const totalAbsensi = hadir + sakit + izin + alpa;
  const kehadiranPct = totalAbsensi > 0 ? Math.round((hadir / totalAbsensi) * 1000) / 10 : 0;

  const perCabang: UjianDashboardCabangRow[] = Array.from(cabangAcc.values())
    .map((r) => {
      const rBelum = Math.max(0, r.targetBap - r.bapSubmitted - r.bapDraft);
      const rKel = r.targetBap > 0 ? Math.round((r.bapSubmitted / r.targetBap) * 1000) / 10 : 0;
      const rTotalAbs = r.hadir + r.sakit + r.izin + r.alpa;
      const rKeh = rTotalAbs > 0 ? Math.round((r.hadir / rTotalAbs) * 1000) / 10 : 0;
      return {
        cabangId: r.cabangId,
        cabangName: r.cabangName,
        targetBap: r.targetBap,
        bapSubmitted: r.bapSubmitted,
        bapDraft: r.bapDraft,
        bapBelumDiisi: rBelum,
        kelengkapanPct: rKel,
        hadir: r.hadir,
        sakit: r.sakit,
        izin: r.izin,
        alpa: r.alpa,
        kehadiranPct: rKeh,
      };
    })
    .sort((a, b) => a.cabangName.localeCompare(b.cabangName));

  return {
    totalJadwal: jadwals.length,
    targetBap,
    bapSubmitted,
    bapDraft,
    bapBelumDiisi,
    kelengkapanPct,
    hadir,
    sakit,
    izin,
    alpa,
    totalAbsensi,
    kehadiranPct,
    perCabang,
  };
}

/**
 * Normalisasi daftar Jenis Grup Daimi pada jadwal ujian:
 * hanya string, di-trim, buang yang kosong, dan dedupe dengan urutan kemunculan pertama.
 */
export function normalizeJenisGrupDaimi(input?: readonly unknown[] | null): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (name) seen.add(name);
  }
  return Array.from(seen);
}

export type BapDocumentCategory = 'bap' | 'absensi';

export function isValidBapDocumentCategory(value: string): value is BapDocumentCategory {
  return value === 'bap' || value === 'absensi';
}

/**
 * Validasi magic bytes & MIME type untuk dokumen bertanda tangan BAP / Absensi (PDF, JPG, PNG, WEBP).
 */
export function validateBapDocumentMagicBytes(
  buffer: Buffer,
  ext: string,
  mimeType?: string,
): boolean {
  if (!buffer || buffer.length < 4) return false;
  const e = ext.toLowerCase();
  const normalizedMime = (mimeType || '').toLowerCase();

  if (e === '.pdf') {
    if (normalizedMime !== 'application/pdf') return false;
    return buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46;
  }
  if (e === '.jpg' || e === '.jpeg') {
    if (normalizedMime !== 'image/jpeg' && normalizedMime !== 'image/jpg') return false;
    return validateImageMagicBytes(buffer, 'image/jpeg');
  }
  if (e === '.png') {
    if (normalizedMime !== 'image/png') return false;
    return validateImageMagicBytes(buffer, 'image/png');
  }
  if (e === '.webp') {
    if (normalizedMime !== 'image/webp') return false;
    return validateImageMagicBytes(buffer, 'image/webp');
  }
  return false;
}

/**
 * Memastikan berkas wajib (BAP bertanda tangan & Absensi bertanda tangan siswa)
 * sudah diunggah sebelum BAP dapat disubmit. Mengembalikan pesan error atau null jika valid.
 */
export function validateBapSubmitRequirements(
  bapFiles?: readonly string[] | null,
  absensiFiles?: readonly string[] | null,
): string | null {
  const hasBap = Array.isArray(bapFiles) && bapFiles.length > 0;
  const hasAbsensi = Array.isArray(absensiFiles) && absensiFiles.length > 0;

  if (!hasBap && !hasAbsensi) {
    return 'Wajib mengunggah berkas BAP bertanda tangan dan Absensi bertanda tangan siswa sebelum Submit BAP.';
  }
  if (!hasBap) {
    return 'Wajib mengunggah berkas BAP bertanda tangan sebelum Submit BAP.';
  }
  if (!hasAbsensi) {
    return 'Wajib mengunggah berkas Absensi bertanda tangan siswa sebelum Submit BAP.';
  }
  return null;
}

export interface UjianDashboardHarianJadwalInput {
  id: string;
  tingkat: string;
  tanggal: Date | string;
}

export interface UjianDashboardHarianBapInput {
  cabangId: string;
  tanggal: Date | string;
  status: string;
  absensi: { status: string }[];
}

/**
 * Normalisasi Date / string ISO menjadi key tanggal UTC `YYYY-MM-DD`.
 */
export function toDateKey(date?: Date | string | null): string {
  if (!date) return '';
  if (typeof date === 'string') {
    const trimmed = date.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const parsed = parseDateOnlyUtc(trimmed);
      return parsed ? trimmed : '';
    }
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

/**
 * Mem-parsing string tanggal ketat `YYYY-MM-DD` menjadi Date UTC midnight (00:00:00.000Z).
 */
export function parseDateOnlyUtc(dateStr?: string | null): Date | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const d = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

/**
 * Kuota maksimum berkas per kategori pada BAP Harian (per Hari x Cabang).
 */
export function getMaxBapHarianDocuments(category: BapDocumentCategory): number {
  return category === 'bap' ? 10 : 15;
}

/**
 * Menghitung KPI dashboard pelaksanaan ujian berbasis BAP Harian:
 * 1 target BAP = 1 kombinasi unik (Tanggal Ujian x Cabang) yang memiliki minimal 1 kelas cocok.
 */
export function computeUjianDashboardHarianStats(
  jadwals: UjianDashboardHarianJadwalInput[],
  kelasList: UjianDashboardKelasInput[],
  baps: UjianDashboardHarianBapInput[],
): UjianDashboardStats {
  const bapMap = new Map<string, UjianDashboardHarianBapInput>();
  for (const b of baps) {
    const dk = toDateKey(b.tanggal);
    if (!dk) continue;
    bapMap.set(`${dk}::${b.cabangId}`, b);
  }

  // Kumpulkan slot unik (tanggalKey :: cabangId) yang memiliki minimal 1 kelas cocok
  const uniqueSlots = new Map<string, { dateKey: string; cabangId: string; cabangName: string }>();

  for (const j of jadwals) {
    const jTingkat = normalizeTingkat(j.tingkat);
    const dateKey = toDateKey(j.tanggal);
    if (!jTingkat || !dateKey) continue;

    for (const k of kelasList) {
      if (!k.cabangId) continue;
      if (!isTingkatMatch(jTingkat, k.tingkat || k.name)) continue;

      const slotKey = `${dateKey}::${k.cabangId}`;
      if (!uniqueSlots.has(slotKey)) {
        uniqueSlots.set(slotKey, {
          dateKey,
          cabangId: k.cabangId,
          cabangName: k.cabangName || 'Tanpa Cabang',
        });
      }
    }
  }

  const cabangAcc = new Map<
    string,
    {
      cabangId: string;
      cabangName: string;
      targetBap: number;
      bapSubmitted: number;
      bapDraft: number;
      hadir: number;
      sakit: number;
      izin: number;
      alpa: number;
    }
  >();

  let targetBap = 0;
  let bapSubmitted = 0;
  let bapDraft = 0;
  let hadir = 0;
  let sakit = 0;
  let izin = 0;
  let alpa = 0;

  for (const [slotKey, slot] of uniqueSlots.entries()) {
    targetBap++;
    if (!cabangAcc.has(slot.cabangId)) {
      cabangAcc.set(slot.cabangId, {
        cabangId: slot.cabangId,
        cabangName: slot.cabangName,
        targetBap: 0,
        bapSubmitted: 0,
        bapDraft: 0,
        hadir: 0,
        sakit: 0,
        izin: 0,
        alpa: 0,
      });
    }
    const row = cabangAcc.get(slot.cabangId)!;
    row.targetBap++;

    const bap = bapMap.get(slotKey);
    if (bap) {
      if (bap.status === 'SUBMITTED') {
        bapSubmitted++;
        row.bapSubmitted++;
      } else {
        bapDraft++;
        row.bapDraft++;
      }

      for (const a of bap.absensi || []) {
        const st = (a.status || '').toUpperCase();
        if (st === 'HADIR') {
          hadir++;
          row.hadir++;
        } else if (st === 'SAKIT') {
          sakit++;
          row.sakit++;
        } else if (st === 'IZIN') {
          izin++;
          row.izin++;
        } else if (st === 'ALPA') {
          alpa++;
          row.alpa++;
        }
      }
    }
  }

  const bapBelumDiisi = Math.max(0, targetBap - bapSubmitted - bapDraft);
  const kelengkapanPct = targetBap > 0 ? Math.round((bapSubmitted / targetBap) * 1000) / 10 : 0;
  const totalAbsensi = hadir + sakit + izin + alpa;
  const kehadiranPct = totalAbsensi > 0 ? Math.round((hadir / totalAbsensi) * 1000) / 10 : 0;

  const perCabang: UjianDashboardCabangRow[] = Array.from(cabangAcc.values())
    .map((r) => {
      const rBelum = Math.max(0, r.targetBap - r.bapSubmitted - r.bapDraft);
      const rKel = r.targetBap > 0 ? Math.round((r.bapSubmitted / r.targetBap) * 1000) / 10 : 0;
      const rTotalAbs = r.hadir + r.sakit + r.izin + r.alpa;
      const rKeh = rTotalAbs > 0 ? Math.round((r.hadir / rTotalAbs) * 1000) / 10 : 0;
      return {
        cabangId: r.cabangId,
        cabangName: r.cabangName,
        targetBap: r.targetBap,
        bapSubmitted: r.bapSubmitted,
        bapDraft: r.bapDraft,
        bapBelumDiisi: rBelum,
        kelengkapanPct: rKel,
        hadir: r.hadir,
        sakit: r.sakit,
        izin: r.izin,
        alpa: r.alpa,
        kehadiranPct: rKeh,
      };
    })
    .sort((a, b) => a.cabangName.localeCompare(b.cabangName));

  return {
    totalJadwal: jadwals.length,
    targetBap,
    bapSubmitted,
    bapDraft,
    bapBelumDiisi,
    kelengkapanPct,
    hadir,
    sakit,
    izin,
    alpa,
    totalAbsensi,
    kehadiranPct,
    perCabang,
  };
}

export interface StudentBiodataKelengkapanInput {
  fullName?: string | null;
  nik?: string | null;
  nisn?: string | null;
  tempatLahir?: string | null;
  tanggalLahir?: Date | string | null;
  jenisKelamin?: string | null;
  namaIbu?: string | null;
  namaAyah?: string | null;
  phone?: string | null;
  address?: string | null;
  alamatJalan?: string | null;
  fotoUrl?: string | null;
  ijazahUrl?: string | null;
  kkUrl?: string | null;
}

/**
 * Menghitung persentase kelengkapan biodata siswa (0 - 100%) berdasarkan 13 atribut wajib,
 * selaras dengan `calculateProgress` di frontend (`studentProgress.ts`).
 */
export function computeStudentKelengkapanPercent(
  biodata?: StudentBiodataKelengkapanInput | null,
): number {
  if (!biodata) return 0;
  const fields: ReadonlyArray<unknown> = [
    biodata.fullName,
    biodata.nik,
    biodata.nisn,
    biodata.tempatLahir,
    biodata.tanggalLahir,
    biodata.jenisKelamin,
    biodata.namaIbu,
    biodata.namaAyah,
    biodata.phone,
    biodata.address || biodata.alamatJalan,
    biodata.fotoUrl,
    biodata.ijazahUrl,
    biodata.kkUrl,
  ];
  const filled = fields.filter((val) => val !== null && val !== undefined && val !== '').length;
  return Math.round((filled / fields.length) * 100);
}
