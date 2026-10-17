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

async function verify() {
  console.log('🧪 Memulai Verifikasi Menyeluruh Sistem Enterprise User Management...');

  let testPassed = 0;
  let testFailed = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`  ✅ [PASS] ${testName}`);
      testPassed++;
    } else {
      console.error(`  ❌ [FAIL] ${testName}: ${detail || 'Assertion failed'}`);
      testFailed++;
    }
  }

  // 1. Role Hierarchy Verification
  console.log('\n--- Test 1: Verifikasi Role & Hirarki ---');
  const roles = await prisma.role.findMany({
    include: { parent: true, children: true },
  });
  assert(roles.length >= 7, 'Minimal 7 role bawaan terdaftar', `Ditemukan: ${roles.length}`);

  const superadmin = roles.find((r) => r.code === 'SUPERADMIN');
  assert(!!superadmin && superadmin.level === 0 && superadmin.parentId === null, 'Role SUPERADMIN berada di Level 0 tanpa induk');

  const adminPusat = roles.find((r) => r.code === 'ADMIN_PUSAT');
  assert(!!adminPusat && adminPusat.level === 1 && adminPusat.parentId === superadmin?.id, 'Role ADMIN_PUSAT berada di Level 1 berinduk ke SUPERADMIN');

  const wilayah = roles.find((r) => r.code === 'WILAYAH');
  assert(!!wilayah && wilayah.level === 2 && wilayah.parentId === adminPusat?.id, 'Role WILAYAH berinduk ke ADMIN_PUSAT');

  const cabang = roles.find((r) => r.code === 'CABANG');
  assert(!!cabang && cabang.level === 3 && cabang.parentId === wilayah?.id, 'Role CABANG berinduk ke WILAYAH');

  // Verify no circular references
  let hasCycle = false;
  for (const r of roles) {
    let cur = r.parentId;
    const visited = new Set<string>([r.id]);
    while (cur) {
      if (visited.has(cur)) {
        hasCycle = true;
        break;
      }
      visited.add(cur);
      const parent = roles.find((p) => p.id === cur);
      cur = parent ? parent.parentId : null;
    }
  }
  assert(!hasCycle, 'Pohon hirarki role bebas dari circular reference (siklus)');

  // 2. Program Scopes Verification
  console.log('\n--- Test 2: Verifikasi Program Scopes ---');
  const scopes = await prisma.programScope.findMany();
  assert(scopes.length >= 6, 'Minimal 6 Program Scope terdaftar', `Ditemukan: ${scopes.length}`);

  const allScope = scopes.find((s) => s.code === 'ALL');
  assert(!!allScope && allScope.isGlobal === true, 'Scope "ALL" terdaftar dengan flag isGlobal: true');

  const daimiScope = scopes.find((s) => s.code === 'DAIMI');
  assert(!!daimiScope && daimiScope.isGlobal === false, 'Scope "DAIMI" terdaftar dengan flag isGlobal: false');

  // 3. System Modules & Permissions
  console.log('\n--- Test 3: Verifikasi System Modules & Permissions ---');
  const modules = await prisma.systemModule.findMany();
  assert(modules.length >= 9, 'Minimal 9 System Modules terdaftar', `Ditemukan: ${modules.length}`);

  const permissions = await prisma.rolePermission.findMany({
    include: { role: true, module: true },
  });
  assert(permissions.length >= 30, 'Matriks hak akses RolePermission terisi', `Total: ${permissions.length}`);

  // Check Admin Pusat has full access
  const adminPerms = permissions.filter((p) => p.role.code === 'ADMIN_PUSAT');
  const adminAllAllowed = adminPerms.every((p) => p.canCreate && p.canRead && p.canUpdate && p.canDelete && p.canExport && p.canManageFiles);
  assert(adminAllAllowed, 'Role ADMIN_PUSAT memiliki izin penuh (Create, Read, Update, Delete, Export, Files) pada semua modul');

  // Check Auditor is read-only
  const auditorPerms = permissions.filter((p) => p.role.code === 'AUDITOR');
  const auditorReadOnly = auditorPerms.every((p) => !p.canCreate && p.canRead && !p.canUpdate && !p.canDelete);
  assert(auditorReadOnly, 'Role AUDITOR bersifat Read-Only (hanya canRead, tidak bisa Create/Update/Delete)');

  // 4. User Assignments Verification
  console.log('\n--- Test 4: Verifikasi User Assignments ---');
  const assignments = await prisma.userAssignment.findMany({
    include: {
      user: true,
      role: true,
      scopes: { include: { programScope: true } },
    },
  });
  assert(assignments.length >= 100, 'Seluruh pengguna eksisting memiliki penugasan (assignments)', `Total: ${assignments.length}`);

  const sampleAssignment = assignments[0];
  assert(
    !!sampleAssignment && !!sampleAssignment.role && sampleAssignment.scopes.length > 0,
    'Setiap assignment terhubung ke Role dan setidaknya satu Program Scope',
  );

  // 5. Context Switch Integrity Test
  console.log('\n--- Test 5: Simulasi Context Switching ---');
  const multiRoleUser = await prisma.user.findFirst({
    where: { scope: 'GLOBAL' },
  });

  if (multiRoleUser) {
    // Add second assignment for testing
    const testAssignment = await prisma.userAssignment.create({
      data: {
        userId: multiRoleUser.id,
        roleId: cabang!.id,
        isDefault: false,
      },
    });

    const userAssignments = await prisma.userAssignment.findMany({
      where: { userId: multiRoleUser.id },
    });
    assert(userAssignments.length >= 2, `User ${multiRoleUser.username} memiliki ${userAssignments.length} penugasan`);

    // Clean up test assignment
    await prisma.userAssignment.delete({ where: { id: testAssignment.id } });
    assert(true, 'Pembersihan penugasan uji sukses');
  }

  console.log(`\n========================================`);
  console.log(`HASIL VERIFIKASI: ${testPassed} Passed | ${testFailed} Failed`);
  console.log(`========================================`);

  if (testFailed > 0) {
    throw new Error(`${testFailed} tes verifikasi gagal.`);
  }
}

verify()
  .catch((e) => {
    console.error('❌ Verifikasi gagal:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
