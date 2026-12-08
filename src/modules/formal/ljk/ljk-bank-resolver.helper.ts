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
  tipeUjian: 'TRY_OUT' | 'UJIAN_ASLI';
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
 * 4. Fallback mapel pesantren/muadalah lintas jenjang (misal: gradeLevel = "HAZIRLIK..., IBTIDAI, IHZARI"):
 *    HANYA dipakai jika tepat ada 1 bank soal dirilis untuk subject tersebut yang tidak terikat
 *    ke tingkat formal berbeda. Jika >1 kandidat (misal Nahwu IBTIDAI vs IHZARI), kembalikan null
 *    agar user memilih manual daripada menebak kunci yang salah.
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

  if (eligible.length === 1) {
    return eligible[0];
  }

  return null;
}
