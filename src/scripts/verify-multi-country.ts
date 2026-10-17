import 'dotenv/config';
import { PrismaClient, FormTargetType } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { EnterpriseAdminService } from '../modules/admin/enterprise-admin.service.js';
import { BadRequestException } from '@nestjs/common';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter }) as any;
const enterpriseService = new EnterpriseAdminService(prisma);

let passedCount = 0;
let failedCount = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ [PASS] ${message}`);
    passedCount++;
  } else {
    console.error(`  ❌ [FAIL] ${message}`);
    failedCount++;
  }
}

async function main() {
  console.log('🧪 Memulai Verifikasi Menyeluruh Sistem Multi-Country Enterprise...\n');

  // ==========================================
  // Test 1: Master Countries & Branch Association
  // ==========================================
  console.log('--- Test 1: Verifikasi Master Negara & Cabang ---');
  const countries = await prisma.country.findMany();
  assert(countries.length >= 7, `Minimal 7 negara terdaftar (Ditemukan: ${countries.length})`);

  const idCountry = countries.find((c: any) => c.code === 'ID');
  const trCountry = countries.find((c: any) => c.code === 'TR');
  const thCountry = countries.find((c: any) => c.code === 'TH');

  assert(!!idCountry, 'Negara Indonesia (ID) terdaftar');
  assert(!!trCountry, 'Negara Turkiye (TR) terdaftar');
  assert(!!thCountry, 'Negara Thailand (TH) terdaftar');

  const cabangWithoutCountry = await prisma.cabang.count({
    where: { OR: [{ countryId: null }, { countryId: '' }] },
  });
  assert(cabangWithoutCountry === 0, `Seluruh cabang eksisting terikat ke negara (Cabang tanpa negara: ${cabangWithoutCountry})`);

  // ==========================================
  // Test 2: Role Superadmin & Hierarchy
  // ==========================================
  console.log('\n--- Test 2: Verifikasi Hirarki Role Superadmin ---');
  const superadmin = await prisma.role.findUnique({ where: { code: 'SUPERADMIN' } });
  assert(!!superadmin, 'Role SUPERADMIN terdaftar di database');
  assert(superadmin?.level === 0, 'Role SUPERADMIN berada pada Level 0 (Global Root)');
  assert(superadmin?.parentId === null, 'Role SUPERADMIN tidak memiliki induk (Root)');

  const adminPusat = await prisma.role.findUnique({ where: { code: 'ADMIN_PUSAT' } });
  assert(adminPusat?.parentId === superadmin?.id, 'Role ADMIN_PUSAT berinduk ke SUPERADMIN');
  assert(adminPusat?.level === 1, 'Role ADMIN_PUSAT berada pada Level 1');

  const wilayah = await prisma.role.findUnique({ where: { code: 'WILAYAH' } });
  assert(wilayah?.parentId === adminPusat?.id, 'Role WILAYAH berinduk ke ADMIN_PUSAT');
  assert(wilayah?.level === 2, 'Role WILAYAH berada pada Level 2');

  const cabang = await prisma.role.findUnique({ where: { code: 'CABANG' } });
  assert(cabang?.parentId === wilayah?.id, 'Role CABANG berinduk ke WILAYAH');
  assert(cabang?.level === 3, 'Role CABANG berada pada Level 3');

  // ==========================================
  // Test 3: Scope-Country Affinity
  // ==========================================
  console.log('\n--- Test 3: Verifikasi Afinitas Scope terhadap Negara ---');
  const muadalahScope = await prisma.programScope.findUnique({
    where: { code: 'MUADALAH' },
    include: { allowedCountries: true },
  });
  assert(!!muadalahScope, 'Scope MUADALAH terdaftar');
  assert(
    muadalahScope?.allowedCountries.length === 1 && muadalahScope?.allowedCountries[0].countryId === idCountry?.id,
    'Scope MUADALAH terikat secara eksklusif ke negara Indonesia (ID)',
  );

  const daimiScope = await prisma.programScope.findUnique({
    where: { code: 'DAIMI' },
    include: { allowedCountries: true },
  });
  assert(
    daimiScope?.allowedCountries.length === 0,
    'Scope DAIMI bersifat Global (tidak ada batasan negara)',
  );

  // ==========================================
  // Test 4: Business Guard Validation
  // ==========================================
  console.log('\n--- Test 4: Verifikasi Guard Pembatasan Scope-Country ---');
  // Buat cabang uji coba di Thailand
  const testThaiCabang = await prisma.cabang.create({
    data: {
      name: 'Cabang Uji Coba Bangkok (Thailand)',
      countryId: thCountry?.id,
      isActive: false,
    },
  });

  let guardBlocked = false;
  try {
    await enterpriseService.validateScopeCountryAffinity([muadalahScope!.id], testThaiCabang.id);
  } catch (err: any) {
    if (err.message && err.message.toLowerCase().includes('muadalah')) {
      guardBlocked = true;
    }
  }
  assert(guardBlocked, 'Guard berhasil memblokir pemasangan scope MUADALAH pada cabang Thailand');

  // Bersihkan cabang uji coba
  await prisma.cabang.delete({ where: { id: testThaiCabang.id } });
  console.log('  ✓ Data cabang uji coba Thailand berhasil dibersihkan');

  // ==========================================
  // Test 5: Dynamic Country Form Field Configs
  // ==========================================
  console.log('\n--- Test 5: Verifikasi Presets Field Formulir Dinamis ---');
  const idStudentFields = await enterpriseService.getCountryFormFields('ID', FormTargetType.STUDENT);
  assert(idStudentFields.length >= 5, `Preset Santri Indonesia terdaftar (${idStudentFields.length} field: NIK, KK, NISN, dll)`);

  const trStudentFields = await enterpriseService.getCountryFormFields('TR', FormTargetType.STUDENT);
  assert(trStudentFields.length >= 5, `Preset Santri Turkiye terdaftar (${trStudentFields.length} field: T.C. Kimlik, Ikamet, Pasaport, dll)`);

  const myStaffFields = await enterpriseService.getCountryFormFields('MY', FormTargetType.STAFF);
  assert(myStaffFields.length >= 2, `Preset Guru Malaysia terdaftar (${myStaffFields.length} field: MyKad, Pasport)`);

  // ==========================================
  // Summary
  // ==========================================
  console.log('\n========================================');
  console.log(`HASIL VERIFIKASI: ${passedCount} Passed | ${failedCount} Failed`);
  console.log('========================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

main()
  .catch((e) => {
    console.error('❌ Error eksekusi verifikasi:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
