import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveQuestionBankForScan,
  hasNonMatchingFormalGrade,
  matchesGrupDaimi,
  type QuestionBankCandidate,
} from './ljk-bank-resolver.helper.js';

function createMockPrisma(banks: QuestionBankCandidate[]) {
  const matchesSubject = (bank: QuestionBankCandidate, subjectContains?: string) => {
    if (!subjectContains) return true;
    return bank.subject.toLowerCase().includes(subjectContains.toLowerCase());
  };

  const matchesGradeOr = (bank: QuestionBankCandidate, orClauses?: Array<{ gradeLevel?: { equals?: string } }>) => {
    if (!orClauses) return true;
    return orClauses.some((clause) => {
      const target = clause.gradeLevel?.equals;
      if (!target) return false;
      return bank.gradeLevel.toLowerCase() === target.toLowerCase();
    });
  };

  const matchesRelease = (bank: QuestionBankCandidate, releaseOr?: Array<Record<string, unknown>>) => {
    if (!releaseOr) return true;
    return releaseOr.some((cond) => {
      if (cond.isOfficial === true && bank.isOfficial) return true;
      if (cond.isReleasedToCabang === true && bank.isReleasedToCabang) return true;
      if (cond.isTryoutReleasedToCabang === true && bank.isTryoutReleasedToCabang) return true;
      return false;
    });
  };

  const filterBanks = (where: Record<string, unknown>) => {
    const andList = (where.AND as Array<Record<string, unknown>> | undefined) ?? [];
    const allConditions: Array<Record<string, unknown>> = [where, ...andList];

    return banks.filter((bank) => {
      for (const cond of allConditions) {
        const subj = cond.subject as { contains?: string } | undefined;
        if (subj?.contains && !matchesSubject(bank, subj.contains)) return false;

        if (cond.semester && bank.semester !== cond.semester) return false;
        if (cond.academicYear && bank.academicYear !== cond.academicYear) return false;
        if (cond.isOfficial === true && !bank.isOfficial) return false;

        const totalExam = cond.totalExamQuestions as { gt?: number } | undefined;
        if (totalExam?.gt !== undefined && (bank.totalExamQuestions ?? 0) <= totalExam.gt) return false;

        const totalTryout = cond.totalTryoutQuestions as { gt?: number } | undefined;
        if (totalTryout?.gt !== undefined && (bank.totalTryoutQuestions ?? 0) <= totalTryout.gt) return false;

        const orList = cond.OR as Array<Record<string, unknown>> | undefined;
        if (orList && orList.length > 0) {
          const isGradeOr = orList.some((c) => 'gradeLevel' in c);
          if (isGradeOr) {
            if (!matchesGradeOr(bank, orList as Array<{ gradeLevel?: { equals?: string } }>)) return false;
          } else {
            if (!matchesRelease(bank, orList)) return false;
          }
        }
      }
      return true;
    });
  };

  return {
    questionBank: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const res = filterBanks(where);
        return res[0] ?? null;
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        return filterBanks(where);
      },
    },
  };
}

const sampleBanks: QuestionBankCandidate[] = [
  {
    id: 'bank-ipa-9-draft',
    title: 'IPA 9 Draft',
    subject: 'IPA Sains',
    gradeLevel: 'Kelas 9',
    semester: 'GANJIL',
    academicYear: '2026/2027',
    isOfficial: false,
    isReleasedToCabang: false,
    isTryoutReleasedToCabang: false,
    totalExamQuestions: 0,
    totalTryoutQuestions: 0,
    questions: [],
  },
  {
    id: 'bank-ipa-9-released',
    title: 'IPA 9 UJIAN MUADALAH',
    subject: 'IPA Sains',
    gradeLevel: 'Kelas 9',
    semester: 'GANJIL',
    academicYear: '2026/2027',
    isOfficial: false,
    isReleasedToCabang: true,
    isTryoutReleasedToCabang: false,
    totalExamQuestions: 25,
    totalTryoutQuestions: 25,
    questions: [],
  },
  {
    id: 'bank-tajwid-all',
    title: 'TAJWID UJIAN MUADALAH',
    subject: 'Al Quran Al Karim - Tahsin/Tajwid/Talim',
    gradeLevel: 'HAZIRLIK LISE, HAZIRLIK ORTAOKUL, HAFIZLIK, PRA TEDRIS, IBTIDAI, IHZARI',
    semester: 'GANJIL',
    academicYear: '2026/2027',
    isOfficial: false,
    isReleasedToCabang: true,
    isTryoutReleasedToCabang: false,
    totalExamQuestions: 25,
    totalTryoutQuestions: 0,
    questions: [],
  },
  {
    id: 'bank-mtk-10',
    title: 'MTK 10 UJIAN MUADALAH',
    subject: 'Matematika',
    gradeLevel: 'Kelas 10',
    semester: 'GANJIL',
    academicYear: '2026/2027',
    isOfficial: false,
    isReleasedToCabang: true,
    isTryoutReleasedToCabang: false,
    totalExamQuestions: 25,
    totalTryoutQuestions: 25,
    questions: [],
  },
  {
    id: 'bank-nahwu-ibtidai',
    title: 'SARF NAHWU IBTIDAI',
    subject: 'Sastra Arab - Nahwu/Sharf',
    gradeLevel: 'IBTIDAI',
    semester: 'GANJIL',
    academicYear: '2026/2027',
    isOfficial: false,
    isReleasedToCabang: true,
    isTryoutReleasedToCabang: false,
    totalExamQuestions: 25,
    totalTryoutQuestions: 0,
    questions: [],
  },
  {
    id: 'bank-nahwu-ihzari',
    title: 'SARF NAHWU IHZARI',
    subject: 'Sastra Arab - Nahwu/Sharf',
    gradeLevel: 'IHZARI',
    semester: 'GANJIL',
    academicYear: '2026/2027',
    isOfficial: false,
    isReleasedToCabang: true,
    isTryoutReleasedToCabang: false,
    totalExamQuestions: 25,
    totalTryoutQuestions: 0,
    questions: [],
  },
];

