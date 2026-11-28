/** Run: npx tsx --test src/modules/auth/gender-scope.util.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveEffectiveGenderScope } from './gender-scope.util.js';

describe('resolveEffectiveGenderScope', () => {
  it('mengembalikan null untuk SUPERADMIN meskipun scope terbatas ke L atau P', () => {
    assert.equal(
      resolveEffectiveGenderScope([{ code: 'TURKIYE_PUTRA', isGlobal: false, genderScope: 'L' }], true),
      null,
    );
  });

  it('mengembalikan null jika ada scope isGlobal atau code ALL atau genderScope ALL', () => {
    assert.equal(
      resolveEffectiveGenderScope([{ code: 'ALL', isGlobal: true, genderScope: 'ALL' }], false),
      null,
    );
    assert.equal(
      resolveEffectiveGenderScope(
        [
          { code: 'TURKIYE_PUTRA', isGlobal: false, genderScope: 'L' },
          { code: 'TURKIYE', isGlobal: false, genderScope: 'ALL' },
        ],
        false,
      ),
      null,
    );
    assert.equal(
      resolveEffectiveGenderScope([{ code: 'CUSTOM_GLOBAL', isGlobal: true, genderScope: 'L' }], false),
      null,
    );
  });

  it('mengembalikan L jika semua scope terbatas ke L, dan P jika semua terbatas ke P', () => {
    assert.equal(
      resolveEffectiveGenderScope([{ code: 'TURKIYE_PUTRA', isGlobal: false, genderScope: 'L' }], false),
      'L',
    );
    assert.equal(
      resolveEffectiveGenderScope([{ code: 'TURKIYE_PUTRI', isGlobal: false, genderScope: 'P' }], false),
      'P',
    );
  });

  it('mengembalikan null jika gabungan scope mencakup L dan P', () => {
    assert.equal(
      resolveEffectiveGenderScope(
        [
          { code: 'DAIMI', isGlobal: false, genderScope: 'L' },
          { code: 'KIZ', isGlobal: false, genderScope: 'P' },
        ],
        false,
      ),
      null,
    );
  });

  it('mengembalikan null jika daftar scope kosong', () => {
    assert.equal(resolveEffectiveGenderScope([], false), null);
  });
});
