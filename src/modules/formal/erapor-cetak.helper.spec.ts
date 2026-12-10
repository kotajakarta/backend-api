import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCetakRaporEligibility,
  type MapelActiveForCetak,
} from './erapor-cetak.helper.js';

const sampleMapel: MapelActiveForCetak[] = [
  {
    id: 'm1',
    name: 'Matematika',
    keaktifanGrup: [
      { grupDaimiId: 'g-tahfidz', isActive: true, grupDaimi: { jenis: 'HAFIZLIK', name: 'Hafizlik' } },
      { grupDaimiId: 'g-reguler', isActive: true, grupDaimi: { jenis: 'REGULER', name: 'Reguler' } },
    ],
  },
  {
    id: 'm2',
    name: 'Fiqih',
    keaktifanGrup: [
      { grupDaimiId: 'g-tahfidz', isActive: false, grupDaimi: { jenis: 'HAFIZLIK', name: 'Hafizlik' } },
      { grupDaimiId: 'g-reguler', isActive: true, grupDaimi: { jenis: 'REGULER', name: 'Reguler' } },
    ],
  },
];

describe('erapor-cetak.helper', () => {
  it('menandai tidak lengkap jika siswa belum memiliki grup daimi meskipun nilai kosong', () => {
    const result = evaluateCetakRaporEligibility({
      grupDaimiId: null,
      rawJenisGrupDaimi: null,
      allMapelActive: sampleMapel,
      filledMapelIds: new Set<string>(),
    });

    assert.equal(result.hasGrupDaimi, false);
    assert.equal(result.jenisGrupDaimi, '-');
    assert.equal(result.totalMapelAktif, 0);
    assert.equal(result.isLengkap, false);
    assert.deepEqual(result.mapelBelumDiisi, []);
  });

  it('menandai tidak lengkap jika jenis grup daimi hanya tanda strip atau spasi', () => {
    const result = evaluateCetakRaporEligibility({
      grupDaimiId: null,
      rawJenisGrupDaimi: ' - ',
      allMapelActive: sampleMapel,
      filledMapelIds: new Set<string>(),
    });

    assert.equal(result.hasGrupDaimi, false);
    assert.equal(result.jenisGrupDaimi, '-');
    assert.equal(result.isLengkap, false);
  });

  it('menandai tidak lengkap jika siswa punya grup daimi tetapi belum ada mapel aktif untuk grup tersebut', () => {
    const result = evaluateCetakRaporEligibility({
      grupDaimiId: 'g-kosong',
      rawJenisGrupDaimi: 'KHUSUS',
      allMapelActive: sampleMapel,
      filledMapelIds: new Set<string>(),
    });

    assert.equal(result.hasGrupDaimi, true);
    assert.equal(result.jenisGrupDaimi, 'KHUSUS');
    assert.equal(result.totalMapelAktif, 0);
    assert.equal(result.isLengkap, false);
    assert.deepEqual(result.mapelBelumDiisi, []);
  });

  it('menandai tidak lengkap jika ada mapel aktif grup daimi yang belum terisi nilainya', () => {
    const result = evaluateCetakRaporEligibility({
      grupDaimiId: 'g-reguler',
      rawJenisGrupDaimi: 'REGULER',
      allMapelActive: sampleMapel,
      filledMapelIds: new Set<string>(['m1']),
    });

    assert.equal(result.hasGrupDaimi, true);
    assert.equal(result.totalMapelAktif, 2);
    assert.equal(result.isLengkap, false);
    assert.deepEqual(result.mapelBelumDiisi, ['Fiqih']);
  });

  it('menandai lengkap jika siswa punya grup daimi dan semua mapel aktifnya sudah bernilai', () => {
    const result = evaluateCetakRaporEligibility({
      grupDaimiId: 'g-tahfidz',
      rawJenisGrupDaimi: 'HAFIZLIK',
      allMapelActive: sampleMapel,
      filledMapelIds: new Set<string>(['m1']),
    });

    assert.equal(result.hasGrupDaimi, true);
    assert.equal(result.totalMapelAktif, 1);
    assert.equal(result.isLengkap, true);
    assert.deepEqual(result.mapelBelumDiisi, []);
  });

  it('cocokkan grup daimi berdasarkan normalisasi huruf Turki meskipun grupDaimiId kosong', () => {
    const result = evaluateCetakRaporEligibility({
      grupDaimiId: null,
      rawJenisGrupDaimi: 'Hafızlık',
      allMapelActive: sampleMapel,
      filledMapelIds: new Set<string>(['m1']),
    });

    assert.equal(result.hasGrupDaimi, true);
    assert.equal(result.totalMapelAktif, 1);
    assert.equal(result.isLengkap, true);
  });
});
