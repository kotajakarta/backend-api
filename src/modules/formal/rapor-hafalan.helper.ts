export type SistemHafizlik = 'SISTEM_LAMA' | 'SISTEM_BARU';

export function normalizeSistemHafizlik(value?: string | null): SistemHafizlik {
  return value === 'SISTEM_BARU' ? 'SISTEM_BARU' : 'SISTEM_LAMA';
}

/**
 * Menghitung total capaian hafalan Al-Qur'an dari akhirPutaran & akhirJuz.
 * - Sistem Lama: total = ((akhirPutaran * 30) + akhirJuz - 30) / 20
 * - Sistem Baru: hasil juz ditambah 5 juz (halaman tetap)
 */
export function calculateHafalanTotal(
  akhirPutaran: number | null | undefined,
  akhirJuz: number | null | undefined,
  sistemHafizlik: SistemHafizlik = 'SISTEM_LAMA',
): { jumlahJuz: number | null; jumlahHalaman: number | null } {
  if (
    akhirPutaran === null ||
    akhirPutaran === undefined ||
    akhirJuz === null ||
    akhirJuz === undefined ||
    Number.isNaN(akhirPutaran) ||
    Number.isNaN(akhirJuz)
  ) {
    return { jumlahJuz: null, jumlahHalaman: null };
  }

  const total = (akhirPutaran * 30 + akhirJuz - 30) / 20;
  const baseJuz = Math.floor(total);
  const jumlahHalaman = Math.round((total - baseJuz) * 20);
  const jumlahJuz = sistemHafizlik === 'SISTEM_BARU' ? baseJuz + 5 : baseJuz;

  return { jumlahJuz, jumlahHalaman };
}

/**
 * Memastikan nama pondok pesantren diawali "PP" atau "Pondok Pesantren".
 * Jika belum memiliki prefix tersebut, tambahkan "Pondok Pesantren " di depannya.
 */
export function formatNamaPondokPesantren(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^(?:pondok\s+pesantren\b|p\.?\s*p\.?(?:\s+|$))/i.test(trimmed)) {
    return trimmed;
  }
  return `Pondok Pesantren ${trimmed}`;
}

interface AlamatLembagaLike {
  alamatDetail?: string | null;
  kelurahan?: string | null;
  kecamatan?: string | null;
  kabupaten?: string | null;
  provinsi?: string | null;
}

interface AlamatCabangLike {
  alamatJalan?: string | null;
  alamatKelName?: string | null;
  alamatKecName?: string | null;
  alamatKabName?: string | null;
  alamatProvName?: string | null;
}

const ALAMAT_UPPERCASE_WORDS = new Set(['RT', 'RW', 'DKI', 'DI', 'DIY', 'NAD']);

export function toTitleCaseAlamat(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed
    .toLowerCase()
    .replace(/\b([a-z]+)/g, (word) => {
      const upper = word.toUpperCase();
      if (ALAMAT_UPPERCASE_WORDS.has(upper)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1);
    });
}

export function formatAlamatLembaga(
  lembaga?: AlamatLembagaLike | null,
  cabang?: AlamatCabangLike | null,
): string {
  const fromLembaga = [
    lembaga?.alamatDetail,
    lembaga?.kelurahan,
    lembaga?.kecamatan,
    lembaga?.kabupaten,
    lembaga?.provinsi,
  ]
    .map((s) => (s || '').trim())
    .filter(Boolean);

  if (fromLembaga.length > 0) {
    return toTitleCaseAlamat(fromLembaga.join(', '));
  }

  const fromCabang = [
    cabang?.alamatJalan,
    cabang?.alamatKelName,
    cabang?.alamatKecName,
    cabang?.alamatKabName,
    cabang?.alamatProvName,
  ]
    .map((s) => (s || '').trim())
    .filter(Boolean);

  return toTitleCaseAlamat(fromCabang.join(', '));
}
