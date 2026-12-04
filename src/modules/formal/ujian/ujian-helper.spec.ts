import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTingkat,
  isTingkatMatch,
  buildUjianKelasWhereClause,
  validateImageMagicBytes,
  validateLampiranMagicBytes,
  validateBapDocumentMagicBytes,
  isValidBapDocumentCategory,
  validateBapSubmitRequirements,
  computeUjianDashboardStats,
  computeUjianDashboardHarianStats,
  normalizeJenisGrupDaimi,
  toDateKey,
  parseDateOnlyUtc,
  getMaxBapHarianDocuments,
  computeStudentKelengkapanPercent,
} from './ujian-helper.js';

describe('ujian-helper', () => {
  it('normalizeTingkat extracts numeric grade from various formats', () => {
    assert.equal(normalizeTingkat('10'), '10');
    assert.equal(normalizeTingkat('Kelas 10'), '10');
    assert.equal(normalizeTingkat('10-IPA-1'), '10');
    assert.equal(normalizeTingkat('kelas 7 a'), '7');
    assert.equal(normalizeTingkat(''), '');
    assert.equal(normalizeTingkat(null), '');
  });

  it('buildUjianKelasWhereClause locks CABANG and WALI_KELAS scopes strictly', () => {
    const cabangWhere = buildUjianKelasWhereClause(
      { scope: 'CABANG', cabangId: 'cab-1' },
      { cabangId: 'cab-other', wilayahId: 'wil-other' },
    ) as { AND: Record<string, unknown>[] };

    assert.ok(cabangWhere.AND.some((c) => c.cabangId === 'cab-1'));
    assert.ok(!cabangWhere.AND.some((c) => c.cabangId === 'cab-other'));

    const waliWhere = buildUjianKelasWhereClause(
      { scope: 'WALI_KELAS', cabangId: 'cab-1', staffId: 'staff-9' },
      { cabangId: 'cab-other' },
    ) as { AND: Record<string, unknown>[] };

    assert.ok(waliWhere.AND.some((c) => c.cabangId === 'cab-1'));
    assert.ok(waliWhere.AND.some((c) => c.waliKelasId === 'staff-9'));
  });

  it('buildUjianKelasWhereClause locks WILAYAH scope and allows GLOBAL filtering', () => {
    const wilWhere = buildUjianKelasWhereClause(
      { scope: 'WILAYAH', wilayahId: 'wil-1' },
      { wilayahId: 'wil-other', cabangId: 'cab-2' },
    ) as { AND: Record<string, unknown>[] };

    assert.ok(wilWhere.AND.some((c) => JSON.stringify(c) === JSON.stringify({ cabang: { wilayahId: 'wil-1' } })));
    assert.ok(wilWhere.AND.some((c) => c.cabangId === 'cab-2'));

    const globalWhere = buildUjianKelasWhereClause(
      { scope: 'GLOBAL' },
      { wilayahId: 'wil-2', cabangId: 'cab-3' },
    ) as { AND: Record<string, unknown>[] };

    assert.ok(globalWhere.AND.some((c) => JSON.stringify(c) === JSON.stringify({ cabang: { wilayahId: 'wil-2' } })));
    assert.ok(globalWhere.AND.some((c) => c.cabangId === 'cab-3'));

    const deniedWhere = buildUjianKelasWhereClause({ scope: 'UNKNOWN' }, {}) as {
      AND: Record<string, unknown>[];
    };
    assert.ok(deniedWhere.AND.some((c) => c.id === '__UNAUTHORIZED__'));
  });

  it('validateImageMagicBytes accepts valid JPEG/PNG/WEBP and rejects fake files', () => {
    const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const webpBuf = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const htmlBuf = Buffer.from('<html><script>alert(1)</script></html>');
    const pdfBuf = Buffer.from('%PDF-1.4\n');

    assert.equal(validateImageMagicBytes(jpegBuf, 'image/jpeg'), true);
    assert.equal(validateImageMagicBytes(pngBuf, 'image/png'), true);
    assert.equal(validateImageMagicBytes(webpBuf, 'image/webp'), true);
    assert.equal(validateImageMagicBytes(htmlBuf, 'image/jpeg'), false);
    assert.equal(validateImageMagicBytes(pdfBuf, 'image/png'), false);
    assert.equal(validateImageMagicBytes(jpegBuf, 'application/pdf'), false);
  });

  it('computeUjianDashboardStats aggregates target BAP, submitted BAP, and attendance', () => {
    const jadwals = [
      { id: 'j1', tingkat: '10' },
      { id: 'j2', tingkat: '11' },
    ];
    const kelasList = [
      { id: 'k1', name: '10-A', tingkat: 'Kelas 10', cabangId: 'c1', cabangName: 'Cabang A' },
      { id: 'k2', name: '10-B', tingkat: '10', cabangId: 'c1', cabangName: 'Cabang A' },
      { id: 'k3', name: '11-A', tingkat: '11', cabangId: 'c2', cabangName: 'Cabang B' },
    ];
    const baps = [
      {
        jadwalUjianId: 'j1',
        kelasId: 'k1',
        cabangId: 'c1',
        status: 'SUBMITTED',
        absensi: [
          { status: 'HADIR' },
          { status: 'HADIR' },
          { status: 'SAKIT' },
        ],
      },
      {
        jadwalUjianId: 'j1',
        kelasId: 'k2',
        cabangId: 'c1',
        status: 'DRAFT',
        absensi: [
          { status: 'HADIR' },
          { status: 'ALPA' },
        ],
      },
    ];

    const stats = computeUjianDashboardStats(jadwals, kelasList, baps);

    assert.equal(stats.totalJadwal, 2);
    assert.equal(stats.targetBap, 3); // j1*(k1,k2) + j2*(k3)
    assert.equal(stats.bapSubmitted, 1);
    assert.equal(stats.bapDraft, 1);
    assert.equal(stats.bapBelumDiisi, 1);
    assert.equal(stats.kelengkapanPct, 33.3);
    assert.equal(stats.hadir, 3);
    assert.equal(stats.sakit, 1);
    assert.equal(stats.izin, 0);
    assert.equal(stats.alpa, 1);
    assert.equal(stats.kehadiranPct, 60);
    assert.equal(stats.perCabang.length, 2);
    assert.equal(stats.perCabang[0].cabangName, 'Cabang A');
    assert.equal(stats.perCabang[0].targetBap, 2);
    assert.equal(stats.perCabang[0].bapSubmitted, 1);
  });

  it('isTingkatMatch and computeUjianDashboardStats support SEMUA tingkat for all classes', () => {
    assert.equal(normalizeTingkat('semua'), 'SEMUA');
    assert.equal(isTingkatMatch('SEMUA', 'Kelas 7'), true);
    assert.equal(isTingkatMatch('SEMUA', '12'), true);
    assert.equal(isTingkatMatch('10', '11'), false);

    const stats = computeUjianDashboardStats(
      [{ id: 'j-all', tingkat: 'SEMUA' }],
      [
        { id: 'k1', name: '7-A', tingkat: '7', cabangId: 'c1', cabangName: 'Cabang A' },
        { id: 'k2', name: '10-A', tingkat: '10', cabangId: 'c1', cabangName: 'Cabang A' },
        { id: 'k3', name: '12-A', tingkat: '12', cabangId: 'c2', cabangName: 'Cabang B' },
      ],
      [],
    );
    assert.equal(stats.targetBap, 3);
    assert.equal(stats.bapBelumDiisi, 3);
  });

  it('validateLampiranMagicBytes accepts valid PDF/DOCX/image and rejects fake files', () => {
    assert.equal(validateLampiranMagicBytes(Buffer.from('%PDF-1.7\n'), '.pdf'), true);
    assert.equal(validateLampiranMagicBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04]), '.docx'), true);
    assert.equal(validateLampiranMagicBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04]), '.xlsx'), true);
    assert.equal(validateLampiranMagicBytes(Buffer.from('<html>evil</html>'), '.pdf'), false);
    assert.equal(validateLampiranMagicBytes(Buffer.from('#!/bin/sh'), '.docx'), false);
  });

  it('normalizeJenisGrupDaimi trims, drops empty, dedupes preserving order', () => {
    assert.deepEqual(normalizeJenisGrupDaimi([' Grup A ', 'Grup A', '', '  ', 'Grup B']), ['Grup A', 'Grup B']);
    assert.deepEqual(normalizeJenisGrupDaimi([]), []);
    assert.deepEqual(normalizeJenisGrupDaimi(undefined), []);
    assert.deepEqual(normalizeJenisGrupDaimi(null), []);
    assert.deepEqual(normalizeJenisGrupDaimi(['Grup A', 5, null]), ['Grup A']);
  });

  it('isValidBapDocumentCategory accepts only bap and absensi', () => {
    assert.equal(isValidBapDocumentCategory('bap'), true);
    assert.equal(isValidBapDocumentCategory('absensi'), true);
    assert.equal(isValidBapDocumentCategory('BAP'), false);
    assert.equal(isValidBapDocumentCategory('foto'), false);
    assert.equal(isValidBapDocumentCategory('../bap'), false);
    assert.equal(isValidBapDocumentCategory(''), false);
  });

  it('validateBapDocumentMagicBytes accepts valid PDF and JPEG/PNG/WEBP and rejects fake or mismatched files', () => {
    const pdfBuf = Buffer.from('%PDF-1.7\n1 0 obj\n');
    const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const webpBuf = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const htmlBuf = Buffer.from('<html><script>alert(1)</script></html>');

    assert.equal(validateBapDocumentMagicBytes(pdfBuf, '.pdf', 'application/pdf'), true);
    assert.equal(validateBapDocumentMagicBytes(jpegBuf, '.jpg', 'image/jpeg'), true);
    assert.equal(validateBapDocumentMagicBytes(jpegBuf, '.jpeg', 'image/jpeg'), true);
    assert.equal(validateBapDocumentMagicBytes(pngBuf, '.png', 'image/png'), true);
    assert.equal(validateBapDocumentMagicBytes(webpBuf, '.webp', 'image/webp'), true);

    // Reject fake PDF, MIME mismatch, unsupported ext
    assert.equal(validateBapDocumentMagicBytes(htmlBuf, '.pdf', 'application/pdf'), false);
    assert.equal(validateBapDocumentMagicBytes(pdfBuf, '.pdf', 'text/html'), false);
    assert.equal(validateBapDocumentMagicBytes(jpegBuf, '.pdf', 'application/pdf'), false);
    assert.equal(validateBapDocumentMagicBytes(pdfBuf, '.jpg', 'image/jpeg'), false);
    assert.equal(validateBapDocumentMagicBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04]), '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), false);
  });

  it('validateBapSubmitRequirements requires both signed BAP and signed absensi files', () => {
    const bothMissing = validateBapSubmitRequirements([], []);
    assert.ok(bothMissing && bothMissing.includes('BAP') && bothMissing.includes('Absensi'));

    const bapMissing = validateBapSubmitRequirements([], ['/api/v1/formal/ujian/bap/photo/absensi.pdf']);
    assert.ok(bapMissing && bapMissing.includes('BAP'));

    const absensiMissing = validateBapSubmitRequirements(['/api/v1/formal/ujian/bap/photo/bap.pdf'], []);
    assert.ok(absensiMissing && absensiMissing.includes('Absensi'));

    assert.equal(
      validateBapSubmitRequirements(
        ['/api/v1/formal/ujian/bap/photo/bap.pdf'],
        ['/api/v1/formal/ujian/bap/photo/absensi.pdf'],
      ),
      null,
    );
  });

  it('toDateKey and parseDateOnlyUtc normalize YYYY-MM-DD consistently in UTC', () => {
    assert.equal(toDateKey(new Date('2026-12-02T00:00:00.000Z')), '2026-12-02');
    assert.equal(toDateKey(new Date('2026-12-02T17:30:00.000Z')), '2026-12-02');
    assert.equal(toDateKey('2026-12-02'), '2026-12-02');
    assert.equal(toDateKey('2026-12-02T00:00:00.000Z'), '2026-12-02');
    assert.equal(toDateKey('invalid'), '');

    const parsed = parseDateOnlyUtc('2026-12-02');
    assert.ok(parsed instanceof Date);
    assert.equal(parsed?.toISOString(), '2026-12-02T00:00:00.000Z');
    assert.equal(parseDateOnlyUtc('2026-13-40'), null);
    assert.equal(parseDateOnlyUtc('02-12-2026'), null);
    assert.equal(parseDateOnlyUtc(''), null);
  });

  it('getMaxBapHarianDocuments returns 10 for bap and 15 for absensi', () => {
    assert.equal(getMaxBapHarianDocuments('bap'), 10);
    assert.equal(getMaxBapHarianDocuments('absensi'), 15);
  });

  it('computeUjianDashboardHarianStats counts 1 target BAP per (tanggal x cabang) even with multiple mapels/classes', () => {
    const jadwals = [
      { id: 'j1', tingkat: '10', tanggal: new Date('2026-12-02T00:00:00.000Z') },
      { id: 'j2', tingkat: '10', tanggal: new Date('2026-12-02T00:00:00.000Z') }, // hari sama, mapel kedua
      { id: 'j3', tingkat: '11', tanggal: new Date('2026-12-02T00:00:00.000Z') }, // hari sama, tingkat lain
      { id: 'j4', tingkat: 'SEMUA', tanggal: new Date('2026-12-03T00:00:00.000Z') }, // hari kedua
    ];
    const kelasList = [
      { id: 'k1', name: '10-A', tingkat: '10', cabangId: 'c1', cabangName: 'Cabang A' },
      { id: 'k2', name: '10-B', tingkat: '10', cabangId: 'c1', cabangName: 'Cabang A' },
      { id: 'k3', name: '11-A', tingkat: '11', cabangId: 'c2', cabangName: 'Cabang B' },
    ];
    const baps = [
      {
        cabangId: 'c1',
        tanggal: new Date('2026-12-02T00:00:00.000Z'),
        status: 'SUBMITTED',
        absensi: [
          { status: 'HADIR' },
          { status: 'HADIR' },
          { status: 'SAKIT' },
        ],
      },
      {
        cabangId: 'c2',
        tanggal: new Date('2026-12-02T00:00:00.000Z'),
        status: 'DRAFT',
        absensi: [
          { status: 'HADIR' },
          { status: 'ALPA' },
        ],
      },
    ];

    const stats = computeUjianDashboardHarianStats(jadwals, kelasList, baps);

    assert.equal(stats.totalJadwal, 4);
    // 2 hari (12-02, 12-03) x 2 cabang (c1, c2) = 4 target BAP harian
    assert.equal(stats.targetBap, 4);
    assert.equal(stats.bapSubmitted, 1);
    assert.equal(stats.bapDraft, 1);
    assert.equal(stats.bapBelumDiisi, 2);
    assert.equal(stats.kelengkapanPct, 25);
    assert.equal(stats.hadir, 3);
    assert.equal(stats.sakit, 1);
    assert.equal(stats.izin, 0);
    assert.equal(stats.alpa, 1);
    assert.equal(stats.totalAbsensi, 5);
    assert.equal(stats.kehadiranPct, 60);
    assert.equal(stats.perCabang.length, 2);
    assert.equal(stats.perCabang[0].cabangName, 'Cabang A');
    assert.equal(stats.perCabang[0].targetBap, 2);
    assert.equal(stats.perCabang[0].bapSubmitted, 1);
    assert.equal(stats.perCabang[0].bapBelumDiisi, 1);
    assert.equal(stats.perCabang[1].cabangName, 'Cabang B');
    assert.equal(stats.perCabang[1].targetBap, 2);
    assert.equal(stats.perCabang[1].bapDraft, 1);
  });

  it('computeStudentKelengkapanPercent matches 13 biodata attributes (0%, partial, 100%, alamatJalan fallback)', () => {
    assert.equal(computeStudentKelengkapanPercent(null), 0);
    assert.equal(computeStudentKelengkapanPercent(undefined), 0);
    assert.equal(computeStudentKelengkapanPercent({}), 0);

    const fullBiodata = {
      fullName: 'Ahmad Fauzi',
      nik: '3201010101010001',
      nisn: '0012345678',
      tempatLahir: 'Bandung',
      tanggalLahir: new Date('2010-05-10'),
      jenisKelamin: 'L',
      namaIbu: 'Siti Aminah',
      namaAyah: 'Budi Santoso',
      phone: '081234567890',
      address: 'Jl. Merdeka No. 1',
      alamatJalan: null,
      fotoUrl: '/uploads/foto.jpg',
      ijazahUrl: '/uploads/ijazah.pdf',
      kkUrl: '/uploads/kk.pdf',
    };
    assert.equal(computeStudentKelengkapanPercent(fullBiodata), 100);

    // Fallback alamatJalan ketika address kosong
    const withAlamatJalan = {
      ...fullBiodata,
      address: '',
      alamatJalan: 'Jl. Nusantara No. 5',
    };
    assert.equal(computeStudentKelengkapanPercent(withAlamatJalan), 100);

    // Partial: 6 dari 13 field terisi -> Math.round(6/13 * 100) = 46
    const partialBiodata = {
      fullName: 'Ahmad Fauzi',
      nik: '3201010101010001',
      nisn: '0012345678',
      tempatLahir: 'Bandung',
      tanggalLahir: new Date('2010-05-10'),
      jenisKelamin: 'L',
      namaIbu: '',
      namaAyah: null,
      phone: null,
      address: null,
      alamatJalan: null,
      fotoUrl: null,
      ijazahUrl: null,
      kkUrl: null,
    };
    assert.equal(computeStudentKelengkapanPercent(partialBiodata), 46);
  });
});
