/**
 * Run with:
 *   npx tsx --test src/scripts/pengawas-migration.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { migratePengawasToAuditor } from './pengawas-migration.js';

function makePrisma(opts: { auditorRole?: any; users?: any[] } = {}) {
  const calls = {
    userUpdate: [] as any[],
    assignmentCreate: [] as any[],
    assignmentUpdateMany: [] as any[],
    assignmentUpdate: [] as any[],
    scopeLinkCreate: [] as any[],
  };
  const tx: any = {
    role: {
      findUnique: async () =>
        opts.auditorRole === undefined ? { id: 'r-auditor', code: 'AUDITOR' } : opts.auditorRole,
    },
    programScope: { findUnique: async () => ({ id: 'ps-all', code: 'ALL' }) },
    user: {
      findMany: async () => opts.users ?? [],
      update: async (args: any) => {
        calls.userUpdate.push(args);
        return { id: args.where.id };
      },
    },
    userAssignment: {
      create: async (args: any) => {
        calls.assignmentCreate.push(args);
        return { id: 'asgn-new', ...args.data };
      },
      updateMany: async (args: any) => {
        calls.assignmentUpdateMany.push(args);
        return { count: 1 };
      },
      update: async (args: any) => {
        calls.assignmentUpdate.push(args);
        return { id: args.where.id };
      },
    },
    assignmentProgramScope: {
      create: async (args: any) => {
        calls.scopeLinkCreate.push(args);
        return args.data;
      },
    },
  };
  const prisma: any = { ...tx, $transaction: async (fn: any) => fn(tx) };
  return { prisma, calls };
}

const twoUsers = [
  { id: 'u-1', assignments: [{ id: 'a-1', roleId: 'r-cabang' }] },
  { id: 'u-2', assignments: [{ id: 'a-2', roleId: 'r-auditor' }] },
];

describe('migratePengawasToAuditor', () => {
  it('dry-run hanya menghitung, tidak menulis apa pun', async () => {
    const { prisma, calls } = makePrisma({ users: twoUsers });
    const result = await migratePengawasToAuditor(prisma, { apply: false });
    assert.deepEqual(result, { found: 2, updated: 0, userIds: ['u-1', 'u-2'] });
    assert.equal(calls.userUpdate.length, 0);
    assert.equal(calls.assignmentCreate.length, 0);
  });

  it('apply mengubah scope/divisi dan memastikan assignment AUDITOR default', async () => {
    const { prisma, calls } = makePrisma({ users: twoUsers });
    const result = await migratePengawasToAuditor(prisma, { apply: true });
    assert.deepEqual(result, { found: 2, updated: 2, userIds: ['u-1', 'u-2'] });

    assert.deepEqual(
      calls.userUpdate.map((c) => [c.where.id, c.data]),
      [
        ['u-1', { scope: 'AUDITOR', divisi: 'ALL' }],
        ['u-2', { scope: 'AUDITOR', divisi: 'ALL' }],
      ],
    );
    // u-1 belum punya assignment AUDITOR → dibuatkan, default, tanpa teritori
    assert.equal(calls.assignmentCreate.length, 1);
    assert.deepEqual(calls.assignmentCreate[0].data, {
      userId: 'u-1',
      roleId: 'r-auditor',
      wilayahId: null,
      cabangId: null,
      isDefault: true,
    });
    assert.deepEqual(calls.scopeLinkCreate[0].data, { assignmentId: 'asgn-new', programScopeId: 'ps-all' });
    // u-2 sudah punya → assignment itu dijadikan default
    assert.deepEqual(calls.assignmentUpdate[0], { where: { id: 'a-2' }, data: { isDefault: true } });
    // assignment lain di-nondefault-kan untuk kedua user
    assert.deepEqual(
      calls.assignmentUpdateMany.map((c) => c.where.userId),
      ['u-1', 'u-2'],
    );
  });

  it('role AUDITOR tidak ada → throw', async () => {
    const { prisma } = makePrisma({ auditorRole: null, users: twoUsers });
    await assert.rejects(() => migratePengawasToAuditor(prisma, { apply: true }), /AUDITOR/);
  });
});
