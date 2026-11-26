import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

export const ALL_SYSTEM_MODULES = [
  // 0. Utama
  { code: 'DASHBOARD', name: 'Dashboard Utama (/dashboard)', group: 'Utama', description: 'Halaman ringkasan statistik, grafik, dan monitoring utama (/dashboard)' },

  // 1. Pengaturan Sistem (Konfigurasi)
  { code: 'PENGATURAN_USERS', name: 'Kelola Pengguna & Hak Akses', group: 'Pengaturan Sistem', description: 'Manajemen akun pengguna, role, dan penugasan' },
  { code: 'PENGATURAN_SYNC', name: 'Sinkronisasi Data Database', group: 'Pengaturan Sistem', description: 'Sinkronisasi database antar-instansi' },
  { code: 'EMIS_VERVAL', name: 'Validasi EMIS & Verval', group: 'Pengaturan Sistem', description: 'Integrasi dan sinkronisasi data EMIS Kemenag' },
  { code: 'PENGATURAN_MODUL', name: 'Pengaturan Modul Sistem', group: 'Pengaturan Sistem', description: 'Pengaktifan dan konfigurasi modul fitur' },
  { code: 'PENGATURAN_AKADEMIK', name: 'Pengaturan Akademik & Tahun Ajaran', group: 'Pengaturan Sistem', description: 'Konfigurasi tahun ajaran, semester, dan tanggal aktif' },
  { code: 'PENGATURAN_PENGUMUMAN', name: 'Kelola Pengumuman Resmi', group: 'Pengaturan Sistem', description: 'Pembuatan dan publikasi pengumuman aplikasi' },
  { code: 'PENGATURAN_KALENDER', name: 'Kelola Kalender Kegiatan', group: 'Pengaturan Sistem', description: 'Agenda kegiatan dan kalender akademik pusat' },
  { code: 'PENGATURAN_KEAKTIFAN_MAPEL', name: 'Kelola Keaktifan Mapel', group: 'Pengaturan Sistem', description: 'Aktivasi mapel per grup/cabang' },
  { code: 'PENGATURAN_FAQ', name: 'Kelola FAQ & Bantuan', group: 'Pengaturan Sistem', description: 'Pengelolaan daftar tanya jawab bantuan pengguna' },
  { code: 'PENGATURAN_PPDB', name: 'Kelola Jalur Masuk PPDB', group: 'Pengaturan Sistem', description: 'Konfigurasi pendaftaran santri baru dan kuota' },

  // 2. Kelembagaan (Data Pokok)
  { code: 'DATA_NEGARA', name: 'Data Master Negara', group: 'Kelembagaan', description: 'Master data negara afiliasi dan field internasional' },
  { code: 'DATA_WILAYAH', name: 'Data Master Wilayah', group: 'Kelembagaan', description: 'Master data koordinator wilayah' },
  { code: 'DATA_CABANG', name: 'Data Cabang & Profil Lembaga', group: 'Kelembagaan', description: 'Profil dan data cabang pesantren' },
  { code: 'DATA_YAYASAN', name: 'Data Yayasan & Legalitas', group: 'Kelembagaan', description: 'Master data yayasan, akta pendirian/perubahan, dan SK Kemenkumham' },
  { code: 'LEMBAGA_MUADALAH', name: 'Satuan Lembaga Muadalah', group: 'Kelembagaan', description: 'Data satuan pendidikan kesetaraan muadalah' },

  // 3. Kesiswaan & Santri
  { code: 'DATA_SANTRI', name: 'Data Pokok Santri', group: 'Kesiswaan', description: 'Biodata, data induk santri, dan profil santri' },
  { code: 'DATA_RESIDU', name: 'Data Residu & Kelengkapan Santri', group: 'Kesiswaan', description: 'Tracking kelengkapan dokumen dan data residu santri' },
  { code: 'DAFTAR_ULANG', name: 'Tracking Daftar Ulang Santri', group: 'Kesiswaan', description: 'Verifikasi pendaftaran ulang berkala santri' },
  { code: 'SANTRI_MUADALAH', name: 'Data Santri Muadalah', group: 'Kesiswaan', description: 'Daftar santri program pendidikan muadalah' },
  { code: 'POOL_SANTRI', name: 'Pool Santri Nasional', group: 'Kesiswaan', description: 'Pool santri mutasi dan penempatan nasional' },
  { code: 'MUTASI_SANTRI', name: 'Mutasi & Permintaan Tarik Santri', group: 'Kesiswaan', description: 'Proses permohonan mutasi antar cabang' },
  { code: 'PERMOHONAN_IZIN', name: 'Konfirmasi Izin Santri', group: 'Kesiswaan', description: 'Persetujuan izin kepulangan dan bepergian santri' },
  { code: 'CATATAN_INDISIPLINER', name: 'Catatan Indisipliner Santri', group: 'Kesiswaan', description: 'Pencatatan pelanggaran, SP, dan kedisiplinan santri' },

  // 4. Ketenagaan (Pendidik & Ustadz)
  { code: 'DATA_GURU', name: 'Data Guru / Asatidz', group: 'Ketenagaan', description: 'Biodata guru, asatidz, dan tenaga kependidikan' },
  { code: 'POOL_GURU', name: 'Pool Guru Nasional', group: 'Ketenagaan', description: 'Ketersediaan dan mutasi penugasan guru nasional' },
  { code: 'PENUGASAN_GURU', name: 'Penugasan Guru Mapel', group: 'Ketenagaan', description: 'Distribusi jam mengajar guru mapel kelas' },
  { code: 'KETERSEDIAAN_GURU', name: 'Monitoring Ketersediaan Guru', group: 'Ketenagaan', description: 'Laporan ketersediaan guru pengampu' },

  // 5. Akademik & Pembelajaran
  { code: 'ROMBEL_KELAS', name: 'Rombongan Belajar / Kelas', group: 'Akademik', description: 'Manajemen kelas rombel dan wali kelas' },
  { code: 'MATA_PELAJARAN', name: 'Data Mata Pelajaran', group: 'Akademik', description: 'Kurikulum dan silabus mata pelajaran' },
  { code: 'PEMBELAJARAN', name: 'Kontrol Pembelajaran & Silabus', group: 'Akademik', description: 'Realisasi pembelajaran harian dan jurnal guru' },
  { code: 'BANK_SOAL', name: 'Bank Soal DOCX & CBT', group: 'Akademik', description: 'Penyusunan naskah soal dan ujian berbasis CBT' },
  { code: 'RAPOR_MUADALAH', name: 'E-Rapor Muadalah', group: 'Akademik', description: 'Pengolahan nilai rapor dan cetak rapor formal' },
  { code: 'PEMESANAN_BUKU', name: 'Pemesanan Buku Muadalah', group: 'Akademik', description: 'Pengajuan dan monitoring pemesanan buku kurikulum' },

  // 6. Presensi & Absensi
  { code: 'ABSENSI_SISWA', name: 'Presensi Santri', group: 'Presensi', description: 'Pencatatan kehadiran harian sholat dan sekolah santri' },
  { code: 'ABSENSI_GURU', name: 'Presensi Guru / Ustadz', group: 'Presensi', description: 'Pencatatan kehadiran guru mengajar' },
  { code: 'SETTING_ABSENSI', name: 'Pengaturan Program Absensi', group: 'Presensi', description: 'Jadwal sesi dan toleransi absensi' },

  // 7. Sarana & Prasarana
  { code: 'SARPRAS_RUANG', name: 'Manajemen Ruang', group: 'Sarana Prasarana', description: 'Data ruang gedung, asrama, dan kelas' },
  { code: 'SARPRAS_FASILITAS', name: 'Manajemen Fasilitas', group: 'Sarana Prasarana', description: 'Sarana, inventaris, dan fasilitas cabang' },

  // 8. Layanan & Administrasi
  { code: 'BAP_KEGIATAN', name: 'Laporan Kegiatan BAP', group: 'Layanan & Laporan', description: 'Berita Acara Pembinaan dan kegiatan cabang' },
  { code: 'BAP_TEMPLATES', name: 'Master Template & Jenis BAP', group: 'Layanan & Laporan', description: 'Pengaturan format dan template laporan kegiatan' },
  { code: 'REKAP_ABSENSI', name: 'Rekapitulasi Presensi', group: 'Layanan & Laporan', description: 'Laporan rekapitulasi kehadiran santri dan ustadz' },
  { code: 'REKAP_KELENGKAPAN', name: 'Rekap Kelengkapan Berkas', group: 'Layanan & Laporan', description: 'Monitoring kelengkapan data santri dan guru' },
  { code: 'RIWAYAT_PERUBAHAN', name: 'Log Riwayat Perubahan Data', group: 'Layanan & Laporan', description: 'Audit trail dan riwayat perubahan data sistem' },
  { code: 'SURAT', name: 'Persuratan & Dokumen', group: 'Layanan & Laporan', description: 'Pengarsipan surat masuk, keluar, dan nomor dinas' },
  { code: 'PORTAL_WALSAN', name: 'Portal Layanan Wali Santri', group: 'Layanan & Laporan', description: 'Layanan permohonan dan portal wali santri' },
  { code: 'PENGUMUMAN_UMUM', name: 'Pengumuman Informasi Umum', group: 'Layanan & Laporan', description: 'Informasi dan pengumuman untuk civitas' },
  { code: 'KALENDER_UMUM', name: 'Kalender Akademik Umum', group: 'Layanan & Laporan', description: 'Kalender hari libur dan jadwal umum' },

  // 9. Beasiswa Turkiye
  { code: 'BEASISWA_TURKIYE', name: 'Beasiswa Turkiye (Data & Berkas)', group: 'Beasiswa Turkiye', description: 'Pendataan paspor, keluarga, pelajaran, dan berkas persyaratan santri ke Turki' },
  { code: 'BEASISWA_TURKIYE_VISA', name: 'Beasiswa Turkiye (Visa, Tiket & Penempatan)', group: 'Beasiswa Turkiye', description: 'Pengurusan visa, tiket keberangkatan, dan penempatan di Turki' },
  { code: 'TES_IQ', name: 'Tes IQ Santri (LJK OMR & Skor)', group: 'Akademik & Evaluasi', description: 'Pengelolaan sesi Tes IQ, cetak LJK A4, upload OMR cabang, dan hasil skor IQ khusus pusat' },
];

