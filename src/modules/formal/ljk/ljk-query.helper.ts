export interface LjkFilterQuery {
  kodeCabang?: string;
  cabangId?: string;
  wilayahId?: string;
  mapel?: string;
  mataPelajaranId?: string;
  kelas?: string;
  kelasId?: string;
  semester?: string;
  tipeUjian?: string;
  questionBankId?: string;
  nisn?: string;
  search?: string;
  sortBy?: string;
  sortOrder?: string;
  page?: number;
  limit?: number;
}

export interface LjkScopeUser {
  id?: string;
  scope?: string;
  cabangId?: string | null;
  wilayahId?: string | null;
}

export interface LjkSummaryResult {
  totalLjk: number;
  avgSkor: number;
  maxSkor: number;
  minSkor: number;
  tuntasCount: number;
  tuntasPct: number;
  availableMapels: string[];
}

export interface PerSoalAnalyticsItem {
  nomor: number;
  kunciJawaban: string | null;
  benar: number;
  salah: number;
  kosong: number;
  pctBenar: number;
  pctSalah: number;
  pctKosong: number;
  distribusiPilihan: Record<string, number>;
  difficulty: number | null;
  label: 'MUDAH' | 'SEDANG' | 'AGAK_SULIT' | 'SULIT' | 'TIDAK_ADA_KUNCI';
}

export interface LjkAnalyticsResult {
  totalSiswa: number;
  avgSkor: number;
  maxSkor: number;
  minSkor: number;
  kelulusanPct: number;
  hasAnswerKey: boolean;
  mapel: string;
  kelas: string;
  semester: string;
  skorDistribution: { range: string; count: number }[];
  perSoal: PerSoalAnalyticsItem[];
  soalTersulit: { nomor: number; pctBenar: number; label: string }[];
  soalTermudah: { nomor: number; pctBenar: number; label: string }[];
}

export const KKM_SKOR = 75;

/**
 * Membangun filter Prisma untuk kolom kelas yang memiliki variasi format
 * (mis. "7", "Kelas 7", "11-U2095", atau relasi kelasRel.tingkat)
 */
export function buildKelasWhereClause(kelasQuery: string): Record<string, unknown> {
  const trimmed = kelasQuery.trim();
  const tingkatMatch = trimmed.match(/^(?:kelas\s*)?(\d{1,2})$/i);
  if (tingkatMatch) {
    const tingkat = tingkatMatch[1];
    return {
      OR: [
        { kelas: { equals: tingkat, mode: 'insensitive' } },
        { kelas: { equals: `Kelas ${tingkat}`, mode: 'insensitive' } },
        { kelas: { startsWith: `${tingkat}-`, mode: 'insensitive' } },
        { kelas: { startsWith: `${tingkat} `, mode: 'insensitive' } },
        { kelas: { startsWith: `Kelas ${tingkat} `, mode: 'insensitive' } },
        { kelas: { startsWith: `Kelas ${tingkat}-`, mode: 'insensitive' } },
        { kelasRel: { tingkat } },
      ],
    };
  }

  return {
    OR: [
      { kelas: { equals: trimmed, mode: 'insensitive' } },
      { kelas: { contains: trimmed, mode: 'insensitive' } },
    ],
  };
}

/**
 * Membangun Prisma `where` clause bersama dengan penegakan scope tenant.
 */
export interface LjkStudentSearchQuery {
  search?: string;
  kodeCabang?: string;
  limit?: number;
}

export interface LjkStudentOption {
  id: string;
  namaLengkap: string;
  nisn: string;
  kelasId: string | null;
  kelasName: string | null;
  tingkat: string | null;
  cabangName: string | null;
  kodeCabang: string | null;
}

/**
 * Membangun Prisma `where` clause untuk pencarian siswa manual pada LJK
 * dengan penegakan scope tenant yang ketat.
 */
export function buildLjkStudentWhereClause(
  query: LjkStudentSearchQuery,
  user?: LjkScopeUser | null,
): Record<string, unknown> {
  const andConditions: Record<string, unknown>[] = [
    { statusPool: 'AKTIF_CABANG' },
    { jenisSiswa: 'MUADALAH' },
  ];

  const scope = user?.scope;
  if (scope === 'CABANG' || scope === 'WALI_KELAS' || scope === 'GURU') {
    andConditions.push({ cabangId: user?.cabangId || '__UNAUTHORIZED__' });
  } else if (scope === 'WILAYAH') {
    andConditions.push({ wilayahId: user?.wilayahId || '__UNAUTHORIZED__' });
    if (query.kodeCabang?.trim()) {
      andConditions.push({ cabang: { kode: query.kodeCabang.trim() } });
    }
  } else if (scope === 'GLOBAL' || scope === 'AUDITOR') {
    if (query.kodeCabang?.trim()) {
      andConditions.push({ cabang: { kode: query.kodeCabang.trim() } });
    }
  } else {
    andConditions.push({ id: '__UNAUTHORIZED__' });
  }

  if (query.search?.trim()) {
    const q = query.search.trim();
    andConditions.push({
      OR: [
        { biodata: { fullName: { contains: q, mode: 'insensitive' } } },
        { biodata: { nisn: { contains: q } } },
        { siswaFormal: { nisn: { contains: q } } },
      ],
    });
  }

  return { AND: andConditions };
}

