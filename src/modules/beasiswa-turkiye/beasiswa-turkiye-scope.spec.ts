/** Run: npx tsx --test src/modules/beasiswa-turkiye/beasiswa-turkiye-scope.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import {
  assertAksesPeserta,
  hitungPersenKelengkapanVisa,
  hitungUsia,
  resolveGenderFilter,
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
  });

  it('hitungUsia menghitung usia akurat berdasarkan tanggal lahir', () => {
    assert.equal(hitungUsia(null, new Date('2026-11-18')), null);
    assert.equal(hitungUsia(new Date('2008-11-18'), new Date('2026-11-18')), 18);
    assert.equal(hitungUsia(new Date('2008-11-19'), new Date('2026-11-18')), 17);
  });
});
