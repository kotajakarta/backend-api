export interface MapelKeaktifanForCetak {
  grupDaimiId: string;
  isActive: boolean;
  grupDaimi?: {
    jenis?: string | null;
    name?: string | null;
  } | null;
}

export interface MapelActiveForCetak {
  id: string;
  name: string;
  keaktifanGrup: MapelKeaktifanForCetak[];
}

export interface EvaluateCetakRaporInput {
  grupDaimiId: string | null;
  rawJenisGrupDaimi: string | null | undefined;
  allMapelActive: MapelActiveForCetak[];
  filledMapelIds: Set<string>;
}

export interface CetakRaporEligibility {
  hasGrupDaimi: boolean;
  jenisGrupDaimi: string;
  totalMapelAktif: number;
  mapelBelumDiisi: string[];
  isLengkap: boolean;
}

export const NO_GRUP_DAIMI_CETAK_WARNING =
  'Tidak bisa cetak raport jika siswa tidak memiliki Grup Daimi, perbaiki data di Rombongan Belajar - Tombol Rombongan Belajar -> /dashboard/formal/kelas';

function normalizeTurkishKeyLocal(str?: string | null): string {
  if (!str) return '';
  return str
    .trim()
    .toUpperCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/İ/g, 'I')
    .replace(/I/g, 'I')
    .replace(/ı/g, 'I')
    .replace(/i/g, 'I')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'U')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'O')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 'S')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'C')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'G');
}

export function resolveHasGrupDaimi(
  grupDaimiId: string | null | undefined,
  rawJenisGrupDaimi: string | null | undefined,
): { hasGrupDaimi: boolean; jenisGrupDaimi: string; studentJenisKey: string } {
  const trimmedJenis = (rawJenisGrupDaimi || '').trim();
  const hasValidJenis = trimmedJenis.length > 0 && trimmedJenis !== '-';
  const hasGrupDaimi = Boolean(grupDaimiId || hasValidJenis);
  const jenisGrupDaimi = hasValidJenis ? trimmedJenis : '-';
  const studentJenisKey = hasValidJenis ? normalizeTurkishKeyLocal(trimmedJenis) : '';
  return { hasGrupDaimi, jenisGrupDaimi, studentJenisKey };
}

export function evaluateCetakRaporEligibility(
  input: EvaluateCetakRaporInput,
): CetakRaporEligibility {
  const { grupDaimiId, rawJenisGrupDaimi, allMapelActive, filledMapelIds } = input;
  const { hasGrupDaimi, jenisGrupDaimi, studentJenisKey } = resolveHasGrupDaimi(
    grupDaimiId,
    rawJenisGrupDaimi,
  );

  if (!hasGrupDaimi) {
    return {
      hasGrupDaimi: false,
      jenisGrupDaimi,
      totalMapelAktif: 0,
      mapelBelumDiisi: [],
      isLengkap: false,
    };
  }

  const mapelAktifUntukSiswa = allMapelActive.filter((m) => {
    const hasActiveId =
      !!grupDaimiId &&
      m.keaktifanGrup.some((k) => k.grupDaimiId === grupDaimiId && k.isActive);
    const hasActiveJenis =
      !!studentJenisKey &&
      m.keaktifanGrup.some(
        (k) =>
          k.isActive &&
          normalizeTurkishKeyLocal(k.grupDaimi?.jenis || k.grupDaimi?.name) ===
            studentJenisKey,
      );
    return hasActiveId || hasActiveJenis;
  });

  const mapelBelumDiisi = mapelAktifUntukSiswa
    .filter((m) => !filledMapelIds.has(m.id))
    .map((m) => m.name);

  return {
    hasGrupDaimi: true,
    jenisGrupDaimi,
    totalMapelAktif: mapelAktifUntukSiswa.length,
    mapelBelumDiisi,
    isLengkap: mapelAktifUntukSiswa.length > 0 && mapelBelumDiisi.length === 0,
  };
}
