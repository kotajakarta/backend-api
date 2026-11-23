export interface NormaKonversiItem {
  usiaMin: number;
  usiaMax: number;
  skorMentahMin: number;
  skorMentahMax: number;
  nilaiIq: number;
  kategori: string;
  keterangan?: string | null;
  urutan?: number;
}

export interface SkorMentahResult {
  jumlahBenar: number;
  jumlahSalah: number;
  jumlahKosong: number;
}

export interface KonversiIqResult {
  nilaiIq: number | null;
  kategoriIq: string | null;
}

/**
 * Template norma default untuk 60 soal Tes IQ berdasarkan kelompok usia (tahun) & skor mentah.
 * Admin Pusat dapat mengubah, menambah, atau menghapus baris norma kapan saja.
 */
export const DEFAULT_NORMA_IQ_60: readonly NormaKonversiItem[] = [
  // Kelompok Usia 7 - 12 tahun
  { usiaMin: 7, usiaMax: 12, skorMentahMin: 0, skorMentahMax: 14, nilaiIq: 72, kategori: 'Rendah', urutan: 1 },
  { usiaMin: 7, usiaMax: 12, skorMentahMin: 15, skorMentahMax: 21, nilaiIq: 84, kategori: 'Di Bawah Rata-rata', urutan: 2 },
  { usiaMin: 7, usiaMax: 12, skorMentahMin: 22, skorMentahMax: 34, nilaiIq: 100, kategori: 'Rata-rata', urutan: 3 },
  { usiaMin: 7, usiaMax: 12, skorMentahMin: 35, skorMentahMax: 42, nilaiIq: 114, kategori: 'Di Atas Rata-rata', urutan: 4 },
  { usiaMin: 7, usiaMax: 12, skorMentahMin: 43, skorMentahMax: 49, nilaiIq: 124, kategori: 'Superior', urutan: 5 },
  { usiaMin: 7, usiaMax: 12, skorMentahMin: 50, skorMentahMax: 60, nilaiIq: 134, kategori: 'Sangat Superior', urutan: 6 },

  // Kelompok Usia 13 - 15 tahun
  { usiaMin: 13, usiaMax: 15, skorMentahMin: 0, skorMentahMax: 19, nilaiIq: 72, kategori: 'Rendah', urutan: 7 },
  { usiaMin: 13, usiaMax: 15, skorMentahMin: 20, skorMentahMax: 27, nilaiIq: 85, kategori: 'Di Bawah Rata-rata', urutan: 8 },
  { usiaMin: 13, usiaMax: 15, skorMentahMin: 28, skorMentahMax: 40, nilaiIq: 100, kategori: 'Rata-rata', urutan: 9 },
  { usiaMin: 13, usiaMax: 15, skorMentahMin: 41, skorMentahMax: 47, nilaiIq: 114, kategori: 'Di Atas Rata-rata', urutan: 10 },
  { usiaMin: 13, usiaMax: 15, skorMentahMin: 48, skorMentahMax: 53, nilaiIq: 124, kategori: 'Superior', urutan: 11 },
  { usiaMin: 13, usiaMax: 15, skorMentahMin: 54, skorMentahMax: 60, nilaiIq: 135, kategori: 'Sangat Superior', urutan: 12 },

  // Kelompok Usia 16 - 25 tahun
  { usiaMin: 16, usiaMax: 25, skorMentahMin: 0, skorMentahMax: 23, nilaiIq: 72, kategori: 'Rendah', urutan: 13 },
  { usiaMin: 16, usiaMax: 25, skorMentahMin: 24, skorMentahMax: 31, nilaiIq: 85, kategori: 'Di Bawah Rata-rata', urutan: 14 },
  { usiaMin: 16, usiaMax: 25, skorMentahMin: 32, skorMentahMax: 44, nilaiIq: 100, kategori: 'Rata-rata', urutan: 15 },
  { usiaMin: 16, usiaMax: 25, skorMentahMin: 45, skorMentahMax: 50, nilaiIq: 114, kategori: 'Di Atas Rata-rata', urutan: 16 },
  { usiaMin: 16, usiaMax: 25, skorMentahMin: 51, skorMentahMax: 55, nilaiIq: 124, kategori: 'Superior', urutan: 17 },
  { usiaMin: 16, usiaMax: 25, skorMentahMin: 56, skorMentahMax: 60, nilaiIq: 135, kategori: 'Sangat Superior', urutan: 18 },
];