async function main() {
  console.log('🔄 Memulai sinkronisasi daftar lengkap modul sistem (38 modul)...');

  for (const m of ALL_SYSTEM_MODULES) {
    await prisma.systemModule.upsert({
      where: { code: m.code },
      update: { name: m.name, group: m.group, description: m.description, isSystem: true },
      create: { code: m.code, name: m.name, group: m.group, description: m.description, isSystem: true },
    });
  }
  
  // Ambil SELURUH modul di DB agar modul legacy juga terkelola
  const allDbModules = await prisma.systemModule.findMany();
  console.log(`✅ ${allDbModules.length} modul ditemukan di database.`);

  // Pastikan scope TURKIYE tersedia
  await prisma.programScope.upsert({
    where: { code: 'TURKIYE' },
    update: { name: 'Beasiswa Turkiye', isActive: true },
    create: {
      code: 'TURKIYE',
      name: 'Beasiswa Turkiye',
      description: 'Scope khusus pengelolaan santri beasiswa pendidikan ke Turki (Putra & Putri + pengurusan visa)',
      isGlobal: false,
      isActive: true,
    },
  });

  // Pastikan program scopes dasar tersedia
  const scopes = await prisma.programScope.findMany();
  console.log(`📋 Ditemukan ${scopes.length} Program Scope.`);

  const allScope = scopes.find((s) => s.code === 'ALL');
  const daimiScope = scopes.find((s) => s.code === 'DAIMI');
  const kizScope = scopes.find((s) => s.code === 'KIZ');
  const muadalahScope = scopes.find((s) => s.code === 'MUADALAH');
  const turkiyeScope = scopes.find((s) => s.code === 'TURKIYE');

  // 1. Setup Scope ALL (Akses penuh ke semua modul)
  if (allScope) {
    console.log('⚙️ Mengonfigurasi hak akses penuh untuk Scope ALL...');
    for (const mod of allDbModules) {
      await prisma.programScopePermission.upsert({
        where: { scopeId_moduleId: { scopeId: allScope.id, moduleId: mod.id } },
        update: { canCreate: true, canRead: true, canUpdate: true, canDelete: true, canExport: true, canManageFiles: true },
        create: { scopeId: allScope.id, moduleId: mod.id, canCreate: true, canRead: true, canUpdate: true, canDelete: true, canExport: true, canManageFiles: true },
      });
    }
    console.log('  ✓ Scope ALL selesai dikonfigurasi.');
  }

  // 2. Setup Scope DAIMI
  // DAIMI berfokus pada kepesantrenan, tahfidz, santri umum, presensi, sarpras, bap, dan layanan
  // Modul Formal/Muadalah (EMIS, ERapor, Rombel Muadalah, Mapel, Pemesanan Buku) dinonaktifkan
  // Modul Pengaturan Sistem (Users, Sync, Modul, Akademik) dinonaktifkan (khusus admin global)
  const daimiAllowedCodes = new Set([
    'DASHBOARD',
    'DATA_SANTRI', 'DATA_RESIDU', 'DAFTAR_ULANG', 'POOL_SANTRI', 'MUTASI_SANTRI',
    'PERMOHONAN_IZIN', 'CATATAN_INDISIPLINER', 'DATA_GURU', 'POOL_GURU',
    'ABSENSI_SISWA', 'ABSENSI_GURU', 'SETTING_ABSENSI',
    'SARPRAS_RUANG', 'SARPRAS_FASILITAS',
    'BAP_KEGIATAN', 'BAP_TEMPLATES', 'REKAP_ABSENSI', 'REKAP_KELENGKAPAN',
    'RIWAYAT_PERUBAHAN', 'SURAT', 'PENGUMUMAN_UMUM', 'KALENDER_UMUM',
    'DATA_CABANG', 'DATA_WILAYAH', 'DATA_NEGARA', 'DATA_YAYASAN',
    'BEASISWA_TURKIYE',
  ]);

  if (daimiScope) {
    console.log('⚙️ Mengonfigurasi hak akses spesifik untuk Scope DAIMI...');
    for (const mod of allDbModules) {
      const isAllowed = daimiAllowedCodes.has(mod.code);
      await prisma.programScopePermission.upsert({
        where: { scopeId_moduleId: { scopeId: daimiScope.id, moduleId: mod.id } },
        update: {
          canCreate: isAllowed,
          canRead: isAllowed,
          canUpdate: isAllowed,
          canDelete: isAllowed && !['DATA_CABANG', 'DATA_WILAYAH', 'DATA_NEGARA'].includes(mod.code),
          canExport: isAllowed,
          canManageFiles: isAllowed,
        },
        create: {
          scopeId: daimiScope.id,
          moduleId: mod.id,
          canCreate: isAllowed,
          canRead: isAllowed,
          canUpdate: isAllowed,
          canDelete: isAllowed && !['DATA_CABANG', 'DATA_WILAYAH', 'DATA_NEGARA'].includes(mod.code),
          canExport: isAllowed,
          canManageFiles: isAllowed,
        },
      });
    }
    console.log('  ✓ Scope DAIMI selesai dikonfigurasi.');
  }

  // 3. Setup Scope MUADALAH
  const muadalahAllowedCodes = new Set([
    'DASHBOARD',
    'LEMBAGA_MUADALAH', 'SANTRI_MUADALAH', 'DATA_SANTRI', 'DATA_RESIDU', 'MUTASI_SANTRI',
    'PERMOHONAN_IZIN', 'DATA_GURU', 'PENUGASAN_GURU', 'KETERSEDIAAN_GURU',
    'ROMBEL_KELAS', 'MATA_PELAJARAN', 'PEMBELAJARAN', 'BANK_SOAL', 'RAPOR_MUADALAH',
    'PEMESANAN_BUKU', 'EMIS_VERVAL', 'ABSENSI_SISWA', 'ABSENSI_GURU', 'SETTING_ABSENSI',
    'BAP_KEGIATAN', 'REKAP_ABSENSI', 'REKAP_KELENGKAPAN', 'PENGUMUMAN_UMUM', 'KALENDER_UMUM',
    'DATA_CABANG', 'DATA_YAYASAN',
  ]);

  if (muadalahScope) {
    console.log('⚙️ Mengonfigurasi hak akses spesifik untuk Scope MUADALAH...');
    for (const mod of allDbModules) {
      const isAllowed = muadalahAllowedCodes.has(mod.code);
      await prisma.programScopePermission.upsert({
        where: { scopeId_moduleId: { scopeId: muadalahScope.id, moduleId: mod.id } },
        update: {
          canCreate: isAllowed,
          canRead: isAllowed,
          canUpdate: isAllowed,
          canDelete: isAllowed && mod.code !== 'DATA_CABANG',
          canExport: isAllowed,
          canManageFiles: isAllowed,
        },
        create: {
          scopeId: muadalahScope.id,
          moduleId: mod.id,
          canCreate: isAllowed,
          canRead: isAllowed,
          canUpdate: isAllowed,
          canDelete: isAllowed && mod.code !== 'DATA_CABANG',
          canExport: isAllowed,
          canManageFiles: isAllowed,
        },
      });
    }
    console.log('  ✓ Scope MUADALAH selesai dikonfigurasi.');
  }

  // 4. Setup Scope KIZ (Putri) — berikan akses BEASISWA_TURKIYE (tanpa BEASISWA_TURKIYE_VISA)
  if (kizScope) {
    const modTurkiye = allDbModules.find((m) => m.code === 'BEASISWA_TURKIYE');
    if (modTurkiye) {
      await prisma.programScopePermission.upsert({
        where: { scopeId_moduleId: { scopeId: kizScope.id, moduleId: modTurkiye.id } },
        update: { canCreate: true, canRead: true, canUpdate: true, canDelete: false, canExport: true, canManageFiles: true },
        create: { scopeId: kizScope.id, moduleId: modTurkiye.id, canCreate: true, canRead: true, canUpdate: true, canDelete: false, canExport: true, canManageFiles: true },
      });
    }
    console.log('  ✓ Scope KIZ (BEASISWA_TURKIYE) selesai dikonfigurasi.');
  }

  // 5. Setup Scope TURKIYE (Putra & Putri + Visa/Tiket/Penempatan)
  const turkiyeAllowedCodes = new Set([
    'BEASISWA_TURKIYE',
    'BEASISWA_TURKIYE_VISA',
    'DATA_SANTRI',
    'DATA_CABANG',
    'DATA_WILAYAH',
  ]);
  if (turkiyeScope) {
    console.log('⚙️ Mengonfigurasi hak akses untuk Scope TURKIYE...');
    for (const mod of allDbModules) {
      const isAllowed = turkiyeAllowedCodes.has(mod.code);
      const isTurkiyeMod = mod.code === 'BEASISWA_TURKIYE' || mod.code === 'BEASISWA_TURKIYE_VISA';
      await prisma.programScopePermission.upsert({
        where: { scopeId_moduleId: { scopeId: turkiyeScope.id, moduleId: mod.id } },
        update: {
          canCreate: isTurkiyeMod,
          canRead: isAllowed,
          canUpdate: isTurkiyeMod,
          canDelete: isTurkiyeMod,
          canExport: isAllowed,
          canManageFiles: isTurkiyeMod,
        },
        create: {
          scopeId: turkiyeScope.id,
          moduleId: mod.id,
          canCreate: isTurkiyeMod,
          canRead: isAllowed,
          canUpdate: isTurkiyeMod,
          canDelete: isTurkiyeMod,
          canExport: isAllowed,
          canManageFiles: isTurkiyeMod,
        },
      });
    }
    console.log('  ✓ Scope TURKIYE selesai dikonfigurasi.');
  }

  console.log('🎉 Selesai! Seluruh modul sistem dan hak akses default program scope telah siap.');
}

main()
  .catch((e) => {
    console.error('Error saat sinkronisasi modul:', e);
    process.exit(1);
  })
  .finally(() => pool.end());

