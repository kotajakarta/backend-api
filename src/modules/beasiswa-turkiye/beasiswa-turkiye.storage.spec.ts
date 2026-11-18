/** Run: npx tsx --test src/modules/beasiswa-turkiye/beasiswa-turkiye.storage.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import {
  MAX_BERKAS_TURKIYE_BYTES,
  resolveSafeBerkasPath,
  validasiBerkasTurkiye,
} from './beasiswa-turkiye.storage.js';

describe('beasiswa-turkiye.storage', () => {
  it('validasiBerkasTurkiye menerima PDF dan gambar di bawah batas ukuran', () => {
    assert.doesNotThrow(() =>
      validasiBerkasTurkiye({
        originalname: 'paspor.pdf',
        mimetype: 'application/pdf',
        size: 1024,
      }),
    );
    assert.doesNotThrow(() =>
      validasiBerkasTurkiye({
        originalname: 'foto.jpg',
        mimetype: 'image/jpeg',
        size: MAX_BERKAS_TURKIYE_BYTES,
      }),
    );
  });

  it('validasiBerkasTurkiye menolak ekstensi terlarang atau file terlalu besar', () => {
    assert.throws(
      () =>
        validasiBerkasTurkiye({
          originalname: 'script.exe',
          mimetype: 'application/octet-stream',
          size: 500,
        }),
      BadRequestException,
    );
    assert.throws(
      () =>
        validasiBerkasTurkiye({
          originalname: 'paspor.pdf',
          mimetype: 'application/pdf',
          size: MAX_BERKAS_TURKIYE_BYTES + 1,
        }),
      BadRequestException,
    );
  });

  it('resolveSafeBerkasPath mencegah path traversal', () => {
    assert.throws(() => resolveSafeBerkasPath('../../etc/passwd'), BadRequestException);
    const safe = resolveSafeBerkasPath('peserta-1/PASPOR_123.pdf');
    assert.ok(safe.endsWith('peserta-1/PASPOR_123.pdf') || safe.endsWith('peserta-1\\PASPOR_123.pdf'));
  });
});
