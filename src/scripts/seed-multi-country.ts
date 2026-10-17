import 'dotenv/config';
import { PrismaClient, FormTargetType, FormInputType } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const COUNTRIES = [
  { code: 'ID', name: 'Indonesia', phoneCode: '+62', currency: 'IDR', currencySymbol: 'Rp', timezone: 'Asia/Jakarta' },
  { code: 'TR', name: 'Turkiye', phoneCode: '+90', currency: 'TRY', currencySymbol: '₺', timezone: 'Europe/Istanbul' },
  { code: 'MY', name: 'Malaysia', phoneCode: '+60', currency: 'MYR', currencySymbol: 'RM', timezone: 'Asia/Kuala_Lumpur' },
  { code: 'SG', name: 'Singapore', phoneCode: '+65', currency: 'SGD', currencySymbol: 'S$', timezone: 'Asia/Singapore' },
  { code: 'TH', name: 'Thailand', phoneCode: '+66', currency: 'THB', currencySymbol: '฿', timezone: 'Asia/Bangkok' },
  { code: 'KH', name: 'Cambodia', phoneCode: '+855', currency: 'KHR', currencySymbol: '៛', timezone: 'Asia/Phnom_Penh' },
  { code: 'BD', name: 'Bangladesh', phoneCode: '+880', currency: 'BDT', currencySymbol: '৳', timezone: 'Asia/Dhaka' },
];

