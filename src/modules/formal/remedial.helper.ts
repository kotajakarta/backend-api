export const REMEDIAL_KKM = 75;

export type LjkTipeUjian = 'TRY_OUT' | 'UJIAN_ASLI' | 'REMEDIAL';

export function isValidLjkTipeUjian(val?: string | null): val is LjkTipeUjian {
  return val === 'TRY_OUT' || val === 'UJIAN_ASLI' || val === 'REMEDIAL';
}

/**
 * Resolusi mode scan LJK yang diizinkan:
 * - Global Admin bebas memilih TRY_OUT, UJIAN_ASLI, atau REMEDIAL.
 * - Non-Global saat mode Pusat = TRY_OUT: selalu terkunci ke TRY_OUT.
 * - Non-Global saat mode Pusat = UJIAN_ASLI: boleh memilih REMEDIAL secara paralel
 *   tanpa mengubah mode global cabang lain; selain itu default ke UJIAN_ASLI.
 */
export function resolveEffectiveLjkTipeUjian(params: {
  isGlobalUser: boolean;
  activeLjkMode: 'TRY_OUT' | 'UJIAN_ASLI';
  requestedTipeUjian?: string | null;
}): LjkTipeUjian {
  const { isGlobalUser, activeLjkMode, requestedTipeUjian } = params;

  if (isGlobalUser) {
    return isValidLjkTipeUjian(requestedTipeUjian)
      ? requestedTipeUjian
      : activeLjkMode;
  }

  if (activeLjkMode === 'TRY_OUT') {
    return 'TRY_OUT';
  }

  if (requestedTipeUjian === 'REMEDIAL') {
    return 'REMEDIAL';
  }

  return 'UJIAN_ASLI';
}

export function calculatePredikatNilai(nilai: number | null | undefined): string {
  if (nilai === null || nilai === undefined || Number.isNaN(nilai)) return '';
  if (nilai >= 90) return 'A';
  if (nilai >= 81) return 'B+';
  if (nilai >= 76) return 'B';
  return 'C+';
}

export interface EvaluateRemedialInput {
  currentNilaiAkhir: number | null | undefined;
  currentNilaiAwal?: number | null;
  currentNilaiRemedial?: number | null;
  currentJumlahRemedial?: number | null;
  skorRemedial: number;
}

export type EvaluateRemedialResult =
  | {
      ok: false;
      reason: 'BELUM_ADA_NILAI_AWAL' | 'SUDAH_TUNTAS';
      message: string;
    }
  | {
      ok: true;
      nilaiAkhirBaru: number;
      nilaiAwal: number;
      nilaiRemedialTerbaik: number;
      jumlahRemedial: number;
      predikat: string;
      statusRemedial: 'TUNTAS' | 'WAJIB_REMEDIAL_LAGI';
      isTuntas: boolean;
    };

export function evaluateRemedialNilaiUpdate(
  input: EvaluateRemedialInput,
): EvaluateRemedialResult {
  const {
    currentNilaiAkhir,
    currentNilaiAwal,
    currentNilaiRemedial,
    currentJumlahRemedial,
    skorRemedial,
  } = input;

  if (currentNilaiAkhir === null || currentNilaiAkhir === undefined) {
    return {
      ok: false,
      reason: 'BELUM_ADA_NILAI_AWAL',
      message:
        'Siswa belum memiliki nilai Ujian Asli, silakan input atau scan mode Ujian Asli terlebih dahulu.',
    };
  }

  if (currentNilaiAkhir >= REMEDIAL_KKM) {
    return {
      ok: false,
      reason: 'SUDAH_TUNTAS',
      message: `Nilai siswa sudah tuntas (>= ${REMEDIAL_KKM}), tidak perlu remedial.`,
    };
  }

  const clampedSkor = Math.max(0, Math.min(100, Number(skorRemedial)));
  const cappedRemedial = Math.min(clampedSkor, REMEDIAL_KKM);
  const nilaiAkhirBaru = Math.max(currentNilaiAkhir, cappedRemedial);
  const nilaiAwal = currentNilaiAwal ?? currentNilaiAkhir;
  const nilaiRemedialTerbaik =
    currentNilaiRemedial !== null && currentNilaiRemedial !== undefined
      ? Math.max(currentNilaiRemedial, clampedSkor)
      : clampedSkor;
  const jumlahRemedial = (currentJumlahRemedial ?? 0) + 1;
  const isTuntas = nilaiAkhirBaru >= REMEDIAL_KKM;

  return {
    ok: true,
    nilaiAkhirBaru,
    nilaiAwal,
    nilaiRemedialTerbaik,
    jumlahRemedial,
    predikat: calculatePredikatNilai(nilaiAkhirBaru),
    statusRemedial: isTuntas ? 'TUNTAS' : 'WAJIB_REMEDIAL_LAGI',
    isTuntas,
  };
}
