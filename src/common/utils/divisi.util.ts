/**
 * Divisi (FORMAL / PESANTREN / ALL) adalah kolom legacy yang kini diturunkan dari
 * program scope assignment — bukan diisi manual. Satu-satunya sumber aturan
 * pemetaan agar login, admin user CRUD, dan assignment CRUD selalu konsisten.
 */
export type DerivedDivisi = 'ALL' | 'FORMAL' | 'PESANTREN';

const FORMAL_SCOPE_CODES = new Set(['OKUL', 'MUADALAH']);
const PESANTREN_SCOPE_CODES = new Set(['DAIMI']);

/**
 * Mengembalikan null bila scope tidak membawa informasi divisi (kosong atau hanya
 * scope di luar FORMAL/PESANTREN, mis. KIZ/TURKIYE). Pemanggil lalu memakai nilai
 * lama — scope tak terpetakan tidak boleh memperluas akses @RequireDivisi.
 */
export function deriveDivisiFromScopeCodes(codes: readonly string[], isGlobal: boolean): DerivedDivisi | null {
  if (isGlobal) return 'ALL';

  const normalized = codes.map((code) => code.trim().toUpperCase());
  if (normalized.includes('ALL')) return 'ALL';

  const hasFormal = normalized.some((code) => FORMAL_SCOPE_CODES.has(code));
  const hasPesantren = normalized.some((code) => PESANTREN_SCOPE_CODES.has(code));

  if (hasFormal && hasPesantren) return 'ALL';
  if (hasFormal) return 'FORMAL';
  if (hasPesantren) return 'PESANTREN';
  return null;
}

export interface ProgramScopeReader {
  programScope: {
    findMany(args: {
      where: { id: { in: string[] } };
      select: { code: true; isGlobal: true };
    }): Promise<Array<{ code: string; isGlobal: boolean }>>;
  };
}

export async function resolveDivisiForScopeIds(
  db: ProgramScopeReader,
  ids: readonly string[],
): Promise<DerivedDivisi | null> {
  if (ids.length === 0) return null;

  const scopes = await db.programScope.findMany({
    where: { id: { in: [...ids] } },
    select: { code: true, isGlobal: true },
  });

  return deriveDivisiFromScopeCodes(
    scopes.map((scope) => scope.code),
    scopes.some((scope) => scope.isGlobal),
  );
}