export function hitungUsiaSaatTes(
  birthDate: Date | string | null | undefined,
  refDate: Date = new Date(),
): number | null {
  if (!birthDate) return null;
  const dob = birthDate instanceof Date ? birthDate : new Date(birthDate);
  if (Number.isNaN(dob.getTime())) return null;
  let age = refDate.getUTCFullYear() - dob.getUTCFullYear();
  const mDiff = refDate.getUTCMonth() - dob.getUTCMonth();
  if (mDiff < 0 || (mDiff === 0 && refDate.getUTCDate() < dob.getUTCDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

export function hitungSkorMentahIq(
  jawaban: Record<string, string>,
  answerKey: Record<string, string>,
  totalSoal: number,
): SkorMentahResult {
  let jumlahBenar = 0;
  let jumlahSalah = 0;
  let jumlahKosong = 0;

  for (let q = 1; q <= totalSoal; q++) {
    const key = String(q);
    const ans = (jawaban[key] ?? '').toUpperCase().trim();
    const expected = (answerKey[key] ?? '').toUpperCase().trim();
    if (!ans) {
      jumlahKosong++;
    } else if (ans.includes(',')) {
      // Jawaban ganda selalu dihitung salah
      jumlahSalah++;
    } else if (expected && ans === expected) {
      jumlahBenar++;
    } else {
      jumlahSalah++;
    }
  }

  return { jumlahBenar, jumlahSalah, jumlahKosong };
}

export function konversiSkorKeIq(
  skorMentah: number,
  usia: number | null,
  normaList: readonly NormaKonversiItem[],
): KonversiIqResult {
  if (!normaList || normaList.length === 0) {
    return { nilaiIq: null, kategoriIq: null };
  }

  // 1. Cari cocok eksak usia & skor mentah
  if (usia !== null) {
    const exact = normaList.find(
      (n) =>
        usia >= n.usiaMin &&
        usia <= n.usiaMax &&
        skorMentah >= n.skorMentahMin &&
        skorMentah <= n.skorMentahMax,
    );
    if (exact) {
      return { nilaiIq: exact.nilaiIq, kategoriIq: exact.kategori };
    }
  }

  // 2. Jika usia tidak ada atau di luar rentang tabel, pilih kelompok usia terdekat (atau kelompok tengah bila usia null)
  const targetAge = usia ?? 14;
  let bestGroupNormas: NormaKonversiItem[] = [];
  let minAgeDist = Infinity;

  const groupMap = new Map<string, NormaKonversiItem[]>();
  for (const n of normaList) {
    const k = `${n.usiaMin}-${n.usiaMax}`;
    const arr = groupMap.get(k) ?? [];
    arr.push(n);
    groupMap.set(k, arr);
  }

  for (const arr of groupMap.values()) {
    const sample = arr[0];
    const dist =
      targetAge < sample.usiaMin
        ? sample.usiaMin - targetAge
        : targetAge > sample.usiaMax
          ? targetAge - sample.usiaMax
          : 0;
    if (dist < minAgeDist) {
      minAgeDist = dist;
      bestGroupNormas = arr;
    }
  }

  const matchedInGroup = bestGroupNormas.find(
    (n) => skorMentah >= n.skorMentahMin && skorMentah <= n.skorMentahMax,
  );
  if (matchedInGroup) {
    return { nilaiIq: matchedInGroup.nilaiIq, kategoriIq: matchedInGroup.kategori };
  }

  // 3. Fallback batas atas/bawah skor dalam kelompok usia terpilih
  const sorted = [...bestGroupNormas].sort((a, b) => a.skorMentahMin - b.skorMentahMin);
  if (sorted.length === 0) return { nilaiIq: null, kategoriIq: null };
  const chosen = skorMentah < sorted[0].skorMentahMin ? sorted[0] : sorted[sorted.length - 1];
  return { nilaiIq: chosen.nilaiIq, kategoriIq: chosen.kategori };
}

/**
 * Menjamin akun non-GLOBAL (Cabang / Wilayah / Guru) TIDAK PERNAH menerima
 * kunci jawaban, skor mentah, nilai IQ, maupun kategori IQ dalam payload API.
 */
export function stripSensitiveScoreForNonAdmin<T extends Record<string, unknown>>(
  payload: T,
  scope: string | undefined,
): Partial<T> {
  if (scope === 'GLOBAL' || scope === 'AUDITOR') {
    return payload;
  }
  const clone: Record<string, unknown> = { ...payload };
  delete clone.answerKey;
  delete clone.jumlahBenar;
  delete clone.jumlahSalah;
  delete clone.jumlahKosong;
  delete clone.skor;
  delete clone.nilaiIq;
  delete clone.kategoriIq;
  return clone as Partial<T>;
}
