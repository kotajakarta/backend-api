/** Run: npx tsx --test src/modules/beasiswa-turkiye/beasiswa-turkiye-scope.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import {
  assertAksesPeserta,
  hitungDiffPaspor,
  hitungPersenKelengkapanVisa,
  hitungUsia,
  resolveGenderFilter,
  resolveGenderFilterFromUser,
} from './beasiswa-turkiye-scope.js';
import { VISA_CHECKLIST_DOCS } from './beasiswa-turkiye.constants.js';

describe('beasiswa-turkiye-scope', () => {
  it('resolveGenderFilter memetakan DAIMI ke L, KIZ ke P, dan TURKIYE/ALL ke null', () => {
    assert.equal(resolveGenderFilter(['DAIMI'], false), 'L');
    assert.equal(resolveGenderFilter(['KIZ'], false), 'P');
    assert.equal(resolveGenderFilter(['TURKIYE'], false), null);
    assert.equal(resolveGenderFilter(['DAIMI', 'KIZ'], false), null);
    assert.equal(resolveGenderFilter(['DAIMI', 'TURKIYE'], false), null);
    assert.equal(resolveGenderFilter(['ALL'], false), null);
    assert.equal(resolveGenderFilter(['DAIMI'], true), null);
  });

  it('assertAksesPeserta menolak CABANG mengakses cabang lain', () => {
    assert.throws(
      () =>
        assertAksesPeserta(
          { scope: 'CABANG', cabangId: 'cab-1', wilayahId: 'wil-1', activeScopes: ['DAIMI'] },
          { cabangId: 'cab-2', wilayahId: 'wil-1', jenisKelamin: 'L' },
        ),
      ForbiddenException,
    );

    assert.doesNotThrow(() =>
      assertAksesPeserta(
        { scope: 'CABANG', cabangId: 'cab-1', wilayahId: 'wil-1', activeScopes: ['DAIMI'] },
        { cabangId: 'cab-1', wilayahId: 'wil-1', jenisKelamin: 'P' },
      ),
    );
  });

  it('assertAksesPeserta membatasi WILAYAH sesuai wilayahId dan gender scope DAIMI/KIZ', () => {
    // Wilayah berbeda -> ditolak
    assert.throws(
      () =>
        assertAksesPeserta(
          { scope: 'WILAYAH', wilayahId: 'wil-1', activeScopes: ['TURKIYE'] },
          { cabangId: 'cab-1', wilayahId: 'wil-2', jenisKelamin: 'L' },
        ),
      ForbiddenException,
    );

    // DAIMI tidak boleh akses Putri
    assert.throws(
      () =>
        assertAksesPeserta(
          { scope: 'WILAYAH', wilayahId: 'wil-1', activeScopes: ['DAIMI'] },
          { cabangId: 'cab-1', wilayahId: 'wil-1', jenisKelamin: 'P' },
        ),
      ForbiddenException,
    );

    // KIZ tidak boleh akses Putra
    assert.throws(
      () =>
        assertAksesPeserta(
          { scope: 'WILAYAH', wilayahId: 'wil-1', activeScopes: ['KIZ'] },
          { cabangId: 'cab-1', wilayahId: 'wil-1', jenisKelamin: 'L' },
        ),
      ForbiddenException,
    );

    // TURKIYE di wilayah sama boleh akses Putra & Putri
    assert.doesNotThrow(() =>
      assertAksesPeserta(
        { scope: 'WILAYAH', wilayahId: 'wil-1', activeScopes: ['TURKIYE'] },
        { cabangId: 'cab-1', wilayahId: 'wil-1', jenisKelamin: 'P' },
      ),
    );
  });

  it('assertAksesPeserta mengizinkan GLOBAL dan AUDITOR lintas wilayah & gender', () => {
    assert.doesNotThrow(() =>
      assertAksesPeserta(
        { scope: 'GLOBAL', activeScopes: ['ALL'], isGlobalScope: true },
        { cabangId: 'cab-9', wilayahId: 'wil-9', jenisKelamin: 'P' },
      ),
    );
    assert.doesNotThrow(() =>
      assertAksesPeserta(
        { scope: 'AUDITOR', activeScopes: ['ALL'] },
        { cabangId: 'cab-9', wilayahId: 'wil-9', jenisKelamin: 'L' },
      ),
    );
  });

  it('resolveGenderFilterFromUser memprioritaskan user.genderScope dan membebaskan SUPERADMIN', () => {
    assert.equal(
      resolveGenderFilterFromUser({
        scope: 'GLOBAL',
        activeRole: { code: 'SUPERADMIN' },
        genderScope: 'L',
      }),
      null,
    );
    assert.equal(
      resolveGenderFilterFromUser({
        scope: 'GLOBAL',
        activeRole: { code: 'ADMIN_PUSAT' },
        activeScopes: ['TURKIYE_PUTRA'],
        genderScope: 'L',
      }),
      'L',
    );
    assert.equal(
      resolveGenderFilterFromUser({
        scope: 'GLOBAL',
        activeRole: { code: 'ADMIN_PUSAT' },
        activeScopes: ['TURKIYE_PUTRI'],
        genderScope: 'P',
      }),
      'P',
    );
    assert.equal(
      resolveGenderFilterFromUser({
        scope: 'WILAYAH',
        wilayahId: 'wil-1',
        activeScopes: ['TURKIYE_PUTRA'],
        genderScope: null,
      }),
      null,
    );
  });

  it('assertAksesPeserta membatasi Pusat Putra (GLOBAL+L) dan Pusat Putri (GLOBAL+P), sementara SUPERADMIN bebas', () => {
    // Pusat Putra boleh akses Putra lintas wilayah, tapi ditolak akses Putri
    assert.doesNotThrow(() =>
      assertAksesPeserta(
        { scope: 'GLOBAL', activeRole: { code: 'ADMIN_PUSAT' }, activeScopes: ['TURKIYE_PUTRA'], genderScope: 'L' },
        { cabangId: 'cab-9', wilayahId: 'wil-9', jenisKelamin: 'L' },
      ),
    );
    assert.throws(
      () =>
        assertAksesPeserta(
          { scope: 'GLOBAL', activeRole: { code: 'ADMIN_PUSAT' }, activeScopes: ['TURKIYE_PUTRA'], genderScope: 'L' },
          { cabangId: 'cab-9', wilayahId: 'wil-9', jenisKelamin: 'P' },
        ),
      ForbiddenException,
    );

    // Pusat Putri boleh akses Putri lintas wilayah, tapi ditolak akses Putra
    assert.doesNotThrow(() =>
      assertAksesPeserta(
        { scope: 'GLOBAL', activeRole: { code: 'ADMIN_PUSAT' }, activeScopes: ['TURKIYE_PUTRI'], genderScope: 'P' },
        { cabangId: 'cab-3', wilayahId: 'wil-2', jenisKelamin: 'P' },
      ),
    );
    assert.throws(
      () =>
        assertAksesPeserta(
          { scope: 'GLOBAL', activeRole: { code: 'ADMIN_PUSAT' }, activeScopes: ['TURKIYE_PUTRI'], genderScope: 'P' },
          { cabangId: 'cab-3', wilayahId: 'wil-2', jenisKelamin: 'L' },
        ),
      ForbiddenException,
    );

    // SUPERADMIN bebas akses semua
    assert.doesNotThrow(() =>
      assertAksesPeserta(
        { scope: 'GLOBAL', activeRole: { code: 'SUPERADMIN' }, activeScopes: ['TURKIYE_PUTRA'], genderScope: 'L' },
        { cabangId: 'cab-3', wilayahId: 'wil-2', jenisKelamin: 'P' },
      ),
    );

    // CABANG dengan genderScope eksplisit L ditolak akses P di cabangnya
    assert.throws(
      () =>
        assertAksesPeserta(
          { scope: 'CABANG', cabangId: 'cab-1', wilayahId: 'wil-1', genderScope: 'L' },
          { cabangId: 'cab-1', wilayahId: 'wil-1', jenisKelamin: 'P' },
        ),
      ForbiddenException,
    );
  });

  it('hitungPersenKelengkapanVisa menghitung tepat dari 18 item', () => {
    assert.equal(VISA_CHECKLIST_DOCS.length, 16);

    const kosong = hitungPersenKelengkapanVisa(
      { hardCopyFotoBiometrik: false, jenisSuratIzinWali: null },
      [],
    );
    assert.deepEqual(kosong, { lengkap: 0, total: 18, persentase: 0 });

    const setengah = hitungPersenKelengkapanVisa(
      { hardCopyFotoBiometrik: true, jenisSuratIzinWali: '<18 Notaris' },
      VISA_CHECKLIST_DOCS.slice(0, 7).map((kode) => ({
        jenisBerkas: kode,
        statusVerifikasi: 'MENUNGGU',
      })),
    );
    assert.deepEqual(setengah, { lengkap: 9, total: 18, persentase: 50 });

    const penuh = hitungPersenKelengkapanVisa(
      { hardCopyFotoBiometrik: true, jenisSuratIzinWali: '>18 Non-Notaris' },
      VISA_CHECKLIST_DOCS.map((kode) => ({
        jenisBerkas: kode,
        statusVerifikasi: 'VALID',
      })),
    );
    assert.deepEqual(penuh, { lengkap: 18, total: 18, persentase: 100 });

    // Custom requiredBerkas per Jenis Visa (mis. Short-Term Visa 4 berkas)
    const custom = hitungPersenKelengkapanVisa(
      { hardCopyFotoBiometrik: false, jenisSuratIzinWali: null },
      [
        { jenisBerkas: 'PASPOR', statusVerifikasi: 'VALID' },
        { jenisBerkas: 'RESERVASI_TIKET', statusVerifikasi: 'MENUNGGU' },
      ],
      ['PASPOR', 'RESERVASI_TIKET', 'KK', 'ENTRY_FORM_TURKI', 'SCAN_VISA'],
    );
    assert.deepEqual(custom, { lengkap: 2, total: 4, persentase: 50 });
  });

  it('hitungUsia menghitung usia akurat berdasarkan tanggal lahir', () => {
    assert.equal(hitungUsia(null, new Date('2026-11-18')), null);
    assert.equal(hitungUsia(new Date('2008-11-18'), new Date('2026-11-18')), 18);
    assert.equal(hitungUsia(new Date('2008-11-19'), new Date('2026-11-18')), 17);
  });

  it('hitungDiffPaspor mengembalikan diff field paspor yang berubah dan mengabaikan nilai sama', () => {
    const sama = hitungDiffPaspor(
      {
        namaDepanPaspor: 'AHMAD',
        namaBelakangPaspor: null,
        nomorPaspor: 'X123456',
        tempatLahirPaspor: 'BANDUNG',
        tanggalLahirPaspor: new Date('2007-05-10T00:00:00.000Z'),
        tanggalTerbitPaspor: null,
        tanggalExpiredPaspor: new Date('2030-01-01T00:00:00.000Z'),
        kantorPenerbitPaspor: 'Kanim Bandung',
      },
      {
        namaDepanPaspor: 'AHMAD',
        namaBelakangPaspor: '',
        nomorPaspor: 'X123456',
        tempatLahirPaspor: 'BANDUNG',
        tanggalLahirPaspor: new Date('2007-05-10T12:00:00.000Z'),
        tanggalTerbitPaspor: null,
        tanggalExpiredPaspor: new Date('2030-01-01T00:00:00.000Z'),
        kantorPenerbitPaspor: 'Kanim Bandung',
      },
    );
    assert.deepEqual(sama, []);

    const berubah = hitungDiffPaspor(
      {
        namaDepanPaspor: 'AHMAD',
        namaBelakangPaspor: 'FAUZI',
        nomorPaspor: 'X123456',
        tempatLahirPaspor: 'BANDUNG',
        tanggalLahirPaspor: new Date('2007-05-10T00:00:00.000Z'),
        tanggalTerbitPaspor: null,
        tanggalExpiredPaspor: null,
        kantorPenerbitPaspor: null,
      },
      {
        namaDepanPaspor: 'AHMAD',
        namaBelakangPaspor: 'FAUZI',
        nomorPaspor: 'X999999',
        tempatLahirPaspor: 'JAKARTA',
        tanggalLahirPaspor: new Date('2007-05-11T00:00:00.000Z'),
        tanggalTerbitPaspor: new Date('2025-02-01T00:00:00.000Z'),
        tanggalExpiredPaspor: null,
        kantorPenerbitPaspor: 'Kanim Jakarta',
      },
    );
    assert.deepEqual(berubah, [
      { field: 'nomorPaspor', label: 'Nomor Paspor', lama: 'X123456', baru: 'X999999' },
      { field: 'tempatLahirPaspor', label: 'Tempat Lahir Paspor', lama: 'BANDUNG', baru: 'JAKARTA' },
      { field: 'tanggalLahirPaspor', label: 'Tanggal Lahir Paspor', lama: '2007-05-10', baru: '2007-05-11' },
      { field: 'tanggalTerbitPaspor', label: 'Tanggal Terbit Paspor', lama: null, baru: '2025-02-01' },
      { field: 'kantorPenerbitPaspor', label: 'Kantor Imigrasi Penerbit', lama: null, baru: 'Kanim Jakarta' },
    ]);
  });
});
