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

async function main() {
  console.log('🚀 Memulai Seed & Migrasi Enterprise User Management (RBAC)...');

  // ==========================================
  // 1. SEED PROGRAM SCOPES
  // ==========================================
  console.log('\n--- 1. Seeding Program Scopes ---');
  const scopesData = [
    { code: 'ALL', name: 'Semua Program (Global)', description: 'Akses penuh ke semua scope / bidang program', isGlobal: true },
    { code: 'MUADALAH', name: 'Pendidikan Muadalah', description: 'Program Pendidikan Kesetaraan / Satuan Pendidikan Muadalah', isGlobal: false },
    { code: 'DAIMI', name: 'Tahfidz Daimi', description: 'Program Tahfidz Al-Qur\'an Daimi & Kepesantrenan', isGlobal: false },
    { code: 'KIZ', name: 'Kiz / Keputrian', description: 'Program Asrama & Pembinaan Khusus Putri (Kiz)', isGlobal: false },
    { code: 'DAKWAH', name: 'Dakwah & Sosial', description: 'Bidang Keagamaan, Dakwah, dan Kemasyarakatan', isGlobal: false },
    { code: 'OKUL', name: 'Okul / Formal', description: 'Pendidikan Formal Sekolah / Madrasah', isGlobal: false },
  ];

  const scopeMap = new Map<string, any>();
  for (const s of scopesData) {
    const upserted = await prisma.programScope.upsert({
      where: { code: s.code },
      update: { name: s.name, description: s.description, isGlobal: s.isGlobal, isActive: true },
      create: { code: s.code, name: s.name, description: s.description, isGlobal: s.isGlobal, isActive: true },
    });
    scopeMap.set(s.code, upserted);
    console.log(`  ✓ Scope: ${upserted.code} (${upserted.name}) [isGlobal: ${upserted.isGlobal}]`);
  }

  // ==========================================
  // 2. SEED ROLES HIERARCHY
  // ==========================================
  console.log('\n--- 2. Seeding Role Hierarchy ---');
  // Level 1: ADMIN_PUSAT, AUDITOR
  const adminPusat = await prisma.role.upsert({
    where: { code: 'ADMIN_PUSAT' },
    update: { name: 'Admin Pusat (Global)', level: 1, isSystem: true, parentId: null, description: 'Super Administrator tingkat Pusat dengan akses penuh' },
    create: { code: 'ADMIN_PUSAT', name: 'Admin Pusat (Global)', level: 1, isSystem: true, parentId: null, description: 'Super Administrator tingkat Pusat dengan akses penuh' },
  });
  console.log(`  ✓ Role L1: ${adminPusat.code}`);

  const auditor = await prisma.role.upsert({
    where: { code: 'AUDITOR' },
    update: { name: 'Auditor & Pengawas Pusat', level: 1, isSystem: true, parentId: null, description: 'Pengawas / Auditor Pusat (Read-Only)' },
    create: { code: 'AUDITOR', name: 'Auditor & Pengawas Pusat', level: 1, isSystem: true, parentId: null, description: 'Pengawas / Auditor Pusat (Read-Only)' },
  });
  console.log(`  ✓ Role L1: ${auditor.code}`);

  // Level 2: WILAYAH (child of ADMIN_PUSAT)
  const wilayahRole = await prisma.role.upsert({
    where: { code: 'WILAYAH' },
    update: { name: 'Koordinator Wilayah', level: 2, isSystem: true, parentId: adminPusat.id, description: 'Koordinator administratif tingkat Wilayah' },
    create: { code: 'WILAYAH', name: 'Koordinator Wilayah', level: 2, isSystem: true, parentId: adminPusat.id, description: 'Koordinator administratif tingkat Wilayah' },
  });
  console.log(`  ✓ Role L2: ${wilayahRole.code} -> parent: ${adminPusat.code}`);

  // Level 3: CABANG (child of WILAYAH)
  const cabangRole = await prisma.role.upsert({
    where: { code: 'CABANG' },
    update: { name: 'Operator Cabang', level: 3, isSystem: true, parentId: wilayahRole.id, description: 'Operator dan Admin operasional tingkat Cabang / Sekolah' },
    create: { code: 'CABANG', name: 'Operator Cabang', level: 3, isSystem: true, parentId: wilayahRole.id, description: 'Operator dan Admin operasional tingkat Cabang / Sekolah' },
  });
  console.log(`  ✓ Role L3: ${cabangRole.code} -> parent: ${wilayahRole.code}`);

  // Level 4: WALI_KELAS & GURU (child of CABANG)
  const waliKelasRole = await prisma.role.upsert({
    where: { code: 'WALI_KELAS' },
    update: { name: 'Wali Kelas', level: 4, isSystem: true, parentId: cabangRole.id, description: 'Wali Kelas rombel pembelajaran' },
    create: { code: 'WALI_KELAS', name: 'Wali Kelas', level: 4, isSystem: true, parentId: cabangRole.id, description: 'Wali Kelas rombel pembelajaran' },
  });
  console.log(`  ✓ Role L4: ${waliKelasRole.code} -> parent: ${cabangRole.code}`);

  const guruRole = await prisma.role.upsert({
    where: { code: 'GURU' },
    update: { name: 'Guru Pengampu', level: 4, isSystem: true, parentId: cabangRole.id, description: 'Guru pengampu mata pelajaran' },
    create: { code: 'GURU', name: 'Guru Pengampu', level: 4, isSystem: true, parentId: cabangRole.id, description: 'Guru pengampu mata pelajaran' },
  });
  console.log(`  ✓ Role L4: ${guruRole.code} -> parent: ${cabangRole.code}`);

  // Level 5: WALI (child of CABANG)
  const waliRole = await prisma.role.upsert({
    where: { code: 'WALI' },
    update: { name: 'Wali Santri', level: 5, isSystem: true, parentId: cabangRole.id, description: 'Akun Wali Santri untuk Portal Wali' },
    create: { code: 'WALI', name: 'Wali Santri', level: 5, isSystem: true, parentId: cabangRole.id, description: 'Akun Wali Santri untuk Portal Wali' },
  });
  console.log(`  ✓ Role L5: ${waliRole.code} -> parent: ${cabangRole.code}`);

  const roleMap = new Map<string, any>([
    ['GLOBAL', adminPusat],
    ['ADMIN_PUSAT', adminPusat],
    ['AUDITOR', auditor],
    ['WILAYAH', wilayahRole],
    ['CABANG', cabangRole],
    ['WALI_KELAS', waliKelasRole],
    ['GURU', guruRole],
    ['WALI', waliRole],
  ]);

  // ==========================================
  // 3. SEED SYSTEM MODULES
  // ==========================================
  console.log('\n--- 3. Seeding System Modules ---');
  const modulesData = [
    { code: 'SANTRI', name: 'Data Santri & Mutasi', group: 'Kesiswaan', description: 'Data biodata santri, riwayat pendidikan, dan mutasi' },
    { code: 'AKADEMIK', name: 'Kelas, Rapor & Kurikulum', group: 'Akademik', description: 'Rombel kelas, nilai rapor, silabus, dan pembelajaran' },
    { code: 'ABSENSI', name: 'Presensi Siswa & Guru', group: 'Kesiswaan', description: 'Pencatatan absensi harian dan rekapitulasi' },
    { code: 'KEUANGAN', name: 'Tagihan & Syahriyah', group: 'Keuangan', description: 'Pengelolaan tarif syahriyah, invoice, dan pembayaran' },
    { code: 'SARPRAS', name: 'Sarana & Prasarana', group: 'Fasilitas', description: 'Ruang, fasilitas, dan inventaris cabang' },
    { code: 'SURAT', name: 'Persuratan & Dokumen', group: 'Administrasi', description: 'Surat masuk, keluar, template dinas' },
    { code: 'BANK_SOAL', name: 'Bank Soal & Ujian CBT', group: 'Akademik', description: 'Penyusunan bank soal, penugasan ujian, dan lembar LJK' },
    { code: 'PENGATURAN', name: 'Pengaturan Sistem & Pengguna', group: 'Konfigurasi', description: 'Manajemen pengguna, sync EMIS, master data' },
    { code: 'PORTAL_WALSAN', name: 'Portal Wali Santri', group: 'Layanan', description: 'Persetujuan pendaftaran dan layanan informasi wali' },
  ];

  const moduleList = [];
  for (const m of modulesData) {
    const mod = await prisma.systemModule.upsert({
      where: { code: m.code },
      update: { name: m.name, group: m.group, description: m.description, isSystem: true },
      create: { code: m.code, name: m.name, group: m.group, description: m.description, isSystem: true },
    });
    moduleList.push(mod);
    console.log(`  ✓ Modul: ${mod.code} - ${mod.name} (${mod.group})`);
  }

  // ==========================================
  // 4. SEED ROLE PERMISSIONS MATRIX
  // ==========================================
  console.log('\n--- 4. Seeding Role Permissions Matrix ---');
  for (const mod of moduleList) {
    // 1. ADMIN_PUSAT -> Full access
    await prisma.rolePermission.upsert({
      where: { roleId_moduleId: { roleId: adminPusat.id, moduleId: mod.id } },
      update: { canCreate: true, canRead: true, canUpdate: true, canDelete: true, canExport: true, canManageFiles: true },
      create: { roleId: adminPusat.id, moduleId: mod.id, canCreate: true, canRead: true, canUpdate: true, canDelete: true, canExport: true, canManageFiles: true },
    });

    // 2. AUDITOR -> Read & Export only
    await prisma.rolePermission.upsert({
      where: { roleId_moduleId: { roleId: auditor.id, moduleId: mod.id } },
      update: { canCreate: false, canRead: true, canUpdate: false, canDelete: false, canExport: true, canManageFiles: false },
      create: { roleId: auditor.id, moduleId: mod.id, canCreate: false, canRead: true, canUpdate: false, canDelete: false, canExport: true, canManageFiles: false },
    });

    // 3. WILAYAH -> Read/Export all, Write on specific operational modules
    const isWilayahWritable = ['SANTRI', 'AKADEMIK', 'ABSENSI', 'SARPRAS', 'SURAT'].includes(mod.code);
    await prisma.rolePermission.upsert({
      where: { roleId_moduleId: { roleId: wilayahRole.id, moduleId: mod.id } },
      update: { canCreate: isWilayahWritable, canRead: true, canUpdate: isWilayahWritable, canDelete: false, canExport: true, canManageFiles: isWilayahWritable },
      create: { roleId: wilayahRole.id, moduleId: mod.id, canCreate: isWilayahWritable, canRead: true, canUpdate: isWilayahWritable, canDelete: false, canExport: true, canManageFiles: isWilayahWritable },
    });

    // 4. CABANG -> Operational on all except PENGATURAN sistem pusat
    const isCabangAllowed = mod.code !== 'PENGATURAN';
    await prisma.rolePermission.upsert({
      where: { roleId_moduleId: { roleId: cabangRole.id, moduleId: mod.id } },
      update: { canCreate: isCabangAllowed, canRead: isCabangAllowed, canUpdate: isCabangAllowed, canDelete: mod.code === 'SARPRAS' || mod.code === 'SURAT', canExport: isCabangAllowed, canManageFiles: isCabangAllowed },
      create: { roleId: cabangRole.id, moduleId: mod.id, canCreate: isCabangAllowed, canRead: isCabangAllowed, canUpdate: isCabangAllowed, canDelete: mod.code === 'SARPRAS' || mod.code === 'SURAT', canExport: isCabangAllowed, canManageFiles: isCabangAllowed },
    });

    // 5. WALI_KELAS & GURU
    const isTeacherModule = ['SANTRI', 'AKADEMIK', 'ABSENSI', 'BANK_SOAL'].includes(mod.code);
    await prisma.rolePermission.upsert({
      where: { roleId_moduleId: { roleId: waliKelasRole.id, moduleId: mod.id } },
      update: { canCreate: ['AKADEMIK', 'ABSENSI'].includes(mod.code), canRead: isTeacherModule, canUpdate: ['AKADEMIK', 'ABSENSI'].includes(mod.code), canDelete: false, canExport: isTeacherModule, canManageFiles: false },
      create: { roleId: waliKelasRole.id, moduleId: mod.id, canCreate: ['AKADEMIK', 'ABSENSI'].includes(mod.code), canRead: isTeacherModule, canUpdate: ['AKADEMIK', 'ABSENSI'].includes(mod.code), canDelete: false, canExport: isTeacherModule, canManageFiles: false },
    });

    await prisma.rolePermission.upsert({
      where: { roleId_moduleId: { roleId: guruRole.id, moduleId: mod.id } },
      update: { canCreate: ['BANK_SOAL', 'ABSENSI'].includes(mod.code), canRead: isTeacherModule, canUpdate: ['BANK_SOAL', 'ABSENSI'].includes(mod.code), canDelete: false, canExport: false, canManageFiles: false },
      create: { roleId: guruRole.id, moduleId: mod.id, canCreate: ['BANK_SOAL', 'ABSENSI'].includes(mod.code), canRead: isTeacherModule, canUpdate: ['BANK_SOAL', 'ABSENSI'].includes(mod.code), canDelete: false, canExport: false, canManageFiles: false },
    });
  }
  console.log('  ✓ Berhasil membuat matriks hak akses Role vs System Modules');

  // ==========================================
  // 5. MIGRASI PENGGUNA EKSISTING KE USER_ASSIGNMENT
  // ==========================================
  console.log('\n--- 5. Migrasi Pengguna Eksisting ke UserAssignment ---');
  const existingUsers = await prisma.user.findMany({
    include: {
      assignments: true,
      cabang: { select: { id: true, wilayahId: true } },
    },
  });

  console.log(`Ditemukan ${existingUsers.length} pengguna di database.`);
  let migratedCount = 0;
  let skippedCount = 0;

  for (const user of existingUsers) {
    if (user.assignments && user.assignments.length > 0) {
      skippedCount++;
      continue;
    }

    const assignedRole = roleMap.get(user.scope) || cabangRole;
    const wilayahId = user.wilayahId || user.cabang?.wilayahId || null;
    const cabangId = assignedRole.level >= 3 ? (user.cabangId || null) : null;

    // Tentukan scopes awal berdasarkan user.divisi
    const targetScopeCodes: string[] = [];
    if (user.scope === 'GLOBAL' || user.divisi === 'ALL' || user.divisi === 'PENGAWAS') {
      targetScopeCodes.push('ALL');
    } else if (user.divisi === 'FORMAL') {
      targetScopeCodes.push('OKUL', 'MUADALAH');
    } else if (user.divisi === 'PESANTREN') {
      targetScopeCodes.push('DAIMI');
    } else {
      targetScopeCodes.push('ALL');
    }

    // Buat assignment baru
    const assignment = await prisma.userAssignment.create({
      data: {
        userId: user.id,
        roleId: assignedRole.id,
        wilayahId: assignedRole.level >= 2 ? wilayahId : null,
        cabangId: assignedRole.level >= 3 ? cabangId : null,
        isDefault: true,
      },
    });

    // Hubungkan program scopes
    for (const code of targetScopeCodes) {
      const pScope = scopeMap.get(code);
      if (pScope) {
        await prisma.assignmentProgramScope.create({
          data: {
            assignmentId: assignment.id,
            programScopeId: pScope.id,
          },
        });
      }
    }

    migratedCount++;
  }

  console.log(`  ✓ Berhasil memigrasikan ${migratedCount} pengguna ke UserAssignment (Dilewati: ${skippedCount}).`);
  console.log('\n🎉 Selesai! Inisialisasi & Migrasi Enterprise User Management RBAC sukses.');
}

main()
  .catch((e) => {
    console.error('❌ Gagal menjalankan seed script:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
