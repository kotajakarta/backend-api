export type ProgramGenderScopeValue = 'ALL' | 'L' | 'P';

export interface ScopeGenderDescriptor {
  code: string;
  isGlobal?: boolean;
  genderScope?: ProgramGenderScopeValue | string | null;
}

/**
 * Menghitung filter jenis kelamin efektif dari kumpulan ProgramScope pada assignment aktif.
 * - `null` berarti semua jenis kelamin (tidak dibatasi).
 * - `'L'` berarti khusus Laki-laki (Putra).
 * - `'P'` berarti khusus Perempuan (Putri).
 */
export function resolveEffectiveGenderScope(
  scopes: ReadonlyArray<ScopeGenderDescriptor>,
  isSuperAdmin = false,
): 'L' | 'P' | null {
  if (isSuperAdmin || scopes.length === 0) {
    return null;
  }

  let hasMale = false;
  let hasFemale = false;

  for (const scope of scopes) {
    if (scope.isGlobal || scope.code === 'ALL' || scope.genderScope === 'ALL' || !scope.genderScope) {
      return null;
    }
    if (scope.genderScope === 'L') {
      hasMale = true;
    } else if (scope.genderScope === 'P') {
      hasFemale = true;
    } else {
      return null;
    }
  }

  if (hasMale && hasFemale) return null;
  if (hasMale) return 'L';
  if (hasFemale) return 'P';
  return null;
}
