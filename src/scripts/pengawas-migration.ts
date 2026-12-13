import type { PrismaClient } from '@prisma/client';

export interface PengawasMigrationResult {
  found: number;
  updated: number;
  userIds: string[];
}

/**
 * Akun PENGAWAS disamakan dengan AUDITOR: scope AUDITOR, divisi ALL, dan
 * assignment default ber-role AUDITOR (tanpa wilayah/cabang, program scope ALL).
 * Idempoten: user yang sudah dimigrasi tidak lagi ber-divisi PENGAWAS.
 */
export async function migratePengawasToAuditor(
  prisma: PrismaClient,
  options: { apply: boolean },
): Promise<PengawasMigrationResult> {
  const auditorRole = await prisma.role.findUnique({ where: { code: 'AUDITOR' } });
  if (!auditorRole) {
    throw new Error('Role AUDITOR tidak ditemukan. Jalankan seed-enterprise-rbac terlebih dahulu.');
  }

  const users = await prisma.user.findMany({
    where: { divisi: 'PENGAWAS' },
    select: { id: true, assignments: { select: { id: true, roleId: true } } },
  });
  const userIds = users.map((user) => user.id);

  if (!options.apply) {
    return { found: users.length, updated: 0, userIds };
  }

  const allScope = await prisma.programScope.findUnique({ where: { code: 'ALL' } });

  let updated = 0;
  for (const user of users) {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { scope: 'AUDITOR', divisi: 'ALL' },
      });

      await tx.userAssignment.updateMany({
        where: { userId: user.id },
        data: { isDefault: false },
      });

      const auditorAssignment = user.assignments.find((a) => a.roleId === auditorRole.id);
      if (auditorAssignment) {
        await tx.userAssignment.update({
          where: { id: auditorAssignment.id },
          data: { isDefault: true },
        });
        return;
      }

      const created = await tx.userAssignment.create({
        data: {
          userId: user.id,
          roleId: auditorRole.id,
          wilayahId: null,
          cabangId: null,
          isDefault: true,
        },
      });
      if (allScope) {
        await tx.assignmentProgramScope.create({
          data: { assignmentId: created.id, programScopeId: allScope.id },
        });
      }
    });
    updated++;
  }

  return { found: users.length, updated, userIds };
}