export function buildLjkWhereClause(
  query: LjkFilterQuery,
  user?: LjkScopeUser | null,
): Record<string, unknown> {
  const andConditions: Record<string, unknown>[] = [];

  const isCabangLocked =
    (user?.scope === 'CABANG' || user?.scope === 'WALI_KELAS') && Boolean(user.cabangId);
  const isWilayahLocked = user?.scope === 'WILAYAH' && Boolean(user.wilayahId);

  if (isCabangLocked && user?.cabangId) {
    andConditions.push({ cabangId: user.cabangId });
  } else if (isWilayahLocked && user?.wilayahId) {
    andConditions.push({ cabang: { wilayahId: user.wilayahId } });
    if (query.cabangId) {
      andConditions.push({ cabangId: query.cabangId });
    }
    if (query.kodeCabang) {
      andConditions.push({ kodeCabang: query.kodeCabang });
    }
  } else {
    if (query.wilayahId) {
      andConditions.push({ cabang: { wilayahId: query.wilayahId } });
    }
    if (query.cabangId) {
      andConditions.push({ cabangId: query.cabangId });
    }
    if (query.kodeCabang) {
      andConditions.push({ kodeCabang: query.kodeCabang });
    }
  }

  if (query.mapel) {
    andConditions.push({ mapel: { contains: query.mapel.trim(), mode: 'insensitive' } });
  }
  if (query.mataPelajaranId) {
    andConditions.push({ mataPelajaranId: query.mataPelajaranId });
  }
  if (query.kelas) {
    andConditions.push(buildKelasWhereClause(query.kelas));
  }
  if (query.kelasId) {
    andConditions.push({ kelasId: query.kelasId });
  }
  if (query.semester) {
    andConditions.push({ semester: { equals: query.semester.trim(), mode: 'insensitive' } });
  }
  if (
    query.tipeUjian === 'TRY_OUT' ||
    query.tipeUjian === 'UJIAN_ASLI' ||
    query.tipeUjian === 'REMEDIAL'
  ) {
    andConditions.push({ tipeUjian: query.tipeUjian });
  }
  if (query.questionBankId) {
    andConditions.push({ questionBankId: query.questionBankId });
  }
  if (query.nisn) {
    andConditions.push({ nisn: { contains: query.nisn.trim() } });
  }

  if (query.search?.trim()) {
    const q = query.search.trim();
    andConditions.push({
      OR: [
        { nisn: { contains: q, mode: 'insensitive' } },
        { kodeCabang: { contains: q, mode: 'insensitive' } },
        { mapel: { contains: q, mode: 'insensitive' } },
        { cabang: { name: { contains: q, mode: 'insensitive' } } },
        { student: { biodata: { fullName: { contains: q, mode: 'insensitive' } } } },
      ],
    });
  }

  return andConditions.length > 0 ? { AND: andConditions } : {};
}

export function computeLjkSummary(
  rows: { skor: number | null }[],
  availableMapels: string[],
): LjkSummaryResult {
  const totalLjk = rows.length;
  const validScores = rows
    .map((r) => r.skor)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));

  if (validScores.length === 0) {
    return {
      totalLjk,
      avgSkor: 0,
      maxSkor: 0,
      minSkor: 0,
      tuntasCount: 0,
      tuntasPct: 0,
      availableMapels,
    };
  }

  const sum = validScores.reduce((acc, v) => acc + v, 0);
  const maxSkor = Math.max(...validScores);
  const minSkor = Math.min(...validScores);
  const tuntasCount = validScores.filter((s) => s >= KKM_SKOR).length;

  return {
    totalLjk,
    avgSkor: Number((sum / validScores.length).toFixed(1)),
    maxSkor: Number(maxSkor.toFixed(1)),
    minSkor: Number(minSkor.toFixed(1)),
    tuntasCount,
    tuntasPct: Number(((tuntasCount / validScores.length) * 100).toFixed(1)),
    availableMapels,
  };
}

