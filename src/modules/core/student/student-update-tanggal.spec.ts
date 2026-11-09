/**
 * Run with:
 *   npx tsx --test src/modules/core/student/student-update-tanggal.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { StudentService } from './student.service.js';

const USER = { scope: 'GLOBAL', id: 'admin-1' };

// Prisma membaca timestamp bertahun > 9999 (mis. 20111) sebagai `Invalid Date`.
const buat = (tanggalLahirLama: Date | null) => {
  const student = {
    id: 'stu-1',
    biodataId: 'bio-1',
    wilayahId: 'w-1',
    cabangId: 'c-1',
    isActive: true,
    biodata: { id: 'bio-1', fullName: 'Santri Lama', tanggalLahir: tanggalLahirLama },
  };
  const calls = { biodataUpdate: [] as any[], audit: [] as any[] };
  const tx = {
    biodata: {
      update: async (args: any) => {
        calls.biodataUpdate.push(args);
        return { ...student.biodata, ...args.data };
      },
    },
    student: { update: async ({ data }: any) => ({ ...student, ...data }) },
    siswaFormal: { findUnique: async () => null },
  };
  const prisma = {
    student: { findUnique: async () => student },
    biodata: { findFirst: async () => null },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  const audit = { log: async (...args: unknown[]) => { calls.audit.push(args); } };
  const svc = new StudentService(prisma as any, audit as any, {} as any, {} as any);
  return { svc, calls };
};

describe('StudentService.updateStudent — tanggal lahir', () => {
  it('tidak crash ketika tanggal lahir lama di DB tidak valid (Invalid Date)', async () => {
    const { svc, calls } = buat(new Date(NaN));
    await svc.updateStudent('stu-1', { fullName: 'Santri Baru', tanggalLahir: '2011-06-22' }, USER);
    assert.equal(calls.audit.length, 1);
    assert.match(String(calls.audit[0][5]), /Tanggal Lahir: "-" ➔ "2011-06-22"/);
  });

  it('menolak tanggal lahir bertahun 5 digit dengan 400, bukan 500', async () => {
    const { svc, calls } = buat(new Date('2011-06-22'));
    await assert.rejects(
      svc.updateStudent('stu-1', { tanggalLahir: '20111-06-22' }, USER),
      (e: any) => e.getStatus?.() === 400 && /Tanggal Lahir/.test(e.message),
    );
    assert.equal(calls.biodataUpdate.length, 0);
  });

  it('menolak tanggal lahir ayah/ibu yang tidak wajar', async () => {
    const { svc } = buat(new Date('2011-06-22'));
    await assert.rejects(
      svc.updateStudent('stu-1', { tanggalLahirIbu: '1066-01-01' }, USER),
      (e: any) => e.getStatus?.() === 400 && /Tanggal Lahir Ibu/.test(e.message),
    );
  });

  it('tanggal kosong tetap diizinkan (mengosongkan nilai)', async () => {
    const { svc, calls } = buat(new Date(NaN));
    await svc.updateStudent('stu-1', { tanggalLahir: '' }, USER);
    assert.equal(calls.biodataUpdate[0].data.tanggalLahir, null);
  });
});
