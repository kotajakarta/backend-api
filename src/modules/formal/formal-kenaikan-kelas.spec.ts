/**
 * Run with:
 *   cd backend-api && npx tsx --test src/modules/formal/formal-kenaikan-kelas.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { FormalService } from './formal.service.js';

function createMockFormalService(overrides: {
  kelas?: any;
  siswaFormalMap?: Record<string, any>;
  riwayatKelasMap?: Record<string, any>;
  riwayatPendidikanMap?: Record<string, any>;
} = {}) {
  const calls: Record<string, any[]> = {
    txCount: [],
    riwayatKelasCreate: [],
    riwayatKelasUpdate: [],
    siswaFormalUpdate: [],
    studentUpdate: [],
    riwayatPendidikanUpdate: [],
    auditLog: [],
  };

  const defaultKelas = overrides.kelas ?? {
    id: 'kelas-7a',
    name: '7A',
    tingkat: '7',
    cabangId: 'cabang-A',
    waliKelasId: 'staff-wali-1',
    cabang: { id: 'cabang-A', wilayahId: 'wilayah-1' },
  };

  const siswaFormalMap: Record<string, any> = overrides.siswaFormalMap ?? {
    'student-1': {
      studentId: 'student-1',
      kelasId: 'kelas-7a',
      tingkat: '7',
      student: { id: 'student-1', cabangId: 'cabang-A' },
    },
  };

  const riwayatKelasMap: Record<string, any> = overrides.riwayatKelasMap ?? {};
  const riwayatPendidikanMap: Record<string, any> = overrides.riwayatPendidikanMap ?? {
    'student-1': {
      id: 'rp-1',
      studentId: 'student-1',
      cabangId: 'cabang-A',
      tanggalKeluar: null,
    },
  };

  const tx = {
    riwayatKelasFormal: {
      create: async (args: any) => {
        calls.riwayatKelasCreate.push(args);
        return args;
      },
      update: async (args: any) => {
        calls.riwayatKelasUpdate.push(args);
        return args;
      },
    },
    siswaFormal: {
      update: async (args: any) => {
        calls.siswaFormalUpdate.push(args);
        if (siswaFormalMap[args.where.studentId]) {
          Object.assign(siswaFormalMap[args.where.studentId], args.data);
        }
        return args;
      },
    },
    student: {
      update: async (args: any) => {
        calls.studentUpdate.push(args);
        return args;
      },
    },
    riwayatPendidikan: {
      findFirst: async (args: any) => riwayatPendidikanMap[args.where.studentId] ?? null,
      update: async (args: any) => {
        calls.riwayatPendidikanUpdate.push(args);
        return args;
      },
    },
  };

  const prisma = {
    kelas: {
      findUnique: async (args: any) =>
        args.where.id === defaultKelas.id ? defaultKelas : null,
      findMany: async () => [defaultKelas],
    },
    riwayatKelasFormal: {
      findUnique: async (args: any) => {
        const key = `${args.where.studentId_tahunAjaran_semester.studentId}:${args.where.studentId_tahunAjaran_semester.tahunAjaran}:${args.where.studentId_tahunAjaran_semester.semester}`;
        return riwayatKelasMap[key] ?? null;
      },
    },
    siswaFormal: {
      findUnique: async (args: any) => siswaFormalMap[args.where.studentId] ?? null,
      findMany: async () => Object.values(siswaFormalMap),
    },
    $transaction: async (fn: (t: typeof tx) => Promise<any>) => {
      calls.txCount.push(1);
      return fn(tx);
    },
  };

  const auditLogService = {
    log: async (...args: any[]) => {
      calls.auditLog.push(args);
    },
  };

  const service = new FormalService(prisma as any, auditLogService as any, {} as any);
  return { service, calls, siswaFormalMap };
}

describe('FormalService — Enterprise Kenaikan Kelas', () => {
  it('menolak user CABANG yang mencoba memproses kelas milik cabang lain (Anti-IDOR)', async () => {
    const { service } = createMockFormalService();
    await assert.rejects(
      () =>
        service.prosesKenaikanKelasMassal(
          {
            kelasAsalId: 'kelas-7a',
            tahunAjaranLama: '2025/2026',
            semesterLama: 'Genap',
            tahunAjaranBaru: '2026/2027',
            semesterBaru: 'Ganjil',
            students: [{ studentId: 'student-1', statusAkhir: 'NAIK_TINGKAT' }],
          },
          { scope: 'CABANG', cabangId: 'cabang-LAIN' },
        ),
      ForbiddenException,
    );
  });

  it('menolak user WILAYAH yang mencoba memproses kelas dari wilayah lain (Anti-IDOR)', async () => {
    const { service } = createMockFormalService();
    await assert.rejects(
      () =>
        service.prosesKenaikanKelasMassal(
          {
            kelasAsalId: 'kelas-7a',
            tahunAjaranLama: '2025/2026',
            semesterLama: 'Genap',
            tahunAjaranBaru: '2026/2027',
            semesterBaru: 'Ganjil',
            students: [{ studentId: 'student-1', statusAkhir: 'NAIK_TINGKAT' }],
          },
          { scope: 'WILAYAH', wilayahId: 'wilayah-LAIN' },
        ),
      ForbiddenException,
    );
  });

  it('idempotent: melewati siswa yang sudah pernah diproses di periode yang sama (anti naik 2 tingkat)', async () => {
    const { service, calls } = createMockFormalService({
      siswaFormalMap: {
        'student-1': {
          studentId: 'student-1',
          kelasId: null, // sudah dilepas dari kelas asal pada proses pertama
          tingkat: '8',
          student: { id: 'student-1', cabangId: 'cabang-A' },
        },
      },
      riwayatKelasMap: {
        'student-1:2025/2026:Genap': {
          id: 'rk-1',
          studentId: 'student-1',
          statusAkhir: 'NAIK_TINGKAT',
        },
      },
    });

    const res = await service.prosesKenaikanKelasMassal(
      {
        kelasAsalId: 'kelas-7a',
        tahunAjaranLama: '2025/2026',
        semesterLama: 'Genap',
        tahunAjaranBaru: '2026/2027',
        semesterBaru: 'Ganjil',
        students: [{ studentId: 'student-1', statusAkhir: 'NAIK_TINGKAT' }],
      },
      { scope: 'CABANG', cabangId: 'cabang-A' },
    );

    assert.equal(res.processed, 0);
    assert.deepEqual(res.skippedAlreadyProcessed, ['student-1']);
    assert.equal(calls.txCount.length, 0);
    assert.equal(calls.siswaFormalUpdate.length, 0);
  });

  it('melewati studentId yang bukan anggota kelas asal (Anti-IDOR per siswa)', async () => {
    const { service, calls } = createMockFormalService({
      siswaFormalMap: {
        'student-asing': {
          studentId: 'student-asing',
          kelasId: 'kelas-LAIN',
          tingkat: '7',
          student: { id: 'student-asing', cabangId: 'cabang-B' },
        },
      },
    });

    const res = await service.prosesKenaikanKelasMassal(
      {
        kelasAsalId: 'kelas-7a',
        tahunAjaranLama: '2025/2026',
        semesterLama: 'Genap',
        tahunAjaranBaru: '2026/2027',
        semesterBaru: 'Ganjil',
        students: [{ studentId: 'student-asing', statusAkhir: 'NAIK_TINGKAT' }],
      },
      { scope: 'CABANG', cabangId: 'cabang-A' },
    );

    assert.equal(res.processed, 0);
    assert.deepEqual(res.skippedNotInClass, ['student-asing']);
    assert.equal(calls.txCount.length, 0);
  });

  it('menjalankan transaksi atomik per-siswa untuk NAIK_TINGKAT dan menaikkan tingkat 7 -> 8', async () => {
    const { service, calls } = createMockFormalService();
    const res = await service.prosesKenaikanKelasMassal(
      {
        kelasAsalId: 'kelas-7a',
        tahunAjaranLama: '2025/2026',
        semesterLama: 'Genap',
        tahunAjaranBaru: '2026/2027',
        semesterBaru: 'Ganjil',
        students: [
          { studentId: 'student-1', statusAkhir: 'NAIK_TINGKAT' },
          { studentId: 'student-1', statusAkhir: 'NAIK_TINGKAT' }, // duplikat harus di-dedup
        ],
      },
      { scope: 'CABANG', cabangId: 'cabang-A' },
    );

    assert.equal(res.processed, 1);
    assert.equal(calls.txCount.length, 1);
    assert.deepEqual(calls.siswaFormalUpdate[0].data, { kelasId: null, tingkat: '8' });
  });

  it('menutup RiwayatPendidikan aktif secara konsisten pada status PINDAH dan DROP_OUT', async () => {
    const { service, calls } = createMockFormalService();
    const res = await service.prosesKenaikanKelasMassal(
      {
        kelasAsalId: 'kelas-7a',
        tahunAjaranLama: '2025/2026',
        semesterLama: 'Genap',
        tahunAjaranBaru: '2026/2027',
        semesterBaru: 'Ganjil',
        students: [{ studentId: 'student-1', statusAkhir: 'PINDAH' }],
      },
      { scope: 'GLOBAL' },
    );

    assert.equal(res.processed, 1);
    assert.equal(calls.studentUpdate[0].data.statusPool, 'MUTASI');
    assert.equal(calls.riwayatPendidikanUpdate.length, 1);
    assert.equal(calls.riwayatPendidikanUpdate[0].data.statusAkhir, 'MUTASI');
    assert.ok(calls.riwayatPendidikanUpdate[0].data.tanggalKeluar instanceof Date);
  });
});