export function computeLjkAnalytics(
  rows: { skor: number | null; jawaban: unknown; totalSoal?: number | null }[],
  answerKey: Record<string, string>,
  meta: { mapel?: string; kelas?: string; semester?: string },
): LjkAnalyticsResult {
  const totalSiswa = rows.length;
  const validScores = rows
    .map((r) => r.skor)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));

  const avgSkor =
    validScores.length > 0
      ? Number((validScores.reduce((a, b) => a + b, 0) / validScores.length).toFixed(1))
      : 0;
  const maxSkor = validScores.length > 0 ? Number(Math.max(...validScores).toFixed(1)) : 0;
  const minSkor = validScores.length > 0 ? Number(Math.min(...validScores).toFixed(1)) : 0;
  const kelulusanPct =
    validScores.length > 0
      ? Number(
          ((validScores.filter((s) => s >= KKM_SKOR).length / validScores.length) * 100).toFixed(1),
        )
      : 0;

  // Distribusi skor per 10 poin: 0-9, 10-19, ..., 90-100
  const buckets = [
    { range: '0–9', min: 0, max: 9.999, count: 0 },
    { range: '10–19', min: 10, max: 19.999, count: 0 },
    { range: '20–29', min: 20, max: 29.999, count: 0 },
    { range: '30–39', min: 30, max: 39.999, count: 0 },
    { range: '40–49', min: 40, max: 49.999, count: 0 },
    { range: '50–59', min: 50, max: 59.999, count: 0 },
    { range: '60–69', min: 60, max: 69.999, count: 0 },
    { range: '70–79', min: 70, max: 79.999, count: 0 },
    { range: '80–89', min: 80, max: 89.999, count: 0 },
    { range: '90–100', min: 90, max: 100, count: 0 },
  ];

  for (const s of validScores) {
    const clamped = Math.max(0, Math.min(100, s));
    const idx = clamped >= 90 ? 9 : Math.floor(clamped / 10);
    buckets[idx].count += 1;
  }

  const maxSoal = rows.reduce((max, r) => Math.max(max, r.totalSoal || 25), 0) || 25;
  const keyCount = Object.keys(answerKey).length;
  const hasAnswerKey = keyCount > 0;
  const totalQuestions = hasAnswerKey ? Math.max(keyCount, Math.min(maxSoal, 25)) : Math.min(maxSoal, 25);

  const perSoal: PerSoalAnalyticsItem[] = [];
  for (let nomor = 1; nomor <= totalQuestions; nomor++) {
    const qKey = nomor.toString();
    const kunci = answerKey[qKey] ? answerKey[qKey].toUpperCase().trim() : null;
    let benar = 0;
    let salah = 0;
    let kosong = 0;
    const distribusiPilihan: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };

    for (const row of rows) {
      const jawabanObj =
        row.jawaban && typeof row.jawaban === 'object'
          ? (row.jawaban as Record<string, unknown>)
          : {};
      const rawAns = jawabanObj[qKey];
      const ans = typeof rawAns === 'string' ? rawAns.toUpperCase().trim() : '';

      if (!ans) {
        kosong += 1;
      } else {
        if (ans === 'A' || ans === 'B' || ans === 'C' || ans === 'D') {
          distribusiPilihan[ans] += 1;
        }
        if (kunci) {
          if (ans === kunci) benar += 1;
          else salah += 1;
        }
      }
    }

    const denom = totalSiswa || 1;
    const pctBenar = kunci ? Number(((benar / denom) * 100).toFixed(1)) : 0;
    const pctSalah = kunci ? Number(((salah / denom) * 100).toFixed(1)) : 0;
    const pctKosong = Number(((kosong / denom) * 100).toFixed(1));
    const difficulty = kunci ? Number((benar / denom).toFixed(2)) : null;

    let label: PerSoalAnalyticsItem['label'] = 'TIDAK_ADA_KUNCI';
    if (kunci) {
      if (pctBenar >= 80) label = 'MUDAH';
      else if (pctBenar >= 60) label = 'SEDANG';
      else if (pctBenar >= 40) label = 'AGAK_SULIT';
      else label = 'SULIT';
    }

    perSoal.push({
      nomor,
      kunciJawaban: kunci,
      benar,
      salah,
      kosong,
      pctBenar,
      pctSalah,
      pctKosong,
      distribusiPilihan,
      difficulty,
      label,
    });
  }

  const keyedSoal = perSoal.filter((s) => s.kunciJawaban !== null);
  const soalTersulit = [...keyedSoal]
    .sort((a, b) => a.pctBenar - b.pctBenar)
    .slice(0, 5)
    .map((s) => ({ nomor: s.nomor, pctBenar: s.pctBenar, label: s.label }));
  const soalTermudah = [...keyedSoal]
    .sort((a, b) => b.pctBenar - a.pctBenar)
    .slice(0, 5)
    .map((s) => ({ nomor: s.nomor, pctBenar: s.pctBenar, label: s.label }));

  return {
    totalSiswa,
    avgSkor,
    maxSkor,
    minSkor,
    kelulusanPct,
    hasAnswerKey,
    mapel: meta.mapel || '',
    kelas: meta.kelas || '',
    semester: meta.semester || '',
    skorDistribution: buckets.map(({ range, count }) => ({ range, count })),
    perSoal,
    soalTersulit,
    soalTermudah,
  };
}