async function main() {
  console.log('🌍 Memulai Seeding Multi-Country Enterprise...');

  // 1. Seed Countries
  const countryMap = new Map<string, string>();
  for (const c of COUNTRIES) {
    const record = await prisma.country.upsert({
      where: { code: c.code },
      update: {
        name: c.name,
        phoneCode: c.phoneCode,
        currency: c.currency,
        currencySymbol: c.currencySymbol,
        timezone: c.timezone,
        isActive: true,
      },
      create: {
        code: c.code,
        name: c.name,
        phoneCode: c.phoneCode,
        currency: c.currency,
        currencySymbol: c.currencySymbol,
        timezone: c.timezone,
        isActive: true,
      },
    });
    countryMap.set(c.code, record.id);
  }
  console.log(`✅ ${countryMap.size} negara berhasil di-seed (ID, TR, MY, SG, TH, KH, BD).`);

  const indonesiaId = countryMap.get('ID')!;

  // 2. Migrasi Cabang Eksisting ke Negara Indonesia (ID)
  const updatedCabang = await prisma.cabang.updateMany({
    where: {
      OR: [
        { countryId: null },
        { countryId: '' },
      ],
    },
    data: {
      countryId: indonesiaId,
      alamatNegara: 'Indonesia',
    },
  });
  console.log(`✅ ${updatedCabang.count} cabang eksisting berhasil dikaitkan ke negara Indonesia.`);

  // 3. Upsert Role SUPERADMIN (Level 0, parentId: null)
  const superadminRole = await prisma.role.upsert({
    where: { code: 'SUPERADMIN' },
    update: {
      name: 'Super Admin (Global)',
      description: 'Pengelola global lintas negara dengan hak akses tertinggi tanpa batasan teritorial',
      level: 0,
      isSystem: true,
    },
    create: {
      code: 'SUPERADMIN',
      name: 'Super Admin (Global)',
      description: 'Pengelola global lintas negara dengan hak akses tertinggi tanpa batasan teritorial',
      level: 0,
      isSystem: true,
    },
  });
  console.log(`✅ Role SUPERADMIN siap (ID: ${superadminRole.id}, Level: 0).`);

  // 4. Update ADMIN_PUSAT menjadi anak dari SUPERADMIN
  const adminPusat = await prisma.role.findUnique({ where: { code: 'ADMIN_PUSAT' } });
  if (adminPusat) {
    await prisma.role.update({
      where: { id: adminPusat.id },
      data: {
        parent: { connect: { id: superadminRole.id } },
        level: 1,
      },
    });
    console.log(`✅ Role ADMIN_PUSAT berhasil diperbarui sebagai anak dari SUPERADMIN.`);
  }

  // 5. Pastikan Role SUPERADMIN memiliki izin penuh pada seluruh SystemModule
  const allModules = await prisma.systemModule.findMany();
  for (const mod of allModules) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_moduleId: {
          roleId: superadminRole.id,
          moduleId: mod.id,
        },
      },
      update: {
        canCreate: true,
        canRead: true,
        canUpdate: true,
        canDelete: true,
        canExport: true,
        canManageFiles: true,
      },
      create: {
        roleId: superadminRole.id,
        moduleId: mod.id,
        canCreate: true,
        canRead: true,
        canUpdate: true,
        canDelete: true,
        canExport: true,
        canManageFiles: true,
      },
    });
  }
  console.log(`✅ Izin penuh modul (${allModules.length} modul) diberikan kepada role SUPERADMIN.`);

  // 6. Hubungkan Scope MUADALAH eksklusif ke negara ID (Indonesia)
  const muadalahScope = await prisma.programScope.findUnique({ where: { code: 'MUADALAH' } });
  if (muadalahScope) {
    await prisma.programScopeCountry.upsert({
      where: {
        scopeId_countryId: {
          scopeId: muadalahScope.id,
          countryId: indonesiaId,
        },
      },
      update: {},
      create: {
        scopeId: muadalahScope.id,
        countryId: indonesiaId,
      },
    });
    console.log(`✅ Scope MUADALAH berhasil diikat secara eksklusif ke negara Indonesia.`);
  }

  // 7. Seed Dynamic Field Presets
  const FIELD_PRESETS: Array<{
    countryCode: string;
    targetType: FormTargetType;
    fieldKey: string;
    label: string;
    inputType: FormInputType;
    isRequired: boolean;
    validationRule?: any;
    sortOrder: number;
  }> = [
    // --- INDONESIA (ID) - STUDENT ---
    {
      countryCode: 'ID',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'nik',
      label: 'NIK (Nomor Induk Kependudukan)',
      inputType: FormInputType.TEXT,
      isRequired: true,
      validationRule: { regex: '^[0-9]{16}$', minLength: 16, maxLength: 16 },
      sortOrder: 1,
    },
    {
      countryCode: 'ID',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'no_kk',
      label: 'Nomor Kartu Keluarga (KK)',
      inputType: FormInputType.TEXT,
      isRequired: false,
      validationRule: { regex: '^[0-9]{16}$', minLength: 16, maxLength: 16 },
      sortOrder: 2,
    },
    {
      countryCode: 'ID',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'nisn',
      label: 'NISN (Nomor Induk Siswa Nasional)',
      inputType: FormInputType.TEXT,
      isRequired: false,
      validationRule: { regex: '^[0-9]{10}$', minLength: 10, maxLength: 10 },
      sortOrder: 3,
    },
    {
      countryCode: 'ID',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'akte_doc',
      label: 'Dokumen Akte Kelahiran',
      inputType: FormInputType.FILE_UPLOAD,
      isRequired: false,
      sortOrder: 4,
    },
    {
      countryCode: 'ID',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'kk_doc',
      label: 'Dokumen Kartu Keluarga',
      inputType: FormInputType.FILE_UPLOAD,
      isRequired: false,
      sortOrder: 5,
    },
    {
      countryCode: 'ID',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'emis_id',
      label: 'Nomor Registrasi EMIS Kemenag',
      inputType: FormInputType.TEXT,
      isRequired: false,
      sortOrder: 6,
    },

    // --- INDONESIA (ID) - STAFF ---
    {
      countryCode: 'ID',
      targetType: FormTargetType.STAFF,
      fieldKey: 'nik',
      label: 'NIK KTP Pegawai',
      inputType: FormInputType.TEXT,
      isRequired: true,
      validationRule: { regex: '^[0-9]{16}$', minLength: 16, maxLength: 16 },
      sortOrder: 1,
    },
    {
      countryCode: 'ID',
      targetType: FormTargetType.STAFF,
      fieldKey: 'ktp_doc',
      label: 'Foto / Scan KTP',
      inputType: FormInputType.FILE_UPLOAD,
      isRequired: false,
      sortOrder: 2,
    },
    {
      countryCode: 'ID',
      targetType: FormTargetType.STAFF,
      fieldKey: 'ijazah_doc',
      label: 'Dokumen Ijazah Terakhir',
      inputType: FormInputType.FILE_UPLOAD,
      isRequired: false,
      sortOrder: 3,
    },

    // --- TURKIYE (TR) - STUDENT ---
    {
      countryCode: 'TR',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'tc_kimlik',
      label: 'T.C. Kimlik Numarası',
      inputType: FormInputType.TEXT,
      isRequired: false,
      validationRule: { regex: '^[0-9]{11}$', minLength: 11, maxLength: 11 },
      sortOrder: 1,
    },
    {
      countryCode: 'TR',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'yabanci_kimlik',
      label: 'Yabancı Kimlik No (99...)',
      inputType: FormInputType.TEXT,
      isRequired: false,
      validationRule: { regex: '^99[0-9]{9}$', minLength: 11, maxLength: 11 },
      sortOrder: 2,
    },
    {
      countryCode: 'TR',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'pasaport_no',
      label: 'Pasaport Numarası',
      inputType: FormInputType.TEXT,
      isRequired: false,
      sortOrder: 3,
    },
    {
      countryCode: 'TR',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'pasaport_gecerlilik',
      label: 'Pasaport Bitiş Tarihi',
      inputType: FormInputType.DATE,
      isRequired: false,
      sortOrder: 4,
    },
    {
      countryCode: 'TR',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'ikamet_no',
      label: 'İkamet Tezkeresi / Belge No',
      inputType: FormInputType.TEXT,
      isRequired: false,
      sortOrder: 5,
    },
    {
      countryCode: 'TR',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'ikamet_doc',
      label: 'İkamet İzni Belgesi',
      inputType: FormInputType.FILE_UPLOAD,
      isRequired: false,
      sortOrder: 6,
    },

    // --- TURKIYE (TR) - STAFF ---
    {
      countryCode: 'TR',
      targetType: FormTargetType.STAFF,
      fieldKey: 'tc_kimlik',
      label: 'T.C. Kimlik Numarası',
      inputType: FormInputType.TEXT,
      isRequired: true,
      validationRule: { regex: '^[0-9]{11}$', minLength: 11, maxLength: 11 },
      sortOrder: 1,
    },
    {
      countryCode: 'TR',
      targetType: FormTargetType.STAFF,
      fieldKey: 'pasaport_no',
      label: 'Pasaport Numarası',
      inputType: FormInputType.TEXT,
      isRequired: false,
      sortOrder: 2,
    },
    {
      countryCode: 'TR',
      targetType: FormTargetType.STAFF,
      fieldKey: 'ikamet_doc',
      label: 'İkamet / Çalışma İzni',
      inputType: FormInputType.FILE_UPLOAD,
      isRequired: false,
      sortOrder: 3,
    },

    // --- MALAYSIA (MY) - STUDENT ---
    {
      countryCode: 'MY',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'mykad_mykid',
      label: 'No. MyKad / MyKid',
      inputType: FormInputType.TEXT,
      isRequired: false,
      validationRule: { regex: '^[0-9]{12}$', minLength: 12, maxLength: 12 },
      sortOrder: 1,
    },
    {
      countryCode: 'MY',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'passport_no',
      label: 'Nombor Pasport',
      inputType: FormInputType.TEXT,
      isRequired: false,
      sortOrder: 2,
    },
    {
      countryCode: 'MY',
      targetType: FormTargetType.STUDENT,
      fieldKey: 'passport_doc',
      label: 'Dokumen Pasport',
      inputType: FormInputType.FILE_UPLOAD,
      isRequired: false,
      sortOrder: 3,
    },

    // --- MALAYSIA (MY) - STAFF ---
    {
      countryCode: 'MY',
      targetType: FormTargetType.STAFF,
      fieldKey: 'mykad_no',
      label: 'Nombor MyKad',
      inputType: FormInputType.TEXT,
      isRequired: true,
      validationRule: { regex: '^[0-9]{12}$', minLength: 12, maxLength: 12 },
      sortOrder: 1,
    },
    {
      countryCode: 'MY',
      targetType: FormTargetType.STAFF,
      fieldKey: 'passport_no',
      label: 'Nombor Pasport Pegawai',
      inputType: FormInputType.TEXT,
      isRequired: false,
      sortOrder: 2,
    },
  ];

  let insertedFields = 0;
  for (const f of FIELD_PRESETS) {
    const cId = countryMap.get(f.countryCode);
    if (!cId) continue;
    await prisma.countryFieldConfig.upsert({
      where: {
        countryId_targetType_fieldKey: {
          countryId: cId,
          targetType: f.targetType,
          fieldKey: f.fieldKey,
        },
      },
      update: {
        label: f.label,
        inputType: f.inputType,
        isRequired: f.isRequired,
        validationRule: f.validationRule || null,
        sortOrder: f.sortOrder,
        isActive: true,
      },
      create: {
        countryId: cId,
        targetType: f.targetType,
        fieldKey: f.fieldKey,
        label: f.label,
        inputType: f.inputType,
        isRequired: f.isRequired,
        validationRule: f.validationRule || null,
        sortOrder: f.sortOrder,
        isActive: true,
      },
    });
    insertedFields++;
  }
  console.log(`✅ ${insertedFields} preset field konfigurasi formulir berhasil di-seed.`);

  console.log('🎉 Seeding Multi-Country Enterprise Berhasil Penuh!');
}

main()
  .catch((e) => {
    console.error('❌ Error saat seeding multi-country:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