describe('ljk-bank-resolver.helper', () => {
  it('resolves released formal bank even when isOfficial is false', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bank = await resolveQuestionBankForScan(prisma, {
      subjectName: 'IPA Sains',
      kelasRaw: '9',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bank?.id, 'bank-ipa-9-released');
  });

  it('resolves single cross-grade pesantren/muadalah bank when LJK has formal numeric grade', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bank = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Al Quran Al Karim - Tahsin/Tajwid/Talim',
      kelasRaw: '7',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bank?.id, 'bank-tajwid-all');
  });

  it('does NOT cross-match a formal grade bank to a different formal grade', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bank = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Matematika',
      kelasRaw: '7',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bank, null);
  });

  it('returns null when multiple pesantren banks exist for the same subject without grupDaimi (avoid guessing)', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bank = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Sastra Arab - Nahwu/Sharf',
      kelasRaw: '8',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bank, null);
  });

  it('resolves Nahwu/Sharf to IBTIDAI bank when student grupDaimi is IBTIDAI', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bank = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Sastra Arab - Nahwu/Sharf',
      kelasRaw: '8',
      grupDaimi: 'IBTIDAI',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bank?.id, 'bank-nahwu-ibtidai');
  });

  it('resolves Nahwu/Sharf to IHZARI bank when student grupDaimi is IHZARI', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bank = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Sastra Arab - Nahwu/Sharf',
      kelasRaw: '8',
      grupDaimi: 'IHZARI',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bank?.id, 'bank-nahwu-ihzari');
  });

  it('handles Turkish characters and group suffixes when matching grupDaimi', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bankIbtidai = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Sastra Arab - Nahwu/Sharf',
      kelasRaw: '7',
      grupDaimi: 'İbtidai 1',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });
    const bankIhzari = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Sastra Arab - Nahwu/Sharf',
      kelasRaw: '9',
      grupDaimi: 'İhzari Putra',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bankIbtidai?.id, 'bank-nahwu-ibtidai');
    assert.equal(bankIhzari?.id, 'bank-nahwu-ihzari');
  });

  it('returns null when student grupDaimi does not match any of multiple candidates', async () => {
    const prisma = createMockPrisma(sampleBanks);
    const bank = await resolveQuestionBankForScan(prisma, {
      subjectName: 'Sastra Arab - Nahwu/Sharf',
      kelasRaw: '8',
      grupDaimi: 'HAFIZLIK',
      tipeUjian: 'UJIAN_ASLI',
      semester: 'GANJIL',
      tahunAjaran: '2026/2027',
    });

    assert.equal(bank, null);
  });

  it('matchesGrupDaimi handles single group, comma-separated list, and Turkish characters', () => {
    assert.equal(matchesGrupDaimi('IBTIDAI', 'ibtidai'), true);
    assert.equal(matchesGrupDaimi('IBTIDAI', 'İBTİDAİ 2'), true);
    assert.equal(matchesGrupDaimi('IHZARI', 'IBTIDAI'), false);
    assert.equal(
      matchesGrupDaimi('HAZIRLIK LISE, HAZIRLIK ORTAOKUL, HAFIZLIK, PRA TEDRIS, IBTIDAI, IHZARI', 'IHZARI'),
      true,
    );
    assert.equal(matchesGrupDaimi('Kelas 7', 'IBTIDAI'), false);
  });

  it('hasNonMatchingFormalGrade correctly distinguishes formal grades from pesantren levels', () => {
    assert.equal(hasNonMatchingFormalGrade('Kelas 10', '7'), true);
    assert.equal(hasNonMatchingFormalGrade('Kelas 7', '7'), false);
    assert.equal(
      hasNonMatchingFormalGrade('HAZIRLIK LISE, HAZIRLIK ORTAOKUL, HAFIZLIK', '7'),
      false,
    );
  });
});
