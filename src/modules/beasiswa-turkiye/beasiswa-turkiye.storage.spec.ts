/** Run: npx tsx --test src/modules/beasiswa-turkiye/beasiswa-turkiye.storage.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  MAX_BERKAS_TURKIYE_BYTES,
  bacaBerkasTurkiye,
  hapusBerkasTurkiye,
  resolveSafeBerkasPath,
  simpanBerkasTurkiye,
  validasiBerkasTurkiye,
  type BerkasTurkiyeObjectStorage,
} from './beasiswa-turkiye.storage.js';

const PDF_BUFFER = Buffer.from('%PDF-1.4\n%test\n');

function createFakeMinio(): {
  minio: BerkasTurkiyeObjectStorage;
  store: Map<string, Buffer>;
} {
  const store = new Map<string, Buffer>();
  const minio: BerkasTurkiyeObjectStorage = {
    async uploadBuffer(objectKey, buffer) {
      store.set(objectKey, Buffer.from(buffer));
      return { bucket: 'test-bucket', key: objectKey, url: `/uploads/${objectKey}` };
    },
    async getObjectBuffer(objectKey) {
      return store.get(objectKey) ?? null;
    },
    async deleteObject(objectKey) {
      store.delete(objectKey);
    },
  };
  return { minio, store };
}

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

  it('resolveSafeBerkasPath mencegah path traversal dan mengarah ke folder uploads/beasiswa-turkiye', () => {
    assert.throws(() => resolveSafeBerkasPath('../../etc/passwd'), BadRequestException);
    const safe = resolveSafeBerkasPath('peserta-1/PASPOR_123.pdf');
    const expectedSuffix = path.join('uploads', 'beasiswa-turkiye', 'peserta-1', 'PASPOR_123.pdf');
    assert.ok(safe.endsWith(expectedSuffix), `Expected "${safe}" to end with "${expectedSuffix}"`);
  });

  it('simpanBerkasTurkiye, bacaBerkasTurkiye, dan hapusBerkasTurkiye menggunakan MinIO saat tersedia', async () => {
    const { minio, store } = createFakeMinio();
    const { relativePath } = await simpanBerkasTurkiye(
      'peserta-abc',
      'PASPOR',
      {
        originalname: 'paspor.pdf',
        mimetype: 'application/pdf',
        size: PDF_BUFFER.length,
        buffer: PDF_BUFFER,
      },
      minio,
    );

    assert.equal(store.size, 1);
    assert.ok(store.has(`beasiswa-turkiye/${relativePath}`));

    const readBack = await bacaBerkasTurkiye(relativePath, minio);
    assert.deepEqual(readBack, PDF_BUFFER);

    await hapusBerkasTurkiye(relativePath, minio);
    assert.equal(store.size, 0);
    await assert.rejects(() => bacaBerkasTurkiye(relativePath, minio), NotFoundException);
  });

  it('simpanBerkasTurkiye menolak konten file yang magic bytes-nya tidak sesuai ekstensi', async () => {
    const { minio } = createFakeMinio();
    const fakePdf = Buffer.from('<script>alert(1)</script>');
    await assert.rejects(
      () =>
        simpanBerkasTurkiye(
          'peserta-abc',
          'PASPOR',
          {
            originalname: 'paspor.pdf',
            mimetype: 'application/pdf',
            size: fakePdf.length,
            buffer: fakePdf,
          },
          minio,
        ),
      BadRequestException,
    );
  });
});
