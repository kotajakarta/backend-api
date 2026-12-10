export interface QuestionBankCandidate {
  id: string;
  title: string;
  subject: string;
  gradeLevel: string;
  semester?: string | null;
  academicYear?: string | null;
  isOfficial?: boolean;
  isReleasedToCabang?: boolean;
  isTryoutReleasedToCabang?: boolean;
  totalExamQuestions?: number | null;
  totalTryoutQuestions?: number | null;
  questions?: Array<{
    orderIndex: number;
    isExam?: boolean;
    isTryout?: boolean;
    answerKey?: string | null;
    options?: Array<{ label: string; isCorrect: boolean }>;
  }>;
}

export interface ResolveQuestionBankParams {
  subjectName: string;
  kelasRaw?: string | null;
  grupDaimi?: string | null;
  tipeUjian: 'TRY_OUT' | 'UJIAN_ASLI' | 'REMEDIAL';
  semester?: string | null;
  tahunAjaran?: string | null;
}

interface QuestionBankPrismaDelegate {
  questionBank: {
    findFirst: (args: any) => Promise<any>;
    findMany: (args: any) => Promise<any[]>;
  };
}

const QUESTION_BANK_INCLUDE = {
  questions: {
    orderBy: { orderIndex: 'asc' as const },
    include: { options: true },
  },
};

const BANK_ORDER_BY = [
  { isOfficial: 'desc' as const },
  { isReleasedToCabang: 'desc' as const },
  { updatedAt: 'desc' as const },
];

/**
 * Menormalisasi nama grup pesantren/daimi (termasuk aksara Turki seperti İ/ı/Ü/Ö/Ş/Ç/Ğ)
 * agar pencocokan antara `Student.dataDaimi.grup` dan `QuestionBank.gradeLevel` konsisten.
 */
export function normalizeGrupToken(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .trim()
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'I')
    .replace(/i/g, 'I')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'U')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'O')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 'S')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'C')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'G')
    .toUpperCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Mengecek apakah `gradeLevel` bank soal (bisa 1 grup seperti "IBTIDAI" atau daftar
 * dipisah koma seperti "HAZIRLIK LISE, IBTIDAI, IHZARI") cocok dengan `grupDaimi` siswa.
 */
export function matchesGrupDaimi(
  gradeLevel: string | null | undefined,
  grupDaimi: string | null | undefined,
): boolean {
  const target = normalizeGrupToken(grupDaimi);
  if (!gradeLevel || !target) return false;

  const tokens = gradeLevel
    .split(/[,;|]/)
    .map((part) => normalizeGrupToken(part))
    .filter(Boolean);

  if (tokens.length === 0) return false;

  return tokens.some(
    (token) =>
      token === target ||
      target.startsWith(`${token} `) ||
      target.startsWith(`${token}-`),
  );
}

/**
 * Mengembalikan true jika `gradeLevel` bank soal menyebut tingkat formal spesifik (7–12)
 * yang berbeda dengan `targetGradeNum` dari LJK, agar mapel formal antar-kelas tidak pernah tertukar.
 */
export function hasNonMatchingFormalGrade(
  gradeLevel: string | null | undefined,
  targetGradeNum: string,
): boolean {
  if (!gradeLevel || !targetGradeNum) return false;
  const matches = [...gradeLevel.matchAll(/\b(?:kelas\s*)?(7|8|9|10|11|12)\b/gi)];
  if (matches.length === 0) return false;
  const gradesInBank = new Set(matches.map((m) => m[1]));
  return !gradesInBank.has(targetGradeNum);
}

/**
 * Mencari QuestionBank yang paling akurat untuk hasil scan OMR secara bertingkat:
 * 1. Exact grade + (isOfficial | isReleasedToCabang) + semester/academicYear + punya soal paket.
 * 2. Exact grade + (isOfficial | isReleasedToCabang) + punya soal paket (lintas periode).
 * 3. Exact grade + punya soal paket (termasuk draft jika belum rilis).
 * 4. Fallback mapel pesantren/muadalah lintas jenjang (misal: gradeLevel = "IBTIDAI", "IHZARI", atau daftar koma):
 *    - Jika `grupDaimi` siswa diketahui (dari NISN → DataDaimi/GrupDaimi), filter kandidat yang cocok
 *      dengan `grupDaimi` tersebut (utamakan yang periodenya cocok).
 *    - Jika `grupDaimi` tidak diketahui atau tidak ada kandidat yang cocok, hanya kembalikan jika tepat
 *      ada 1 bank soal dirilis untuk subject tersebut yang tidak terikat ke tingkat formal berbeda.
 *      Jika >1 kandidat (misal Nahwu IBTIDAI vs IHZARI tanpa grup siswa), kembalikan null agar user memilih manual.
 */
