import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EnterpriseAdminService } from './enterprise-admin.service.js';

describe('EnterpriseAdminService - Program Scope Permissions', () => {
  function makePrisma(overrides: any = {}) {
    const tx = {
      programScope: {
        findUnique: async (args: any) => ({
          id: args.where.id,
          code: 'DAIMI',
          name: 'Tahfidz Daimi',
          isGlobal: false,
        }),
        ...overrides.programScope,
      },
      systemModule: {
        findMany: async () => [
          { id: 'mod-1', code: 'SANTRI', name: 'Data Santri', group: 'Kesiswaan' },
          { id: 'mod-2', code: 'AKADEMIK', name: 'Akademik & Rapor', group: 'Akademik' },
        ],
        ...overrides.systemModule,
      },
      programScopePermission: {
        findMany: async (args: any) => [
          {
            scopeId: args.where.scopeId,
            moduleId: 'mod-1',
            canCreate: true,
            canRead: true,
            canUpdate: true,
            canDelete: false,
            canExport: true,
            canManageFiles: false,
          },
        ],
        upsert: async (args: any) => args.create,
        ...overrides.programScopePermission,
      },
    };

    const prisma: any = {
      ...tx,
      $transaction: async (fn: any) => fn(tx),
    };

    return prisma;
  }

  it('getScopePermissions should return modules with mapped scope permissions', async () => {
    const prisma = makePrisma();
    const service = new EnterpriseAdminService(prisma);

    const result = await service.getScopePermissions('scope-daimi');
    assert.equal(result.scope.id, 'scope-daimi');
    assert.equal(result.permissions.length, 2);

    const santriPerm = result.permissions.find((p) => p.moduleCode === 'SANTRI');
    assert.equal(santriPerm?.canRead, true);
    assert.equal(santriPerm?.canCreate, true);
    assert.equal(santriPerm?.canDelete, false);

    const akademikPerm = result.permissions.find((p) => p.moduleCode === 'AKADEMIK');
    assert.equal(akademikPerm?.canRead, false);
    assert.equal(akademikPerm?.canCreate, false);
  });

  it('updateScopePermissions should upsert permissions within a transaction', async () => {
    const upsertedItems: any[] = [];
    const prisma = makePrisma({
      programScopePermission: {
        upsert: async (args: any) => {
          upsertedItems.push(args);
          return args.create;
        },
      },
    });
    const service = new EnterpriseAdminService(prisma);

    const res = await service.updateScopePermissions('scope-daimi', [
      {
        moduleId: 'mod-1',
        canCreate: true,
        canRead: true,
        canUpdate: true,
        canDelete: false,
        canExport: true,
        canManageFiles: true,
      },
    ]);

    assert.equal(res.count, 1);
    assert.equal(upsertedItems.length, 1);
    assert.equal(upsertedItems[0].where.scopeId_moduleId.scopeId, 'scope-daimi');
    assert.equal(upsertedItems[0].where.scopeId_moduleId.moduleId, 'mod-1');
    assert.equal(upsertedItems[0].update.canManageFiles, true);
  });
});
