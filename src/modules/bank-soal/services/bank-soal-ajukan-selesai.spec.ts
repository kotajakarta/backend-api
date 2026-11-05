/**
 * Run with:
 *   npx tsx --test src/modules/bank-soal/services/bank-soal-ajukan-selesai.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AssignmentStatus, QuestionType } from '@prisma/client';
import { BankSoalService } from './bank-soal.service.js';

const GURU = { scope: 'GURU', id: 'guru-1' };

interface CountArgs {
  where: { questionBankId: string; type?: QuestionType | { in: QuestionType[] }; isExam?: boolean };
}

// Penugasan lama (dibuat sebelum sistem PG-only) masih menyimpan targetEssayCount = 5,
// padahal editor soal tidak lagi menyediakan tipe ESSAY.
const buat = (opts: { mcqCount: number; essayCount: number; targetMcqCount?: number; targetEssayCount?: number }) => {
  const assignment = {
    id: 'asg-1',
    teacherId: GURU.id,
    questionBankId: 'bank-1',
    targetMcqCount: opts.targetMcqCount ?? 50,
    targetEssayCount: opts.targetEssayCount ?? 5,
    targetExamMcqCount: 25,
    wilayahId: 'w-1',
    cabangId: 'c-1',
    cabang: null,
  };
  const updates: unknown[] = [];
  const prisma = {
    bankSoalAssignment: {
      findUnique: async () => assignment,
      update: async (args: { data: Record<string, unknown> }) => {
        updates.push(args.data);
        return { ...assignment, ...args.data };
      },
    },
    questionItem: {
      count: async ({ where }: CountArgs) => (where.type === QuestionType.ESSAY ? opts.essayCount : opts.mcqCount),
    },
  };
  const svc = new BankSoalService(prisma as never, {} as never);
  return { svc, updates };
};

describe('BankSoalService.updateAssignment — guru ajukan selesai', () => {
  it('berhasil saat target PG terpenuhi walau penugasan lama menyimpan targetEssayCount = 5', async () => {
    const { svc, updates } = buat({ mcqCount: 50, essayCount: 0 });
    await svc.updateAssignment('asg-1', { status: AssignmentStatus.SELESAI }, GURU);
    assert.equal(updates.length, 1);
  });

  it('tetap menolak saat butir PG belum memenuhi target', async () => {
    const { svc, updates } = buat({ mcqCount: 49, essayCount: 0 });
    await assert.rejects(
      svc.updateAssignment('asg-1', { status: AssignmentStatus.SELESAI }, GURU),
      /Jumlah butir soal PG belum memenuhi target penugasan \(saat ini 49 dari target 50 butir\)/,
    );
    assert.equal(updates.length, 0);
  });
});