export async function resolveQuestionBankForScan(
  prisma: QuestionBankPrismaDelegate,
  params: ResolveQuestionBankParams,
): Promise<QuestionBankCandidate | null> {
  const subjectName = params.subjectName?.trim();
  if (!subjectName) return null;

  const cleanGradeNum = (params.kelasRaw || '').replace(/\D/g, '');
  const exactGradeClause = cleanGradeNum
    ? {
        OR: [
          { gradeLevel: { equals: `Kelas ${cleanGradeNum}`, mode: 'insensitive' as const } },
          { gradeLevel: { equals: cleanGradeNum, mode: 'insensitive' as const } },
        ],
      }
    : null;

  const questionCountClause =
    params.tipeUjian === 'TRY_OUT'
      ? { totalTryoutQuestions: { gt: 0 } }
      : { totalExamQuestions: { gt: 0 } };

  const releaseClause =
    params.tipeUjian === 'TRY_OUT'
      ? {
          OR: [
            { isOfficial: true },
            { isTryoutReleasedToCabang: true },
            { isReleasedToCabang: true },
          ],
        }
      : {
          OR: [{ isOfficial: true }, { isReleasedToCabang: true }],
        };

  // Tier 1: Exact grade + dirilis/resmi + periode cocok
  if (exactGradeClause && (params.semester || params.tahunAjaran)) {
    const bank = await prisma.questionBank.findFirst({
      where: {
        AND: [
          { subject: { contains: subjectName, mode: 'insensitive' as const } },
          exactGradeClause,
          releaseClause,
          questionCountClause,
          ...(params.semester ? [{ semester: params.semester }] : []),
          ...(params.tahunAjaran ? [{ academicYear: params.tahunAjaran }] : []),
        ],
      },
      orderBy: BANK_ORDER_BY,
      include: QUESTION_BANK_INCLUDE,
    });
    if (bank) return bank as QuestionBankCandidate;
  }

  // Tier 2: Exact grade + dirilis/resmi (tanpa kunci periode ketat)
  if (exactGradeClause) {
    const bank = await prisma.questionBank.findFirst({
      where: {
        AND: [
          { subject: { contains: subjectName, mode: 'insensitive' as const } },
          exactGradeClause,
          releaseClause,
          questionCountClause,
        ],
      },
      orderBy: BANK_ORDER_BY,
      include: QUESTION_BANK_INCLUDE,
    });
    if (bank) return bank as QuestionBankCandidate;

    // Tier 3: Exact grade + punya soal paket (mis. Admin Pusat mengetes naskah sebelum rilis)
    const draftBank = await prisma.questionBank.findFirst({
      where: {
        AND: [
          { subject: { contains: subjectName, mode: 'insensitive' as const } },
          exactGradeClause,
          questionCountClause,
        ],
      },
      orderBy: BANK_ORDER_BY,
      include: QUESTION_BANK_INCLUDE,
    });
    if (draftBank) return draftBank as QuestionBankCandidate;
  }

  // Tier 4: Fallback mapel lintas jenjang / pesantren (non-numeric gradeLevel)
  const candidates = (await prisma.questionBank.findMany({
    where: {
      AND: [
        { subject: { contains: subjectName, mode: 'insensitive' as const } },
        releaseClause,
        questionCountClause,
      ],
    },
    orderBy: BANK_ORDER_BY,
    include: QUESTION_BANK_INCLUDE,
    take: 10,
  })) as QuestionBankCandidate[];

  const eligible = candidates.filter(
    (b) => !hasNonMatchingFormalGrade(b.gradeLevel, cleanGradeNum),
  );

  if (params.grupDaimi) {
    const grupMatched = eligible.filter((b) =>
      matchesGrupDaimi(b.gradeLevel, params.grupDaimi),
    );
    if (grupMatched.length > 0) {
      if (params.semester || params.tahunAjaran) {
        const periodMatched = grupMatched.filter((b) => {
          const semOk =
            !params.semester ||
            (b.semester ?? '').toUpperCase() === params.semester.toUpperCase();
          const yearOk =
            !params.tahunAjaran || b.academicYear === params.tahunAjaran;
          return semOk && yearOk;
        });
        if (periodMatched.length > 0) {
          return periodMatched[0];
        }
      }
      return grupMatched[0];
    }
  }

  if (eligible.length === 1) {
    return eligible[0];
  }

  return null;
}
