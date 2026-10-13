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
      findMany: async ({ where, take }: any) => biodata.filter((b) => cocok(b, where)).slice(0, take ?? biodata.length),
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

  it('LAMA via NIS Lokal yang dipakai >1 santri → 409 DAFTAR_ULANG_IDENTITAS_GANDA', async () => {
    const { svc } = buat({
      biodata: [
        { id: 'bio-a', nik: '3201010101010002', nisn: '0011111111', nisLokal: '2024001', fullName: 'Santri Cabang A' },
        { id: 'bio-b', nik: '3201010101010003', nisn: '0022222222', nisLokal: '2024001', fullName: 'Santri Cabang B' },
      ],
      students: [{ id: 'stu-a', biodataId: 'bio-a' }, { id: 'stu-b', biodataId: 'bio-b' }],
    });
    await assert.rejects(
      svc.verifyDaftarUlang({ jenis: 'LAMA', nik: '2024001', kodeDaftarUlang: KODE } as any),
      (e: any) => {
        denganKode(409, 'DAFTAR_ULANG_IDENTITAS_GANDA')(e);
        assert.doesNotMatch(JSON.stringify(e.getResponse()), /Santri Cabang/);
        return true;
      },
    );
  });

  it('LAMA: NISN didahulukan atas NIS Lokal santri lain', async () => {
    const { svc } = buat({
      biodata: [
        { id: 'bio-a', nik: '3201010101010002', nisn: '0011111111', nisLokal: '0099999999', fullName: 'A' },
        { id: 'bio-b', nik: '3201010101010003', nisn: '0099999999', nisLokal: 'NL-B', fullName: 'B' },
      ],
      students: [{ id: 'stu-a', biodataId: 'bio-a' }, { id: 'stu-b', biodataId: 'bio-b' }],
    });
    const res: any = await svc.verifyDaftarUlang({ jenis: 'LAMA', nik: '0099999999', kodeDaftarUlang: KODE } as any);
    assert.equal(res.student.id, 'stu-b');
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

describe('StudentService.submitDaftarUlang', () => {
  const FORM = { nik: '3201010101019999', fullName: 'Budi Baru' };

  it('token salah dan jenis invalid ditolak', async () => {
    const { svc } = buat(SANTRI);
    await assert.rejects(svc.submitDaftarUlang({ ...FORM, jenis: 'BARU', kodeDaftarUlang: 'SALAH' }), /Kode daftar ulang salah/);
    await assert.rejects(
      svc.submitDaftarUlang({ ...FORM, kodeDaftarUlang: KODE }),
      denganKode(400, 'DAFTAR_ULANG_JENIS_INVALID'),
    );
  });

  it('LAMA tanpa studentId → DAFTAR_ULANG_STUDENT_WAJIB', async () => {
    const { svc, calls } = buat(SANTRI);
    await assert.rejects(
      svc.submitDaftarUlang({ ...FORM, jenis: 'LAMA', kodeDaftarUlang: KODE }),
      denganKode(400, 'DAFTAR_ULANG_STUDENT_WAJIB'),
    );
    assert.equal(calls.update.length, 0);
  });

  it('LAMA dengan studentId tidak ada → 404', async () => {
    const { svc, calls } = buat(SANTRI);
    await assert.rejects(
      svc.submitDaftarUlang({ ...FORM, jenis: 'LAMA', studentId: 'stu-hantu', kodeDaftarUlang: KODE }),
      denganKode(404, 'DAFTAR_ULANG_TIDAK_DITEMUKAN'),
    );
    assert.equal(calls.update.length, 0);
  });

  it('LAMA valid → updateStudent dengan PEMBARUAN, tanpa jenis/studentId/kode', async () => {
    const { svc, calls } = buat(SANTRI);
    await svc.submitDaftarUlang({ nik: '3201010101010001', fullName: 'Ahmad Lama', jenis: 'LAMA', studentId: 'stu-1', kodeDaftarUlang: KODE });
    assert.equal(calls.update.length, 1);
    const { id, data, user } = calls.update[0];
    assert.equal(id, 'stu-1');
    assert.equal(user, null);
    assert.equal(data.daftarUlangJenis, 'PEMBARUAN');
    assert.equal(data.daftarUlangTahunAjaran, '2026/2027');
    assert.equal(data.daftarUlangSemester, 'Ganjil');
    assert.ok(data.daftarUlangAt instanceof Date);
    assert.equal('jenis' in data, false);
    assert.equal('studentId' in data, false);
    assert.equal('kodeDaftarUlang' in data, false);
  });

  it('BARU dengan studentId → DAFTAR_ULANG_STUDENT_TIDAK_BOLEH', async () => {
    const { svc, calls } = buat(SANTRI);
    await assert.rejects(
      svc.submitDaftarUlang({ ...FORM, jenis: 'BARU', studentId: 'stu-1', kodeDaftarUlang: KODE }),
      denganKode(400, 'DAFTAR_ULANG_STUDENT_TIDAK_BOLEH'),
    );
    assert.equal(calls.create.length, 0);
  });

  it('BARU dengan NIK sudah ada (termasuk berspasi) → 409, createStudent tidak dipanggil', async () => {
    const { svc, calls } = buat(SANTRI);
    for (const nik of ['3201010101010001', ' 3201010101010001 ']) {
      await assert.rejects(
        svc.submitDaftarUlang({ ...FORM, nik, jenis: 'BARU', kodeDaftarUlang: KODE }),
        denganKode(409, 'DAFTAR_ULANG_NIK_TERDAFTAR'),
      );
    }
    assert.equal(calls.create.length, 0);
  });

  it('BARU valid → createStudent dengan BARU, tanpa jenis', async () => {
    const { svc, calls } = buat(SANTRI);
    await svc.submitDaftarUlang({ ...FORM, jenis: 'BARU', kodeDaftarUlang: KODE });
    assert.equal(calls.create.length, 1);
    const { user, data } = calls.create[0];
    assert.equal(user, null);
    assert.equal(data.daftarUlangJenis, 'BARU');
    assert.equal(data.fullName, 'Budi Baru');
    assert.equal('jenis' in data, false);
    assert.equal('studentId' in data, false);
  });
});
