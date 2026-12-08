import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSistemHafizlik,
  calculateHafalanTotal,
  formatNamaPondokPesantren,
  formatAlamatLembaga,
} from './rapor-hafalan.helper.js';

describe('rapor-hafalan.helper', () => {
  it('normalizeSistemHafizlik hanya menerima SISTEM_BARU atau fallback ke SISTEM_LAMA', () => {
    assert.equal(normalizeSistemHafizlik('SISTEM_BARU'), 'SISTEM_BARU');
    assert.equal(normalizeSistemHafizlik('SISTEM_LAMA'), 'SISTEM_LAMA');
    assert.equal(normalizeSistemHafizlik(undefined), 'SISTEM_LAMA');
    assert.equal(normalizeSistemHafizlik('INVALID'), 'SISTEM_LAMA');
  });

  it('calculateHafalanTotal menghitung Sistem Lama dan menambahkan +5 juz pada Sistem Baru', () => {
    assert.deepEqual(calculateHafalanTotal(12, 25, 'SISTEM_LAMA'), {
      jumlahJuz: 17,
      jumlahHalaman: 15,
    });
    assert.deepEqual(calculateHafalanTotal(12, 25, 'SISTEM_BARU'), {
      jumlahJuz: 22,
      jumlahHalaman: 15,
    });
    assert.deepEqual(calculateHafalanTotal(null, 25, 'SISTEM_BARU'), {
      jumlahJuz: null,
      jumlahHalaman: null,
    });
  });

  it('formatNamaPondokPesantren menambahkan prefix Pondok Pesantren hanya jika belum diawali PP / Pondok Pesantren', () => {
    assert.equal(formatNamaPondokPesantren('Sulaimaniyah Jakarta'), 'Pondok Pesantren Sulaimaniyah Jakarta');
    assert.equal(formatNamaPondokPesantren('Pondok Pesantren Tahfidz Al-Falah'), 'Pondok Pesantren Tahfidz Al-Falah');
    assert.equal(formatNamaPondokPesantren('PP Darussalam'), 'PP Darussalam');
    assert.equal(formatNamaPondokPesantren('PP. Al-Ikhlas'), 'PP. Al-Ikhlas');
    assert.equal(formatNamaPondokPesantren('  '), '');
  });

  it('formatAlamatLembaga memprioritaskan alamat lembaga muadalah, fallback ke cabang, dan menggunakan Title Case', () => {
    assert.equal(
      formatAlamatLembaga(
        { alamatDetail: 'JL. RAYA NO. 1 RT 01/RW 02', kecamatan: 'CIPINANG', kabupaten: 'KOTA JAKARTA TIMUR', provinsi: 'DKI JAKARTA' },
        { alamatJalan: 'Jl. Cabang' },
      ),
      'Jl. Raya No. 1 RT 01/RW 02, Cipinang, Kota Jakarta Timur, DKI Jakarta',
    );
    assert.equal(
      formatAlamatLembaga(null, { alamatJalan: 'JL. CABANG 2', alamatKabName: 'KAB. BANDUNG' }),
      'Jl. Cabang 2, Kab. Bandung',
    );
  });
});
