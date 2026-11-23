/** Run: npx tsx --test src/modules/tes-iq/tes-iq-scoring.util.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NORMA_IQ_60,
  hitungSkorMentahIq,
  hitungUsiaSaatTes,
  konversiSkorKeIq,
  stripSensitiveScoreForNonAdmin,
} from './tes-iq-scoring.util.js';

describe('tes-iq-scoring.util', () => {
  it('hitungUsiaSaatTes menghitung usia akurat dengan memperhitungkan bulan & tanggal', () => {
    const ref = new Date('2026-11-21T00:00:00Z');
    assert.equal(hitungUsiaSaatTes(new Date('2012-11-21T00:00:00Z'), ref), 14);
    assert.equal(hitungUsiaSaatTes(new Date('2012-11-22T00:00:00Z'), ref), 13);
    assert.equal(hitungUsiaSaatTes(null, ref), null);
  });

  it('hitungSkorMentahIq menghitung benar, salah, kosong dan menganggap jawaban ganda selalu salah', () => {
    const key = { '1': 'A', '2': 'B', '3': 'C', '4': 'D', '5': 'A' };
    const ans = { '1': 'A', '2': 'A,B', '3': '', '4': 'd', '5': 'B' };
    const res = hitungSkorMentahIq(ans, key, 5);
    assert.deepEqual(res, {
      jumlahBenar: 2,
      jumlahSalah: 2,
      jumlahKosong: 1,
    });
  });

  it('konversiSkorKeIq memilih norma sesuai rentang usia dan skor mentah', () => {
    const norma = [
      { usiaMin: 10, usiaMax: 12, skorMentahMin: 40, skorMentahMax: 49, nilaiIq: 120, kategori: 'Superior' },
      { usiaMin: 13, usiaMax: 15, skorMentahMin: 40, skorMentahMax: 49, nilaiIq: 112, kategori: 'Di Atas Rata-rata' },
      { usiaMin: 13, usiaMax: 15, skorMentahMin: 50, skorMentahMax: 60, nilaiIq: 130, kategori: 'Sangat Superior' },
    ];
    assert.deepEqual(konversiSkorKeIq(45, 11, norma), { nilaiIq: 120, kategoriIq: 'Superior' });
    assert.deepEqual(konversiSkorKeIq(45, 14, norma), { nilaiIq: 112, kategoriIq: 'Di Atas Rata-rata' });
    assert.deepEqual(konversiSkorKeIq(55, 14, norma), { nilaiIq: 130, kategoriIq: 'Sangat Superior' });
  });

  it('konversiSkorKeIq fallback ke rentang usia terdekat bila usia tidak tersedia atau di luar tabel', () => {
    const res = konversiSkorKeIq(52, null, DEFAULT_NORMA_IQ_60);
    assert.ok(res.nilaiIq !== null && res.nilaiIq >= 115);
    assert.ok(res.kategoriIq !== null);
  });

  it('stripSensitiveScoreForNonAdmin menghapus total kunci jawaban, skor mentah, dan IQ untuk akun CABANG', () => {
    const full = {
      nisLokal: '12345',
      jawaban: { '1': 'A' },
      answerKey: { '1': 'A' },
      jumlahBenar: 50,
      jumlahSalah: 8,
      jumlahKosong: 2,
      nilaiIq: 125,
      kategoriIq: 'Superior',
    };
    const cabangView = stripSensitiveScoreForNonAdmin(full, 'CABANG');
    assert.equal('answerKey' in cabangView, false);
    assert.equal('jumlahBenar' in cabangView, false);
    assert.equal('jumlahSalah' in cabangView, false);
    assert.equal('jumlahKosong' in cabangView, false);
    assert.equal('nilaiIq' in cabangView, false);
    assert.equal('kategoriIq' in cabangView, false);
    assert.equal(cabangView.nisLokal, '12345');

    const adminView = stripSensitiveScoreForNonAdmin(full, 'GLOBAL');
    assert.equal(adminView.nilaiIq, 125);
    assert.equal(adminView.jumlahBenar, 50);
  });
});
