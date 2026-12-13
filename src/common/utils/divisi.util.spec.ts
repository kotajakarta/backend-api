/**
 * Run with:
 *   npx tsx --test src/common/utils/divisi.util.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveDivisiFromScopeCodes, resolveDivisiForScopeIds } from './divisi.util.js';

describe('deriveDivisiFromScopeCodes', () => {
  it('kosong → null (tidak ada informasi divisi)', () => {
    assert.equal(deriveDivisiFromScopeCodes([], false), null);
  });
  it('ALL → ALL', () => {
    assert.equal(deriveDivisiFromScopeCodes(['ALL'], false), 'ALL');
  });
  it('isGlobal → ALL meski kode FORMAL', () => {
    assert.equal(deriveDivisiFromScopeCodes(['OKUL'], true), 'ALL');
  });
  it('OKUL → FORMAL', () => {
    assert.equal(deriveDivisiFromScopeCodes(['OKUL'], false), 'FORMAL');
  });
  it('MUADALAH → FORMAL', () => {
    assert.equal(deriveDivisiFromScopeCodes(['MUADALAH'], false), 'FORMAL');
  });
  it('DAIMI → PESANTREN', () => {
    assert.equal(deriveDivisiFromScopeCodes(['DAIMI'], false), 'PESANTREN');
  });
  it('campuran FORMAL + DAIMI → ALL', () => {
    assert.equal(deriveDivisiFromScopeCodes(['OKUL', 'DAIMI'], false), 'ALL');
  });
  it('scope tak terpetakan → null (tidak memperluas akses divisi)', () => {
    assert.equal(deriveDivisiFromScopeCodes(['KIZ', 'TURKIYE_ERKEK'], false), null);
  });
  it('scope tak terpetakan + DAIMI → PESANTREN', () => {
    assert.equal(deriveDivisiFromScopeCodes(['KIZ', 'DAIMI'], false), 'PESANTREN');
  });
  it('case-insensitive', () => {
    assert.equal(deriveDivisiFromScopeCodes([' daimi '], false), 'PESANTREN');
  });
});

describe('resolveDivisiForScopeIds', () => {
  it('ids kosong → null tanpa query', async () => {
    let called = false;
    const db = {
      programScope: {
        findMany: async () => {
          called = true;
          return [];
        },
      },
    };
    assert.equal(await resolveDivisiForScopeIds(db, []), null);
    assert.equal(called, false);
  });

  it('menghitung dari scope yang ditemukan', async () => {
    let receivedIds: string[] = [];
    const db = {
      programScope: {
        findMany: async (args: { where: { id: { in: string[] } } }) => {
          receivedIds = args.where.id.in;
          return [{ code: 'DAIMI', isGlobal: false }];
        },
      },
    };
    assert.equal(await resolveDivisiForScopeIds(db, ['ps-daimi', 'ps-tidak-ada']), 'PESANTREN');
    assert.deepEqual(receivedIds, ['ps-daimi', 'ps-tidak-ada']);
  });

  it('scope global → ALL', async () => {
    const db = {
      programScope: { findMany: async () => [{ code: 'OKUL', isGlobal: true }] },
    };
    assert.equal(await resolveDivisiForScopeIds(db, ['ps-x']), 'ALL');
  });
});
