import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  REMEDIAL_KKM,
  resolveEffectiveLjkTipeUjian,
  evaluateRemedialNilaiUpdate,
} from './remedial.helper.js';

describe('remedial.helper', () => {
  describe('resolveEffectiveLjkTipeUjian', () => {
    it('mengunci user cabang ke TRY_OUT ketika mode global Pusat adalah TRY_OUT', () => {
      assert.equal(
        resolveEffectiveLjkTipeUjian({
          isGlobalUser: false,
          activeLjkMode: 'TRY_OUT',
          requestedTipeUjian: 'REMEDIAL',
        }),
        'TRY_OUT',
      );
      assert.equal(
        resolveEffectiveLjkTipeUjian({
          isGlobalUser: false,
          activeLjkMode: 'TRY_OUT',
          requestedTipeUjian: 'UJIAN_ASLI',
        }),
        'TRY_OUT',
      );
    });

    it('mengizinkan user cabang memilih REMEDIAL secara paralel saat mode global adalah UJIAN_ASLI', () => {
      assert.equal(
        resolveEffectiveLjkTipeUjian({
          isGlobalUser: false,
          activeLjkMode: 'UJIAN_ASLI',
          requestedTipeUjian: 'REMEDIAL',
        }),
        'REMEDIAL',
      );
      assert.equal(
        resolveEffectiveLjkTipeUjian({
          isGlobalUser: false,
          activeLjkMode: 'UJIAN_ASLI',
          requestedTipeUjian: 'UJIAN_ASLI',
        }),
        'UJIAN_ASLI',
      );
      assert.equal(
        resolveEffectiveLjkTipeUjian({
          isGlobalUser: false,
          activeLjkMode: 'UJIAN_ASLI',
          requestedTipeUjian: 'TRY_OUT',
        }),
        'UJIAN_ASLI',
      );
    });

    it('mengizinkan user GLOBAL memilih semua mode (TRY_OUT, UJIAN_ASLI, REMEDIAL)', () => {
      assert.equal(
        resolveEffectiveLjkTipeUjian({
          isGlobalUser: true,
          activeLjkMode: 'TRY_OUT',
          requestedTipeUjian: 'REMEDIAL',
        }),
        'REMEDIAL',
      );
    });
  });

  describe('evaluateRemedialNilaiUpdate', () => {
    it('menolak remedial jika siswa belum memiliki nilai awal', () => {
      const res = evaluateRemedialNilaiUpdate({
        currentNilaiAkhir: null,
        skorRemedial: 80,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.reason, 'BELUM_ADA_NILAI_AWAL');
    });

    it('menolak remedial jika nilai siswa sudah >= 75 (sudah tuntas)', () => {
      const res = evaluateRemedialNilaiUpdate({
        currentNilaiAkhir: 75,
        skorRemedial: 90,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.reason, 'SUDAH_TUNTAS');
    });

    it('memotong nilai remedial > 75 (misal 90) menjadi tepat 75 (KKM) dan status TUNTAS', () => {
      const res = evaluateRemedialNilaiUpdate({
        currentNilaiAkhir: 60,
        skorRemedial: 90,
      });
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.nilaiAkhirBaru, REMEDIAL_KKM);
        assert.equal(res.nilaiAwal, 60);
        assert.equal(res.nilaiRemedialTerbaik, 90);
        assert.equal(res.jumlahRemedial, 1);
        assert.equal(res.isTuntas, true);
        assert.equal(res.statusRemedial, 'TUNTAS');
        assert.equal(res.predikat, 'C+');
      }
    });

    it('mempertahankan nilai sebelumnya (60) jika skor remedial lebih rendah (45) dan status WAJIB_REMEDIAL_LAGI', () => {
      const res = evaluateRemedialNilaiUpdate({
        currentNilaiAkhir: 60,
        skorRemedial: 45,
      });
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.nilaiAkhirBaru, 60);
        assert.equal(res.nilaiAwal, 60);
        assert.equal(res.nilaiRemedialTerbaik, 45);
        assert.equal(res.jumlahRemedial, 1);
        assert.equal(res.isTuntas, false);
        assert.equal(res.statusRemedial, 'WAJIB_REMEDIAL_LAGI');
      }
    });

    it('menaikkan nilai ke 68 jika awal 60 dan remedial 68, namun tetap WAJIB_REMEDIAL_LAGI', () => {
      const res = evaluateRemedialNilaiUpdate({
        currentNilaiAkhir: 60,
        currentNilaiAwal: 60,
        currentNilaiRemedial: 45,
        currentJumlahRemedial: 1,
        skorRemedial: 68,
      });
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.nilaiAkhirBaru, 68);
        assert.equal(res.nilaiAwal, 60);
        assert.equal(res.nilaiRemedialTerbaik, 68);
        assert.equal(res.jumlahRemedial, 2);
        assert.equal(res.isTuntas, false);
        assert.equal(res.statusRemedial, 'WAJIB_REMEDIAL_LAGI');
      }
    });
  });
});
