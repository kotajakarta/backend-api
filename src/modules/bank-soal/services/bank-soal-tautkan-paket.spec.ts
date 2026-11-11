/**
 * Run with:
 *   npx tsx --test src/modules/bank-soal/services/bank-soal-tautkan-paket.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AssignmentStatus, Prisma } from '@prisma/client';
import { BankSoalService } from './bank-soal.service.js';
import { cocokMapelTingkat, normalisasiLabel } from './bank-soal-tautan.js';

const GURU = { scope: 'GURU', id: 'guru-1', cabangId: 'c-1' };

interface TugasFake {
  id: string;
  teacherId: string | null;
  cabangId: string | null;
  wilayahId: string | null;
  questionBankId: string | null;
  status: AssignmentStatus;
  subjectName: string;
  gradeLevel: string;
  targetMcqCount: number;
  targetExamMcqCount: number | null;
  project: { academicYear: string | null; semester: string | null };
  cabang: null;
}

interface BankFake {
  id: string;
  teacherId: string;
  cabangId: string | null;
  subject: string;
  gradeLevel: string;
  academicYear: string | null;
  semester: string | null;
  totalExamQuestions: number | null;
  assignment: { id: string } | null;
}

const tugasDasar = (override: Partial<TugasFake> = {}): TugasFake => ({
  id: 'asg-1',
  teacherId: GURU.id,
  cabangId: 'c-1',
  wilayahId: 'w-1',
  questionBankId: null,
  status: AssignmentStatus.DITUGASKAN,
  subjectName: 'Matematika',
  gradeLevel: 'Kelas 7',
  targetMcqCount: 40,
  targetExamMcqCount: 25,
  project: { academicYear: '2026/2027', semester: 'GANJIL' },
  cabang: null,
  ...override,
});

const bankDasar = (override: Partial<BankFake> = {}): BankFake => ({
  id: 'bank-1',
  teacherId: GURU.id,
  cabangId: 'c-1',
  subject: 'Matematika',
  gradeLevel: 'Kelas 7',
  academicYear: null,
  semester: null,
  totalExamQuestions: 0,
  assignment: null,
  ...override,
});

const buat = (opts: {
  tugas?: TugasFake | null;
  bank?: BankFake | null;
  kandidat?: Array<BankFake & { title: string; updatedAt: Date; _count: { questions: number } }>;
  gagalUpdateTugas?: unknown;
}) => {
  const tugas = opts.tugas === undefined ? tugasDasar() : opts.tugas;
  const bank = opts.bank === undefined ? bankDasar() : opts.bank;
  const updateTugas: Array<Record<string, unknown>> = [];
  const updateBank: Array<Record<string, unknown>> = [];
  const createBank: unknown[] = [];
  const findManyArgs: unknown[] = [];
  const prisma = {
    bankSoalAssignment: {
      findUnique: async () => tugas,
      update: async (args: { data: Record<string, unknown> }) => {
        if (opts.gagalUpdateTugas) throw opts.gagalUpdateTugas;
        updateTugas.push(args.data);
        return { ...tugas, ...args.data };
      },
    },
    questionBank: {
      findUnique: async () => bank,
      findMany: async (args: unknown) => {
        findManyArgs.push(args);
        return opts.kandidat ?? [];
      },
      update: async (args: { data: Record<string, unknown> }) => {
        updateBank.push(args.data);
        return { ...bank, ...args.data };
      },
      create: async (args: { data: unknown }) => {
        createBank.push(args.data);
        return { id: 'bank-baru', ...(args.data as object) };
      },
    },
    questionItem: { count: async () => 0 },
    $transaction: async <T>(cb: (tx: unknown) => Promise<T>): Promise<T> => cb(prisma),
  };
  const svc = new BankSoalService(prisma as never, {} as never);
  return { svc, updateTugas, updateBank, createBank, findManyArgs };
};

describe('normalisasi mapel/tingkat', () => {
  it('menyamakan kapitalisasi dan spasi', () => {
    assert.equal(normalisasiLabel('  Kelas   7 '), 'kelas 7');
    assert.equal(normalisasiLabel(null), '');
    assert.equal(
      cocokMapelTingkat({ subject: ' matematika ', gradeLevel: 'kelas  7' }, { subjectName: 'Matematika', gradeLevel: 'Kelas 7' }),
      true,
    );
    assert.equal(
      cocokMapelTingkat({ subject: 'Fisika', gradeLevel: 'Kelas 7' }, { subjectName: 'Matematika', gradeLevel: 'Kelas 7' }),
      false,
    );
  });
});

describe('BankSoalService.linkQuestionBank', () => {
  it('guru menautkan paket miliknya yang cocok → status DALAM_PROSES', async () => {
    const { svc, updateTugas } = buat({});
    await svc.linkQuestionBank('asg-1', 'bank-1', GURU);
    assert.deepEqual(updateTugas, [{ questionBankId: 'bank-1', status: AssignmentStatus.DALAM_PROSES }]);
  });

  it('lengkapi metadata paket yang kosong dari proyek & target ujian', async () => {
    const { svc, updateBank } = buat({});
    await svc.linkQuestionBank('asg-1', 'bank-1', GURU);
    assert.deepEqual(updateBank, [{ academicYear: '2026/2027', semester: 'GANJIL', totalExamQuestions: 25 }]);
  });

  it('tidak menimpa metadata paket yang sudah terisi', async () => {
    const { svc, updateBank } = buat({
      bank: bankDasar({ academicYear: '2025/2026', semester: 'GENAP', totalExamQuestions: 30 }),
    });
    await svc.linkQuestionBank('asg-1', 'bank-1', GURU);
    assert.equal(updateBank.length, 0);
  });

  it('normalisasi: mapel/tingkat beda kapitalisasi & spasi tetap lolos', async () => {
    const { svc, updateTugas } = buat({ bank: bankDasar({ subject: ' matematika ', gradeLevel: 'kelas  7' }) });
    await svc.linkQuestionBank('asg-1', 'bank-1', GURU);
    assert.equal(updateTugas.length, 1);
  });

  it('menolak paket milik guru lain', async () => {
    const { svc, updateTugas } = buat({ bank: bankDasar({ teacherId: 'guru-lain' }) });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /bukan milik guru pemegang tugas/);
    assert.equal(updateTugas.length, 0);
  });

  it('menolak guru yang bukan pemegang tugas', async () => {
    const { svc } = buat({ tugas: tugasDasar({ teacherId: 'guru-lain' }) });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /tidak memiliki akses/);
  });

  it('menolak mapel yang tidak sesuai', async () => {
    const { svc, updateTugas } = buat({ bank: bankDasar({ subject: 'Fisika' }) });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /tidak sesuai/);
    assert.equal(updateTugas.length, 0);
  });

  it('menolak tingkat yang tidak sesuai', async () => {
    const { svc } = buat({ bank: bankDasar({ gradeLevel: 'Kelas 8' }) });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /tidak sesuai/);
  });

  it('menolak tugas yang sudah tertaut paket', async () => {
    const { svc } = buat({ tugas: tugasDasar({ questionBankId: 'bank-lama' }) });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /sudah tertaut/);
  });

  it('menolak tugas berstatus SELESAI', async () => {
    const { svc } = buat({ tugas: tugasDasar({ status: AssignmentStatus.SELESAI }) });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /status/);
  });

  it('menolak paket yang sudah tertaut ke tugas lain', async () => {
    const { svc } = buat({ bank: bankDasar({ assignment: { id: 'asg-lain' } }) });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /sudah tertaut ke tugas lain/);
  });

  it('tanpa guru: tugas belum ditugaskan ke guru ditolak', async () => {
    const { svc } = buat({ tugas: tugasDasar({ teacherId: null }) });
    await assert.rejects(
      svc.linkQuestionBank('asg-1', 'bank-1', { scope: 'CABANG', id: 'op-1', cabangId: 'c-1' }),
      /tugaskan guru terlebih dahulu/,
    );
  });

  it('operator CABANG pada cabang yang sama boleh menautkan', async () => {
    const { svc, updateTugas } = buat({});
    await svc.linkQuestionBank('asg-1', 'bank-1', { scope: 'CABANG', id: 'op-1', cabangId: 'c-1' });
    assert.equal(updateTugas.length, 1);
  });

  it('operator CABANG dari cabang lain ditolak', async () => {
    const { svc } = buat({});
    await assert.rejects(
      svc.linkQuestionBank('asg-1', 'bank-1', { scope: 'CABANG', id: 'op-2', cabangId: 'c-2' }),
      /tidak memiliki akses/,
    );
  });

  it('p2002: penautan bersamaan menghasilkan pesan jelas', async () => {
    const err = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '7' });
    const { svc } = buat({ gagalUpdateTugas: err });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-1', GURU), /baru saja ditautkan/);
  });

  it('tugas tidak ditemukan → 404', async () => {
    const { svc } = buat({ tugas: null });
    await assert.rejects(svc.linkQuestionBank('asg-x', 'bank-1', GURU), /Penugasan tidak ditemukan/);
  });

  it('paket tidak ditemukan → 404', async () => {
    const { svc } = buat({ bank: null });
    await assert.rejects(svc.linkQuestionBank('asg-1', 'bank-x', GURU), /Bank Soal tidak ditemukan/);
  });
});

describe('BankSoalService.getLinkCandidates', () => {
  it('memfilter paket milik guru pemegang tugas yang belum tertaut, cocok di urutan atas', async () => {
    const lama = new Date('2026-10-01');
    const baru = new Date('2026-11-01');
    const { svc, findManyArgs } = buat({
      kandidat: [
        { ...bankDasar({ id: 'b-fisika', subject: 'Fisika' }), title: 'Fisika', updatedAt: baru, _count: { questions: 10 } },
        { ...bankDasar({ id: 'b-mtk' }), title: 'MTK', updatedAt: lama, _count: { questions: 40 } },
      ],
    });
    const hasil = await svc.getLinkCandidates('asg-1', GURU);
    const where = (findManyArgs[0] as { where: Record<string, unknown> }).where;
    assert.equal(where.teacherId, GURU.id);
    assert.deepEqual(where.assignment, { is: null });
    assert.deepEqual(
      hasil.map((k) => [k.id, k.cocok, k.questionCount]),
      [
        ['b-mtk', true, 40],
        ['b-fisika', false, 10],
      ],
    );
  });

  it('menolak pengguna tanpa akses ke tugas', async () => {
    const { svc } = buat({ tugas: tugasDasar({ teacherId: 'guru-lain' }) });
    await assert.rejects(svc.getLinkCandidates('asg-1', GURU), /tidak memiliki akses/);
  });
});

describe('Penutupan jalur penautan tak tervalidasi', () => {
  it('createQuestionBank dengan assignmentId milik guru lain ditolak sebelum paket dibuat', async () => {
    const { svc, createBank } = buat({ tugas: tugasDasar({ teacherId: 'guru-lain' }) });
    await assert.rejects(
      svc.createQuestionBank({ title: 'X', subject: 'Matematika', gradeLevel: 'Kelas 7', assignmentId: 'asg-1' }, GURU),
      /tidak memiliki akses/,
    );
    assert.equal(createBank.length, 0);
  });

  it('createQuestionBank dengan assignmentId yang sudah tertaut ditolak', async () => {
    const { svc, createBank } = buat({ tugas: tugasDasar({ questionBankId: 'bank-lama' }) });
    await assert.rejects(
      svc.createQuestionBank({ title: 'X', subject: 'Matematika', gradeLevel: 'Kelas 7', assignmentId: 'asg-1' }, GURU),
      /sudah tertaut/,
    );
    assert.equal(createBank.length, 0);
  });

  it('createQuestionBank dari tugas milik sendiri tetap menautkan & DALAM_PROSES', async () => {
    const { svc, createBank, updateTugas } = buat({});
    await svc.createQuestionBank({ title: 'X', subject: 'Matematika', gradeLevel: 'Kelas 7', assignmentId: 'asg-1' }, GURU);
    assert.equal(createBank.length, 1);
    assert.equal(updateTugas[0]?.questionBankId, 'bank-baru');
    assert.equal(updateTugas[0]?.status, AssignmentStatus.DALAM_PROSES);
  });

  it('updateAssignment mengabaikan questionBankId dari klien', async () => {
    const { svc, updateTugas } = buat({ tugas: tugasDasar({ questionBankId: 'bank-1', status: AssignmentStatus.DALAM_PROSES, targetMcqCount: 0 }) });
    await svc.updateAssignment('asg-1', { status: AssignmentStatus.SELESAI, questionBankId: 'bank-x' } as never, GURU);
    assert.equal(updateTugas.length, 1);
    assert.equal('questionBankId' in updateTugas[0], false);
  });

  it('delegateAssignment mengabaikan questionBankId dari klien', async () => {
    const { svc, updateTugas } = buat({ tugas: tugasDasar({ teacherId: null }) });
    await svc.delegateAssignment(
      'asg-1',
      { teacherId: 'guru-1', questionBankId: 'bank-x' } as never,
      { scope: 'CABANG', id: 'op-1', cabangId: 'c-1' },
    );
    assert.equal('questionBankId' in updateTugas[0], false);
  });
});
