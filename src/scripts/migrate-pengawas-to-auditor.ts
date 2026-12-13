/**
 * Migrasi data: akun ber-divisi PENGAWAS → AUDITOR.
 *
 *   npx tsx src/scripts/migrate-pengawas-to-auditor.ts           # dry-run (default), tidak menulis
 *   npx tsx src/scripts/migrate-pengawas-to-auditor.ts --apply   # terapkan perubahan
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { migratePengawasToAuditor } from './pengawas-migration.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  console.log(apply ? 'Mode: APPLY (menulis ke database)' : 'Mode: DRY-RUN (tidak ada perubahan)');

  const result = await migratePengawasToAuditor(prisma, { apply });

  console.log(`Akun PENGAWAS ditemukan: ${result.found}`);
  console.log(`Akun dimigrasi ke AUDITOR: ${result.updated}`);
  if (result.userIds.length > 0) {
    console.log(`ID user: ${result.userIds.join(', ')}`);
  }
  if (!apply && result.found > 0) {
    console.log('Jalankan ulang dengan --apply untuk menerapkan.');
  }
}

main()
  .catch((error: unknown) => {
    console.error('Gagal menjalankan migrasi PENGAWAS → AUDITOR:', error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
