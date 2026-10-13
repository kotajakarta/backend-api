/**
 * Run with:
 *   npx tsx --test src/modules/core/student/student-daftar-ulang.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { StudentService } from './student.service.js';

const KODE = 'DAFTAR2026';

type Seed = { kode?: string | null; biodata?: any[]; students?: any[] };

const cocok = (row: any, kondisi: Record<string, unknown>) =>
  Object.entries(kondisi).every(([k, v]) => row[k] === v);

const buat = (seed: Seed = {}) => {
  const biodata = seed.biodata ?? [];
  const students = seed.students ?? [];
  const prisma = {
    pengaturanAkademik: {
      findFirst: async () => ({
        kodeDaftarUlang: seed.kode === undefined ? KODE : seed.kode,
        tahunAjaran: '2026/2027',
        semesterAktif: 'Ganjil',
      }),
    },
    biodata: {
      findFirst: async ({ where }: any) =>
        biodata.find((b) => (where.OR ? where.OR.some((c: any) => cocok(b, c)) : cocok(b, where))) ?? null,
    },
    student: {
      findFirst: async ({ where }: any) => students.find((s) => s.biodataId === where.biodataId) ?? null,
      findUnique: async ({ where }: any) => students.find((s) => s.id === where.id) ?? null,
    },
  };
  const svc = new StudentService(prisma as any, {} as any, {} as any, {} as any);
  const calls = { update: [] as any[], create: [] as any[] };
  (svc as any).updateStudent = async (id: string, data: any, user: any) => {
    calls.update.push({ id, data, user });
    return { id };
  };
  (svc as any).createStudent = async (user: any, data: any) => {
    calls.create.push({ user, data });
    return { id: 'student-baru' };
  };
  return { svc, calls };
};

const denganKode = (status: number, code: string) => (e: any) => {
  assert.equal(e.getStatus(), status);
  assert.equal(e.getResponse().code, code);
  return true;
};

const SANTRI = {
  biodata: [{ id: 'bio-1', nik: '3201010101010001', nisn: '0012345678', nisLokal: 'NL-77', fullName: 'Ahmad Lama' }],
  students: [{ id: 'stu-1', biodataId: 'bio-1' }],
};

describe('StudentService.verifyDaftarUlang', () => {
  it('token salah ditolak lebih dulu, bahkan tanpa jenis', async () => {
    const { svc } = buat(SANTRI);
    await assert.rejects(svc.verifyDaftarUlang({ nik: '3201010101010001', kodeDaftarUlang: 'SALAH' } as any), /Kode daftar ulang salah/);
  });

  it('jenis tidak valid ditolak dengan DAFTAR_ULANG_JENIS_INVALID', async () => {
    const { svc } = buat(SANTRI);
    await assert.rejects(
      svc.verifyDaftarUlang({ jenis: 'LAINNYA', nik: '3201010101010001', kodeDaftarUlang: KODE } as any),
      denganKode(400, 'DAFTAR_ULANG_JENIS_INVALID'),
    );
    await assert.rejects(
      svc.verifyDaftarUlang({ nik: '3201010101010001', kodeDaftarUlang: KODE } as any),
      denganKode(400, 'DAFTAR_ULANG_JENIS_INVALID'),
    );
  });

  it('identitas kosong ditolak', async () => {
    const { svc } = buat(SANTRI);
    await assert.rejects(svc.verifyDaftarUlang({ jenis: 'BARU', nik: '   ', kodeDaftarUlang: KODE } as any), /Identitas wajib diisi/);
  });

  it('LAMA ditemukan via NIK, NISN, dan NIS Lokal (dengan trim)', async () => {
    const { svc } = buat(SANTRI);
    for (const identitas of ['3201010101010001', '0012345678', ' NL-77 ']) {
      const res: any = await svc.verifyDaftarUlang({ jenis: 'LAMA', nik: identitas, kodeDaftarUlang: KODE } as any);
      assert.equal(res.exists, true);
      assert.equal(res.student.id, 'stu-1');
    }
  });

  it('LAMA tidak ditemukan → 404 DAFTAR_ULANG_TIDAK_DITEMUKAN', async () => {
    const { svc } = buat(SANTRI);
    await assert.rejects(
      svc.verifyDaftarUlang({ jenis: 'LAMA', nik: '9999999999999999', kodeDaftarUlang: KODE } as any),
      denganKode(404, 'DAFTAR_ULANG_TIDAK_DITEMUKAN'),
    );
  });

  it('LAMA dengan biodata tanpa student → 404', async () => {
    const { svc } = buat({ biodata: SANTRI.biodata, students: [] });
    await assert.rejects(
      svc.verifyDaftarUlang({ jenis: 'LAMA', nik: '3201010101010001', kodeDaftarUlang: KODE } as any),
      denganKode(404, 'DAFTAR_ULANG_TIDAK_DITEMUKAN'),
    );
  });

  it('BARU dengan NIK belum ada → exists:false', async () => {
    const { svc } = buat(SANTRI);
    assert.deepEqual(
      await svc.verifyDaftarUlang({ jenis: 'BARU', nik: '3201010101019999', kodeDaftarUlang: KODE } as any),
      { exists: false },
    );
  });

  it('BARU dengan NIK sudah ada → 409 tanpa nama pemilik', async () => {
    const { svc } = buat(SANTRI);
    await assert.rejects(
      svc.verifyDaftarUlang({ jenis: 'BARU', nik: '3201010101010001', kodeDaftarUlang: KODE } as any),
      (e: any) => {
        denganKode(409, 'DAFTAR_ULANG_NIK_TERDAFTAR')(e);
        assert.doesNotMatch(JSON.stringify(e.getResponse()), /Ahmad Lama/);
        return true;
      },
    );
  });
});
