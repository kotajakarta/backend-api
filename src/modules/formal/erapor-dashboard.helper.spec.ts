import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildERaporDashboardSummary,
  resolveDashboardKelasWhere,
  type ERaporDashboardBuildInput,
} from './erapor-dashboard.helper.js';

describe('erapor-dashboard.helper', () => {
  it('menghitung progres cetak rapor, nilai masuk, dan scan LJK lintas wilayah dan cabang', () => {
    const input: ERaporDashboardBuildInput = {
      tahunAjaran: '2026/2027',
      semester: 'Ganjil',
      siswaList: [
        {
          studentId: 's1',
          kelasId: 'k1',
          cabangId: 'c1',
          cabangKode: 'CBG-01',
          cabangName: 'Cabang Jakarta',
          wilayahId: 'w1',
          wilayahName: 'Wilayah Jawa Barat',
          grupDaimiId: 'g1',
          jenisGrupDaimi: 'Tahfidz',
        },
        {
          studentId: 's2',
          kelasId: 'k1',
          cabangId: 'c1',
          cabangKode: 'CBG-01',
          cabangName: 'Cabang Jakarta',
          wilayahId: 'w1',
          wilayahName: 'Wilayah Jawa Barat',
          grupDaimiId: 'g1',
          jenisGrupDaimi: 'Tahfidz',
        },
        {
          studentId: 's3',
          kelasId: 'k2',
          cabangId: 'c2',
          cabangKode: 'CBG-02',
          cabangName: 'Cabang Surabaya',
          wilayahId: 'w2',
          wilayahName: 'Wilayah Jawa Timur',
          grupDaimiId: 'g2',
          jenisGrupDaimi: 'Reguler',
        },
      ],
      riwayatList: [
        { studentId: 's1', sudahCetak: true, grupDaimiId: 'g1', jenisGrupDaimi: 'Tahfidz' },
        { studentId: 's2', sudahCetak: false, grupDaimiId: 'g1', jenisGrupDaimi: 'Tahfidz' },
        { studentId: 's3', sudahCetak: true, grupDaimiId: 'g2', jenisGrupDaimi: 'Reguler' },
      ],
      activeMapelList: [
        {
          id: 'm1',
          keaktifanGrup: [
            { grupDaimiId: 'g1', jenisGrup: 'Tahfidz', isActive: true },
            { grupDaimiId: 'g2', jenisGrup: 'Reguler', isActive: true },
          ],
        },
        {
          id: 'm2',
          keaktifanGrup: [
            { grupDaimiId: 'g1', jenisGrup: 'Tahfidz', isActive: true },
            { grupDaimiId: 'g2', jenisGrup: 'Reguler', isActive: false },
          ],
        },
      ],
      nilaiList: [
        { studentId: 's1', mataPelajaranId: 'm1', nilaiAkhir: 90 },
        { studentId: 's1', mataPelajaranId: 'm2', nilaiAkhir: 85 },
        { studentId: 's2', mataPelajaranId: 'm1', nilaiAkhir: 78 },
        { studentId: 's2', mataPelajaranId: 'm2', nilaiAkhir: null },
        { studentId: 's3', mataPelajaranId: 'm1', nilaiAkhir: 88 },
      ],
      ljkList: [
        { studentId: 's1', mataPelajaranId: 'm1' },
        { studentId: 's1', mataPelajaranId: 'm2' },
        { studentId: 's2', mataPelajaranId: 'm1' },
      ],
    };

    const result = buildERaporDashboardSummary(input);

    assert.equal(result.summary.totalWilayah, 2);
    assert.equal(result.summary.totalCabang, 2);
    assert.equal(result.summary.totalKelas, 2);
    assert.equal(result.summary.totalSantri, 3);
    assert.equal(result.summary.sudahCetakCount, 2);
    assert.equal(result.summary.belumCetakCount, 1);
    assert.equal(result.summary.cetakPct, 66.7);

    // Target slots: s1(2) + s2(2) + s3(1) = 5; Filled: s1(2) + s2(1) + s3(1) = 4 -> 80%
    assert.equal(result.summary.targetNilaiSlots, 5);
    assert.equal(result.summary.filledNilaiSlots, 4);
    assert.equal(result.summary.nilaiMasukPct, 80);
    // Santri nilai lengkap: s1 & s3 = 2/3 -> 66.7%
    assert.equal(result.summary.santriNilaiLengkapCount, 2);
    assert.equal(result.summary.santriNilaiLengkapPct, 66.7);

    // LJK scanned: 3 lembar dari 5 target -> 60%, 2 santri unik
    assert.equal(result.summary.ljkScannedLembarCount, 3);
    assert.equal(result.summary.ljkScannedSantriCount, 2);
    assert.equal(result.summary.ljkScanPct, 60);

    // Cabang tuntas: c2 cetak 100% & nilai 100%; c1 cetak 50% & nilai 75%
    assert.equal(result.summary.cabangCetakTuntasCount, 1);
    assert.equal(result.summary.cabangNilaiTuntasCount, 1);

    assert.equal(result.byWilayah.length, 2);
    const w1 = result.byWilayah.find((w) => w.wilayahId === 'w1');
    assert.ok(w1);
    assert.equal(w1.cetakPct, 50);
    assert.equal(w1.nilaiMasukPct, 75);
    assert.equal(w1.cabangs.length, 1);
    assert.equal(w1.cabangs[0].cabangKode, 'CBG-01');
  });

  it('mengembalikan 0 tanpa NaN ketika populasi santri kosong', () => {
    const result = buildERaporDashboardSummary({
      tahunAjaran: '2026/2027',
      semester: 'Genap',
      siswaList: [],
      riwayatList: [],
      activeMapelList: [],
      nilaiList: [],
      ljkList: [],
    });

    assert.equal(result.summary.totalSantri, 0);
    assert.equal(result.summary.cetakPct, 0);
    assert.equal(result.summary.nilaiMasukPct, 0);
    assert.equal(result.summary.santriNilaiLengkapPct, 0);
    assert.equal(result.summary.ljkScanPct, 0);
    assert.deepEqual(result.byWilayah, []);
  });

  it('menghitung lembar LJK unik per (studentId, mataPelajaranId) dan membatasi ljkScanPct maksimal 100', () => {
    const result = buildERaporDashboardSummary({
      tahunAjaran: '2026/2027',
      semester: 'Ganjil',
      siswaList: [
        {
          studentId: 's1',
          kelasId: 'k1',
          cabangId: 'c1',
          cabangKode: 'C1',
          cabangName: 'Cabang A',
          wilayahId: null,
          wilayahName: null,
          grupDaimiId: 'g1',
          jenisGrupDaimi: 'Reguler',
        },
      ],
      riwayatList: [],
      activeMapelList: [
        {
          id: 'm1',
          keaktifanGrup: [{ grupDaimiId: 'g1', jenisGrup: 'Reguler', isActive: true }],
        },
      ],
      nilaiList: [],
      ljkList: [
        { studentId: 's1', mataPelajaranId: 'm1' },
        { studentId: 's1', mataPelajaranId: 'm1' }, // duplikat scan mapel sama
        { studentId: 's1', mataPelajaranId: 'm-extra' }, // mapel ekstra di luar target
      ],
    });

    // Duplikat m1 dihitung 1, m-extra dihitung 1 -> total 2 lembar unik, tapi pct dicap 100%
    assert.equal(result.summary.ljkScannedLembarCount, 2);
    assert.equal(result.summary.ljkScannedSantriCount, 1);
    assert.equal(result.summary.ljkScanPct, 100);
    assert.equal(result.byWilayah[0].wilayahName, 'Tanpa Wilayah');
  });

  it('resolveDashboardKelasWhere memaksa scope WILAYAH dan CABANG untuk mencegah IDOR', () => {
    const wilayahWhere = resolveDashboardKelasWhere(
      { wilayahId: 'wilayah-lain', cabangId: 'cabang-1', tingkat: '8' },
      { scope: 'WILAYAH', wilayahId: 'wilayah-user' },
    );
    assert.deepEqual(wilayahWhere, {
      isActive: true,
      tingkat: '8',
      cabangId: 'cabang-1',
      cabang: { wilayahId: 'wilayah-user' },
    });

    const cabangWhere = resolveDashboardKelasWhere(
      { wilayahId: 'wilayah-lain', cabangId: 'cabang-lain' },
      { scope: 'CABANG', cabangId: 'cabang-user' },
    );
    assert.deepEqual(cabangWhere, {
      isActive: true,
      cabangId: 'cabang-user',
    });

    const globalWhere = resolveDashboardKelasWhere(
      { wilayahId: 'w1', tingkat: '10' },
      { scope: 'GLOBAL' },
    );
    assert.deepEqual(globalWhere, {
      isActive: true,
      tingkat: '10',
      cabang: { wilayahId: 'w1' },
    });
  });
});
