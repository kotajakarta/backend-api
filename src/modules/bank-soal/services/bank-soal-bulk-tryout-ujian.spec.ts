/**
 * Run with:
 *   cd backend-api && npx tsx --test src/modules/bank-soal/services/bank-soal-bulk-tryout-ujian.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { AssignmentStatus, QuestionType } from '@prisma/client';
import { BankSoalService } from './bank-soal.service.js';

const ADMIN = { scope: 'GLOBAL', id: 'admin-1', activeRole: { code: 'SUPERADMIN' } };
const CABANG = { scope: 'CABANG', id: 'user-cabang-1', cabangId: 'cabang-1' };

function createMockService(overrides: Record<string, any> = {}) {
  const calls: Record<string, any[]> = {
    questionBankFindMany: [],
    questionBankUpdate: [],
    questionBankUpdateMany: [],
    questionItemUpdateMany: [],
  };

  const banks = overrides.banks ?? [
    {
      id: 'bank-1',
      title: 'Matematika Kelas 7',
      subject: 'Matematika',
      gradeLevel: 'Kelas 7',
      academicYear: '2026/2027',
      isOfficial: true,
      cabangId: null,
      teacherId: 'admin-1',
      totalTryoutQuestions: 0,
      totalExamQuestions: 0,
      isReleasedToCabang: false,
      isTryoutReleasedToCabang: false,
      questions: [
        { id: 'q1', type: QuestionType.MCQ_4, isTryout: false, isExam: false },
        { id: 'q2', type: QuestionType.MCQ_4, isTryout: false, isExam: false },
        { id: 'q3', type: QuestionType.MCQ_5, isTryout: false, isExam: false },
      ],
    },
    {
      id: 'bank-2',
      title: 'IPA Kelas 7 (Kosong)',
      subject: 'IPA',
      gradeLevel: 'Kelas 7',
      academicYear: '2026-2027',
      isOfficial: true,
      cabangId: null,
      teacherId: 'admin-1',
      totalTryoutQuestions: 0,
      totalExamQuestions: 0,
      isReleasedToCabang: false,
      isTryoutReleasedToCabang: false,
      questions: [],
    },
  ];

  const tx = {
    questionItem: {
      updateMany: async (args: any) => {
        calls.questionItemUpdateMany.push(args);
        return { count: 0 };
      },
    },
    questionBank: {
      update: async (args: any) => {
        calls.questionBankUpdate.push(args);
        return args;
      },
      updateMany: async (args: any) => {
        calls.questionBankUpdateMany.push(args);
        return { count: 1 };
      },
    },
  };

  const prisma = {
    pengaturanAkademik: {
      findFirst: async () => overrides.pengaturan ?? { tahunAjaran: '2026/2027', semesterAktif: 'Ganjil' },
    },
    questionBank: {
      findMany: async (args: any) => {
        calls.questionBankFindMany.push(args);
        return banks;
      },
      count: async () => banks.length,
      findUnique: async () => overrides.detailBank ?? banks[0],
      updateMany: async (args: any) => {
        calls.questionBankUpdateMany.push(args);
        return { count: overrides.releaseCount ?? 2 };
      },
    },
    $transaction: async (fn: (t: typeof tx) => Promise<any>) => fn(tx),
  };

  const service = new BankSoalService(prisma as any, {} as any);
  return { service, calls };
}

describe('BankSoalService — Bulk TryOut & Ujian Asli', () => {
  it('menolak bulkRandomizeQuestions jika bukan Admin Pusat', async () => {
    const { service } = createMockService();
    await assert.rejects(
      () => service.bulkRandomizeQuestions('TRYOUT', 25, CABANG),
      ForbiddenException,
    );
  });

  it('bulkRandomizeQuestions TRYOUT hanya memproses bank berstatus DISETUJUI dengan soal PG di TA aktif', async () => {
    const { service, calls } = createMockService();
    const res = await service.bulkRandomizeQuestions('TRYOUT', 2, ADMIN);

    assert.equal(res.academicYear, '2026/2027');
    assert.equal(res.mode, 'TRYOUT');
    assert.equal(res.processedCount, 1);
    assert.equal(res.skippedCount, 1);
    assert.deepEqual(calls.questionBankFindMany[0].where.assignment, {
      status: AssignmentStatus.DISETUJUI,
    });
    assert.equal(calls.questionBankUpdate.length, 1);
    assert.equal(calls.questionBankUpdate[0].data.totalTryoutQuestions, 2);
  });

  it('bulkRandomizeQuestions melewati bank soal yang sudah memiliki naskah (tidak mengacak ulang)', async () => {
    const banks = [
      {
        id: 'bank-sudah-ada',
        title: 'Bahasa Arab Kelas 7',
        academicYear: '2026/2027',
        totalTryoutQuestions: 25,
        totalExamQuestions: 0,
        questions: [
          { id: 'q1', type: QuestionType.MCQ_4, isTryout: true, isExam: false },
          { id: 'q2', type: QuestionType.MCQ_4, isTryout: false, isExam: false },
        ],
      },
      {
        id: 'bank-baru',
        title: 'Fiqih Kelas 7',
        academicYear: '2026/2027',
        totalTryoutQuestions: 0,
        totalExamQuestions: 0,
        questions: [
          { id: 'q3', type: QuestionType.MCQ_4, isTryout: false, isExam: false },
          { id: 'q4', type: QuestionType.MCQ_4, isTryout: false, isExam: false },
        ],
      },
    ];
    const { service, calls } = createMockService({ banks });
    const res = await service.bulkRandomizeQuestions('TRYOUT', 2, ADMIN);

    assert.equal(res.processedCount, 1);
    assert.equal(res.alreadyGeneratedCount, 1);
    assert.equal(calls.questionBankUpdate.length, 1);
    assert.equal(calls.questionBankUpdate[0].where.id, 'bank-baru');
  });

  it('bulkRandomizeQuestions RESET mengosongkan TryOut dan Ujian Asli beserta status rilisnya', async () => {
    const { service, calls } = createMockService();
    const res = await service.bulkRandomizeQuestions('RESET', 25, ADMIN);

    assert.equal(res.mode, 'RESET');
    assert.equal(calls.questionItemUpdateMany.length, 1);
    assert.deepEqual(calls.questionItemUpdateMany[0].data, { isTryout: false, isExam: false });
    assert.equal(calls.questionBankUpdateMany.length, 1);
    assert.equal(calls.questionBankUpdateMany[0].data.totalTryoutQuestions, 0);
    assert.equal(calls.questionBankUpdateMany[0].data.totalExamQuestions, 0);
    assert.equal(calls.questionBankUpdateMany[0].data.isReleasedToCabang, false);
    assert.equal(calls.questionBankUpdateMany[0].data.isTryoutReleasedToCabang, false);
  });

  it('bulkReleaseToCabang TRYOUT hanya merilis paket TryOut dan tidak menyentuh isReleasedToCabang', async () => {
    const { service, calls } = createMockService({ releaseCount: 3 });
    const res = await service.bulkReleaseToCabang('TRYOUT', ADMIN);

    assert.equal(res.packageType, 'TRYOUT');
    assert.equal(res.releasedCount, 3);
    assert.equal(calls.questionBankUpdateMany.length, 1);
    assert.equal(calls.questionBankUpdateMany[0].data.isTryoutReleasedToCabang, true);
    assert.equal(calls.questionBankUpdateMany[0].data.isReleasedToCabang, undefined);
  });

  it('bulkReleaseToCabang EXAM hanya merilis paket Ujian Asli dan tidak menyentuh isTryoutReleasedToCabang', async () => {
    const { service, calls } = createMockService({ releaseCount: 4 });
    const res = await service.bulkReleaseToCabang('EXAM', ADMIN);

    assert.equal(res.packageType, 'EXAM');
    assert.equal(res.releasedCount, 4);
    assert.equal(calls.questionBankUpdateMany.length, 1);
    assert.equal(calls.questionBankUpdateMany[0].data.isReleasedToCabang, true);
    assert.equal(calls.questionBankUpdateMany[0].data.isTryoutReleasedToCabang, undefined);
  });

  it('getQuestionBankDetail mengizinkan CABANG membaca naskah pusat yang sudah dirilis TryOut dan menyembunyikan Exam yang belum dirilis', async () => {
    const detailBank = {
      id: 'bank-pusat-1',
      title: 'Fiqih Kelas 7',
      cabangId: null,
      teacherId: 'admin-1',
      isTryoutReleasedToCabang: true,
      isReleasedToCabang: false,
      totalTryoutQuestions: 2,
      totalExamQuestions: 2,
      assignment: { targetExamMcqCount: 2 },
      questions: [
        { id: 'q1', isTryout: true, isExam: true },
        { id: 'q2', isTryout: true, isExam: false },
      ],
    };
    const { service } = createMockService({ detailBank });
    const result = await service.getQuestionBankDetail('bank-pusat-1', CABANG);

    assert.equal(result.totalTryoutQuestions, 2);
    assert.equal(result.totalExamQuestions, 0);
    assert.equal(result.questions[0].isTryout, true);
    assert.equal(result.questions[0].isExam, false);
  });

  it('getQuestionBanks (Koleksi Bank Soal) menyertakan bank dirilis, resmi, dan DISETUJUI untuk akun CABANG', async () => {
    const { service, calls } = createMockService();
    await service.getQuestionBanks(CABANG, { page: 1, limit: 12 });

    const whereAnd = calls.questionBankFindMany[0]?.where?.AND ?? [];
    const scopeClause = whereAnd.find((c: any) => Array.isArray(c.OR));
    assert.ok(scopeClause, 'Harus ada klausa OR untuk isolasi scope CABANG');
    assert.ok(scopeClause.OR.some((c: any) => c.isReleasedToCabang === true));
    assert.ok(scopeClause.OR.some((c: any) => c.isTryoutReleasedToCabang === true));
    assert.ok(scopeClause.OR.some((c: any) => c.isOfficial === true));
    assert.ok(scopeClause.OR.some((c: any) => c.assignment?.status === AssignmentStatus.DISETUJUI));
  });

  it('getQuestionBankDetail mengizinkan CABANG membaca bank soal cabang lain yang sudah DISETUJUI admin namun tetap menyembunyikan paket belum dirilis', async () => {
    const detailBank = {
      id: 'bank-approved-other',
      title: 'Bahasa Arab Kelas 7',
      cabangId: 'cabang-lain',
      teacherId: 'guru-lain',
      isOfficial: false,
      isTryoutReleasedToCabang: false,
      isReleasedToCabang: false,
      totalTryoutQuestions: 25,
      totalExamQuestions: 25,
      assignment: { status: AssignmentStatus.DISETUJUI, cabangId: 'cabang-lain', targetExamMcqCount: 25 },
      questions: [
        { id: 'q1', isTryout: true, isExam: true },
      ],
    };
    const { service } = createMockService({ detailBank });
    const result = await service.getQuestionBankDetail('bank-approved-other', CABANG);

    assert.equal(result.id, 'bank-approved-other');
    assert.equal(result.totalTryoutQuestions, 0);
    assert.equal(result.totalExamQuestions, 0);
    assert.equal(result.questions[0].isTryout, false);
    assert.equal(result.questions[0].isExam, false);
  });

  it('getQuestionBankDetail tetap menolak CABANG membaca draft bank soal cabang lain yang belum DISETUJUI dan belum dirilis', async () => {
    const detailBank = {
      id: 'bank-draft-other',
      title: 'Draft IPA Kelas 8',
      cabangId: 'cabang-lain',
      teacherId: 'guru-lain',
      isOfficial: false,
      isTryoutReleasedToCabang: false,
      isReleasedToCabang: false,
      assignment: { status: AssignmentStatus.DALAM_PROSES, cabangId: 'cabang-lain' },
      questions: [],
    };
    const { service } = createMockService({ detailBank });
    await assert.rejects(
      () => service.getQuestionBankDetail('bank-draft-other', CABANG),
      ForbiddenException,
    );
  });
});
