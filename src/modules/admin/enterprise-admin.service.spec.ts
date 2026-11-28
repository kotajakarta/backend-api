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

  it('createScope menyimpan genderScope L/P dan memaksa ALL bila isGlobal aktif', async () => {
    const createdPayloads: Array<Record<string, unknown>> = [];
    const prisma = makePrisma({
      programScope: {
        findUnique: async (args: { where: { code?: string; id?: string } }) => {
          if (args.where.code) return null;
          return {
            id: args.where.id,
            code: 'TURKIYE_PUTRA',
            name: 'Turkiye Putra',
            isGlobal: false,
            genderScope: 'L',
            allowedCountries: [],
          };
        },
        create: async (args: { data: Record<string, unknown> }) => {
          createdPayloads.push(args.data);
          return { id: 'scope-new', ...args.data };
        },
      },
    });
    const service = new EnterpriseAdminService(prisma);

    await service.createScope({
      code: 'TURKIYE_PUTRA',
      name: 'Turkiye Putra',
      isGlobal: false,
      genderScope: 'L',
    });
    assert.equal(createdPayloads[0].genderScope, 'L');

    await service.createScope({
      code: 'GLOBAL_TEST',
      name: 'Global Test',
      isGlobal: true,
      genderScope: 'P',
    });
    assert.equal(createdPayloads[1].genderScope, 'ALL');
  });

  it('updateScope menolak genderScope tidak valid dan memaksa ALL untuk scope ALL', async () => {
    const updatedPayloads: Array<Record<string, unknown>> = [];
    const prisma = makePrisma({
      programScope: {
        findUnique: async (args: { where: { id: string } }) => ({
          id: args.where.id,
          code: args.where.id === 'scope-all' ? 'ALL' : 'TURKIYE_PUTRI',
          name: 'Scope Test',
          isGlobal: args.where.id === 'scope-all',
          genderScope: 'ALL',
          allowedCountries: [],
        }),
        update: async (args: { data: Record<string, unknown> }) => {
          updatedPayloads.push(args.data);
          return args.data;
        },
      },
    });
    const service = new EnterpriseAdminService(prisma);

    await assert.rejects(
      () => service.updateScope('scope-putri', { genderScope: 'INVALID' as never }),
      /genderScope|Jenis kelamin/i,
    );

    await service.updateScope('scope-putri', { genderScope: 'P' });
    assert.equal(updatedPayloads[0].genderScope, 'P');

    await service.updateScope('scope-all', { genderScope: 'L' });
    assert.equal(updatedPayloads[1].genderScope, 'ALL');
  });
});
