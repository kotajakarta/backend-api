/**
 * Run with:
 *   npx tsx --test src/modules/pemesanan-buku/pemesanan-buku-cabang.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buatService, seedDasar, userCabang, userWilayah, userGlobal } from './pemesanan-buku.fixture.js';

const A = userCabang('cab-a');

describe('PemesananBukuService — cabang', () => {
  it('getCabang: BELUM dengan angka live dan rombel sumber', async () => {
    const { svc } = buatService();
    const v = await svc.getCabang(A);
    assert.equal(v.status, 'BELUM');
    assert.equal(v.sesi.id, 'sesi-1');
    assert.equal(v.cabang.wilayahName, 'Sumbagsel');
    assert.equal(v.live!.items.find((i) => i.tingkat === 10)!.total, 27);
    assert.equal(v.live!.items.find((i) => i.tingkat === 11)!.total, 21);
    assert.equal(v.live!.grandTotal, 48);
    assert.equal(v.snapshot, null);
    assert.equal(v.berubah, false);
  });

  it('getCabang pada sesi GENAP: kelas 9 dan 12 bernilai 0 di live santri', async () => {
    const { svc, prisma, live } = buatService();
    // Tambahkan santri untuk kelas 9 dan 12 pada cab-a
    live['cab-a'].push(
      { kelasId: 'k9', name: '9A', tingkat: '9', jumlahSantri: 20 },
      { kelasId: 'k12', name: '12A', tingkat: '12', jumlahSantri: 15 },
    );
    // Buat sesi aktif semester GENAP
    prisma.db.sesiPemesananBuku.push({
      id: 'sesi-genap',
      tahunAjaran: '2026/2027',
      semester: 'GENAP',
      isActive: true,
      isOpen: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    // Nonaktifkan sesi-1
    prisma.db.sesiPemesananBuku.find((s: any) => s.id === 'sesi-1')!.isActive = false;

    const v = await svc.getCabang(A, 'sesi-genap');
    assert.equal(v.sesi.semester, 'GENAP');
    const k9 = v.live!.items.find((i) => i.tingkat === 9)!;
    const k12 = v.live!.items.find((i) => i.tingkat === 12)!;
    const k10 = v.live!.items.find((i) => i.tingkat === 10)!;

    assert.equal(k9.jumlahSantri, 0);
    assert.equal(k9.total, 0);
    assert.equal(k12.jumlahSantri, 0);
    assert.equal(k12.total, 0);
    assert.equal(k10.jumlahSantri, 26);
    assert.equal(k10.total, 27);
  });

  it('getCabang pada sesi GENAP: snapshot lama dengan kelas 9 dan 12 disanitasi menjadi 0', async () => {
    const { svc, prisma } = buatService();
    prisma.db.sesiPemesananBuku.push({
      id: 'sesi-genap-snap',
      tahunAjaran: '2026/2027',
      semester: 'GENAP',
      isActive: true,
      isOpen: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma.db.pemesananBukuCabang.push({
      id: 'pes-snap',
      sesiId: 'sesi-genap-snap',
      cabangId: 'cab-a',
      wilayahId: 'wil-1',
      status: 'SUBMITTED_CABANG',
      nomor: 'PBM/SNAP/1',
      submittedAt: new Date(),
      submittedByName: 'Op',
    });
    prisma.db.pemesananBukuCabangItem.push(
      { id: 'i9', pesananId: 'pes-snap', tingkat: 9, jumlahSantri: 30, jumlahGuru: 1, total: 31 },
      { id: 'i10', pesananId: 'pes-snap', tingkat: 10, jumlahSantri: 20, jumlahGuru: 1, total: 21 },
      { id: 'i12', pesananId: 'pes-snap', tingkat: 12, jumlahSantri: 25, jumlahGuru: 1, total: 26 },
    );

    const v = await svc.getCabang(A, 'sesi-genap-snap');
    const s9 = v.snapshot!.items.find((i) => i.tingkat === 9)!;
    const s12 = v.snapshot!.items.find((i) => i.tingkat === 12)!;
    const s10 = v.snapshot!.items.find((i) => i.tingkat === 10)!;

    assert.equal(s9.jumlahSantri, 0);
    assert.equal(s9.total, 0);
    assert.equal(s12.jumlahSantri, 0);
    assert.equal(s12.total, 0);
    assert.equal(s10.jumlahSantri, 20);
    assert.equal(s10.total, 21);
  });

  it('sesuaikanPesananOlehCabang: berhasil di semester GANJIL dan tersimpan sebagai DRAFT_CABANG', async () => {
    const { svc } = buatService();
    const items = [
      { tingkat: 7, jumlahSantri: 10 },
      { tingkat: 8, jumlahSantri: 15 },
      { tingkat: 9, jumlahSantri: 20 },
      { tingkat: 10, jumlahSantri: 25 },
      { tingkat: 11, jumlahSantri: 30 },
      { tingkat: 12, jumlahSantri: 35 },
    ];
    const res = await svc.sesuaikanPesananOlehCabang(A, { sesiId: 'sesi-1', items });
    assert.equal(res.status, 'DRAFT_CABANG');
    assert.equal(res.snapshot!.items.find((i) => i.tingkat === 10)!.jumlahSantri, 25);
    assert.equal(res.snapshot!.items.find((i) => i.tingkat === 10)!.jumlahGuru, 1);
    assert.equal(res.snapshot!.items.find((i) => i.tingkat === 12)!.jumlahSantri, 35);
    assert.equal(res.snapshot!.items.find((i) => i.tingkat === 12)!.jumlahGuru, 2); // ceil(35/30) = 2
    assert.equal(res.snapshot!.totalSantri, 135);

    // Saat submitCabang dipanggil, angka penyesuaian di draft tetap dipertahankan
    const submitted = await svc.submitCabang(A, 'sesi-1');
    assert.equal(submitted.status, 'SUBMITTED_CABANG');
    assert.equal(submitted.snapshot!.totalSantri, 135);
  });

  it('sesuaikanPesananOlehCabang: ditolak jika semester GENAP', async () => {
    const { svc, prisma } = buatService();
    prisma.db.sesiPemesananBuku.push({
      id: 'sesi-genap-2',
      tahunAjaran: '2026/2027',
      semester: 'GENAP',
      isActive: true,
      isOpen: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const items = [{ tingkat: 7, jumlahSantri: 10 }];
    await assert.rejects(
      svc.sesuaikanPesananOlehCabang(A, { sesiId: 'sesi-genap-2', items }),
      /hanya diperbolehkan untuk semester Ganjil/,
    );
  });

  it('sesuaikanPesananOlehCabang: ditolak jika sudah SUBMITTED_CABANG', async () => {
    const { svc } = buatService();
    await svc.submitCabang(A, 'sesi-1');
    const items = [{ tingkat: 7, jumlahSantri: 10 }];
    await assert.rejects(
      svc.sesuaikanPesananOlehCabang(A, { sesiId: 'sesi-1', items }),
      /sudah dikunci/,
    );
  });

  it('simpanDraftCabang membuat snapshot 6 item; berubah=true bila data santri berubah', async () => {
    const { svc, prisma, live } = buatService();
    const v = await svc.simpanDraftCabang(A, 'sesi-1');
    assert.equal(v.status, 'DRAFT_CABANG');
    assert.equal(v.nomor, 'PBM/2026-2027/GANJIL/C/JMB01');
    assert.equal(prisma.db.pemesananBukuCabangItem.length, 6);
    live['cab-a'][0].jumlahSantri = 31;
    assert.equal((await svc.getCabang(A)).berubah, true);
    await svc.simpanDraftCabang(A, 'sesi-1');
    const v2 = await svc.getCabang(A);
    assert.equal(v2.berubah, false);
    assert.equal(v2.snapshot!.items.find((i) => i.tingkat === 10)!.total, 33);
    assert.equal(prisma.db.pemesananBukuCabangItem.length, 6, 'item lama diganti, bukan ditambah');
  });

  it('submitCabang mengunci; aksi berikutnya ditolak', async () => {
    const { svc, live } = buatService();
    const v = await svc.submitCabang(A, 'sesi-1');
    assert.equal(v.status, 'SUBMITTED_CABANG');
    assert.equal(v.submittedByName, 'Operator cab-a');
    assert.equal(v.live, null);
    live['cab-a'][0].jumlahSantri = 99;
    assert.equal((await svc.getCabang(A)).snapshot!.grandTotal, 48, 'snapshot tidak ikut berubah');
    await assert.rejects(svc.submitCabang(A, 'sesi-1'), /sudah dikunci/);
    await assert.rejects(svc.simpanDraftCabang(A, 'sesi-1'), /sudah dikunci/);
  });

  it('submit tanpa santri ditolak; cabang tanpa wilayah ditolak', async () => {
    const { svc } = buatService();
    await assert.rejects(svc.submitCabang(userCabang('cab-c'), 'sesi-1'), /Tidak ada santri/);
    await assert.rejects(svc.submitCabang(userCabang('cab-x'), 'sesi-1'), /belum terhubung ke wilayah/);
  });

  it('sesi bukan aktif / ditutup ditolak (sesiId lama dari tab yang masih terbuka)', async () => {
    const { svc, prisma } = buatService();
    await assert.rejects(svc.submitCabang(A, 'sesi-0'), /tidak aktif atau sudah ditutup/);
    prisma.db.sesiPemesananBuku[0].isOpen = false;
    await assert.rejects(svc.simpanDraftCabang(A, 'sesi-1'), /tidak aktif atau sudah ditutup/);
  });

  it('scope: hanya akun CABANG yang boleh menulis; cabang lain 403', async () => {
    const { svc } = buatService();
    await assert.rejects(svc.submitCabang(userWilayah('wil-1') as any, 'sesi-1'), /hanya untuk akun Cabang/);
    await assert.rejects(svc.getCabang(A, undefined, 'cab-b'), /Akses ditolak/);
    await assert.rejects(svc.getCabang(userWilayah('wil-2'), undefined, 'cab-a'), /Akses ditolak/);
    assert.equal((await svc.getCabang(userWilayah('wil-1'), undefined, 'cab-a')).cabang.id, 'cab-a');
    assert.equal((await svc.getCabang(userGlobal, undefined, 'cab-a')).cabang.id, 'cab-a');
    await assert.rejects(svc.getCabang(userGlobal), /cabangId wajib/);
  });

  it('race: status berubah di antara baca dan tulis → 409', async () => {
    const { svc, prisma } = buatService();
    await svc.simpanDraftCabang(A, 'sesi-1');
    const asli = prisma.pemesananBukuCabang.findUnique;
    prisma.pemesananBukuCabang.findUnique = async (args: any) => {
      const r = await asli(args);
      prisma.db.pemesananBukuCabang[0].status = 'SUBMITTED_CABANG'; // tab lain sudah submit
      return r;
    };
    await assert.rejects(svc.submitCabang(A, 'sesi-1'), (e: any) => e.status === 409);
  });

  it('submit cabang menghapus scan wilayah draft yang sudah basi; ditolak bila wilayah terkunci', async () => {
    const { svc, prisma, storage } = buatService();
    storage.files.set('ttd-lama', Buffer.from('x'));
    prisma.db.pemesananBukuWilayah.push({ id: 'pw-1', sesiId: 'sesi-1', wilayahId: 'wil-1', status: 'DRAFT_WILAYAH', nomor: 'W1', ttdFileKey: 'ttd-lama' });
    await svc.submitCabang(A, 'sesi-1');
    const pw = prisma.db.pemesananBukuWilayah[0];
    assert.equal(pw.ttdFileKey, null, 'scan basi dilepas dari pesanan wilayah');
    assert.equal(pw.baFingerprint, null, 'cetakan lama tidak berlaku');
    assert.match(pw.resetAlasan, /Jambi An-Nafiah mengirim pesanan/);
    assert.equal(storage.files.has('ttd-lama'), false);
    prisma.db.pemesananBukuWilayah.splice(0, 1);

    prisma.db.pemesananBukuWilayah.push({ id: 'pw-2', sesiId: 'sesi-1', wilayahId: 'wil-1', status: 'SUBMITTED_WILAYAH', nomor: 'W2' });
    await assert.rejects(svc.submitCabang(userCabang('cab-b'), 'sesi-1'), /wilayah sudah dikunci/);
    assert.equal((await svc.getCabang(userCabang('cab-b'))).wilayahTerkunci, true);
  });

  it('buktiCabangPdf hanya setelah submit', async () => {
    const { svc } = buatService();
    await assert.rejects(svc.buktiCabangPdf(A), /setelah pesanan dikunci/);
    await svc.submitCabang(A, 'sesi-1');
    const { buffer, filename } = await svc.buktiCabangPdf(A);
    assert.equal(Buffer.from(buffer.slice(0, 5)).toString(), '%PDF-');
    assert.equal(filename, 'Bukti_Pesanan_Buku_Jambi_An-Nafiah_2026_2027_GANJIL.pdf');
  });

  it('nomor pesanan tidak bentrok bila kode cabang hanya beda huruf besar/kecil', async () => {
    const seed = seedDasar();
    seed.cabang.find((c: any) => c.id === 'cab-b')!.kode = 'jmb01'; // cab-a: 'JMB01'
    const { svc } = buatService(seed);
    const a = await svc.submitCabang(A, 'sesi-1');
    const b = await svc.submitCabang(userCabang('cab-b'), 'sesi-1');
    assert.equal(b.status, 'SUBMITTED_CABANG');
    assert.notEqual(a.nomor, b.nomor);
  });

  it('submit tidak 409 bila pesanan wilayah basi sudah dibersihkan proses lain', async () => {
    const { svc, prisma } = buatService();
    const pw = { id: 'pw-1', sesiId: 'sesi-1', wilayahId: 'wil-1', status: 'DRAFT_WILAYAH', nomor: 'W1', ttdFileKey: null, baFingerprint: 'X' };
    const asli = prisma.pemesananBukuWilayah.findUnique;
    prisma.pemesananBukuWilayah.findUnique = async () => ({ ...pw }); // dibaca sebelum proses lain mereset
    prisma.pemesananBukuWilayah.updateMany = async () => ({ count: 0 }); // proses lain sudah mereset duluan
    prisma.pemesananBukuWilayah.findUnique = async (args: any) => (args?.where?.id ? { ...pw, baFingerprint: null } : { ...pw });
    const v = await svc.submitCabang(A, 'sesi-1');
    assert.equal(v.status, 'SUBMITTED_CABANG');
    prisma.pemesananBukuWilayah.findUnique = asli;
  });

  it('akun WILAYAH tanpa wilayahId tidak bisa membaca cabang', async () => {
    const { svc } = buatService();
    await assert.rejects(svc.getCabang({ ...userWilayah('x'), wilayahId: null }, undefined, 'cab-x'), /Akses ditolak/);
  });
});
