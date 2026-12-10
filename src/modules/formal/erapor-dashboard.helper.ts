export interface DashboardScopeUser {
  scope?: string | null;
  wilayahId?: string | null;
  cabangId?: string | null;
  staffId?: string | null;
}

export interface DashboardSiswaRecord {
  studentId: string;
  kelasId: string;
  cabangId: string | null;
  cabangKode: string | null;
  cabangName: string | null;
  wilayahId: string | null;
  wilayahName: string | null;
  grupDaimiId: string | null;
  jenisGrupDaimi: string | null;
}

export interface DashboardRiwayatRecord {
  studentId: string;
  sudahCetak: boolean;
  grupDaimiId: string | null;
  jenisGrupDaimi: string | null;
}

export interface DashboardMapelKeaktifan {
  grupDaimiId: string;
  jenisGrup: string | null;
  isActive: boolean;
}

export interface DashboardActiveMapel {
  id: string;
  keaktifanGrup: DashboardMapelKeaktifan[];
}

export interface DashboardNilaiRecord {
  studentId: string;
  mataPelajaranId: string;
  nilaiAkhir: number | null;
}

export interface DashboardLjkRecord {
  studentId: string | null;
  mataPelajaranId: string | null;
  id?: string;
}

export interface ERaporDashboardBuildInput {
  tahunAjaran: string;
  semester: string;
  siswaList: DashboardSiswaRecord[];
  riwayatList: DashboardRiwayatRecord[];
  activeMapelList: DashboardActiveMapel[];
  nilaiList: DashboardNilaiRecord[];
  ljkList: DashboardLjkRecord[];
}

export interface ERaporDashboardCabangItem {
  cabangId: string;
  cabangKode: string;
  cabangName: string;
  wilayahId: string;
  wilayahName: string;
  totalKelas: number;
  totalSantri: number;
  sudahCetakCount: number;
  cetakPct: number;
  targetNilaiSlots: number;
  filledNilaiSlots: number;
  nilaiMasukPct: number;
  santriNilaiLengkapCount: number;
  ljkScannedLembarCount: number;
  ljkScannedSantriCount: number;
  ljkScanPct: number;
}

export interface ERaporDashboardWilayahItem {
  wilayahId: string;
  wilayahName: string;
  totalCabang: number;
  totalKelas: number;
  totalSantri: number;
  sudahCetakCount: number;
  cetakPct: number;
  targetNilaiSlots: number;
  filledNilaiSlots: number;
  nilaiMasukPct: number;
  santriNilaiLengkapCount: number;
  ljkScannedLembarCount: number;
  ljkScannedSantriCount: number;
  ljkScanPct: number;
  cabangs: ERaporDashboardCabangItem[];
}

export interface ERaporDashboardSummaryMetrics {
  totalWilayah: number;
  totalCabang: number;
  totalKelas: number;
  totalSantri: number;
  sudahCetakCount: number;
  belumCetakCount: number;
  cetakPct: number;
  targetNilaiSlots: number;
  filledNilaiSlots: number;
  nilaiMasukPct: number;
  santriNilaiLengkapCount: number;
  santriNilaiLengkapPct: number;
  ljkScannedLembarCount: number;
  ljkScannedSantriCount: number;
  ljkScanPct: number;
  cabangCetakTuntasCount: number;
  cabangNilaiTuntasCount: number;
}

export interface ERaporDashboardSummaryResponse {
  periode: {
    tahunAjaran: string;
    semester: string;
  };
  summary: ERaporDashboardSummaryMetrics;
  byWilayah: ERaporDashboardWilayahItem[];
}

function normalizeGrupKey(str?: string | null): string {
  if (!str) return '';
  return str
    .trim()
    .toUpperCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/İ/g, 'I')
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

/**
 * Hitung jumlah mapel aktif standar (modus) dari konfigurasi keaktifanGrup.
 * Dipakai sebagai estimasi target slot bagi santri yang belum memiliki Grup Daimi
 * agar penyebut Nilai Masuk & Scan LJK tidak menyusut / meleset menjadi 0% atau 100%.
 */
function computeFallbackTargetMapelCount(activeMapelList: DashboardActiveMapel[]): number {
  if (activeMapelList.length === 0) return 0;

  const mapelCountByGrupKey = new Map<string, number>();
  for (const m of activeMapelList) {
    const seenKeys = new Set<string>();
    for (const k of m.keaktifanGrup) {
      if (!k.isActive) continue;
      const key = normalizeGrupKey(k.jenisGrup) || k.grupDaimiId;
      if (key && !seenKeys.has(key)) {
        seenKeys.add(key);
        mapelCountByGrupKey.set(key, (mapelCountByGrupKey.get(key) || 0) + 1);
      }
    }
  }

  if (mapelCountByGrupKey.size === 0) {
    return activeMapelList.length;
  }

  const freqByCount = new Map<number, number>();
  for (const count of mapelCountByGrupKey.values()) {
    freqByCount.set(count, (freqByCount.get(count) || 0) + 1);
  }

  let bestCount = activeMapelList.length;
  let bestFreq = -1;
  for (const [count, freq] of freqByCount.entries()) {
    if (freq > bestFreq || (freq === bestFreq && count > bestCount)) {
      bestFreq = freq;
      bestCount = count;
    }
  }
  return bestCount;
}

function roundPct(numerator: number, denominator: number, cap100 = false): number {
  if (denominator <= 0 || numerator <= 0) return 0;
  const raw = Math.round((numerator / denominator) * 1000) / 10;
  return cap100 ? Math.min(100, raw) : raw;
}

export function resolveDashboardKelasWhere(
  params: { wilayahId?: string; cabangId?: string; tingkat?: string },
  user: DashboardScopeUser,
): Record<string, unknown> {
  const where: Record<string, unknown> = { isActive: true };
  const tingkat = params.tingkat?.trim();
  if (tingkat) {
    where.tingkat = tingkat;
  }

  const scope = user.scope || '';
  if (scope === 'WALI_KELAS') {
    if (user.cabangId) where.cabangId = user.cabangId;
    if (user.staffId) where.waliKelasId = user.staffId;
    return where;
  }

  if (scope === 'GURU') {
    if (user.cabangId) where.cabangId = user.cabangId;
    if (user.staffId) {
      where.guruMapelKelas = { some: { staffId: user.staffId } };
    }
    return where;
  }

  if (scope === 'CABANG') {
    if (user.cabangId) where.cabangId = user.cabangId;
    return where;
  }

  if (scope === 'WILAYAH') {
    if (params.cabangId?.trim()) {
      where.cabangId = params.cabangId.trim();
    }
    if (user.wilayahId) {
      where.cabang = { wilayahId: user.wilayahId };
    }
    return where;
  }

  // GLOBAL
  if (params.cabangId?.trim()) {
    where.cabangId = params.cabangId.trim();
  }
  if (params.wilayahId?.trim()) {
    where.cabang = { wilayahId: params.wilayahId.trim() };
  }
  return where;
}

interface MutableCabangBucket {
  cabangId: string;
  cabangKode: string;
  cabangName: string;
  wilayahId: string;
  wilayahName: string;
  kelasIds: Set<string>;
  totalSantri: number;
  sudahCetakCount: number;
  targetNilaiSlots: number;
  filledNilaiSlots: number;
  santriNilaiLengkapCount: number;
  ljkScannedLembarCount: number;
  ljkScannedSantriCount: number;
}

export function buildERaporDashboardSummary(
  input: ERaporDashboardBuildInput,
): ERaporDashboardSummaryResponse {
  const { tahunAjaran, semester, siswaList, riwayatList, activeMapelList, nilaiList, ljkList } = input;

  const riwayatByStudent = new Map<string, DashboardRiwayatRecord>();
  for (const r of riwayatList) {
    riwayatByStudent.set(r.studentId, r);
  }

  const activeMapelIdSet = new Set(activeMapelList.map((m) => m.id));
  const fallbackTargetMapelCount = computeFallbackTargetMapelCount(activeMapelList);

  // studentId -> Set<mataPelajaranId> yang sudah punya nilaiAkhir pada mapel aktif
  const filledMapelByStudent = new Map<string, Set<string>>();
  for (const n of nilaiList) {
    if (n.nilaiAkhir === null || n.nilaiAkhir === undefined) continue;
    if (activeMapelIdSet.size > 0 && !activeMapelIdSet.has(n.mataPelajaranId)) continue;
    let set = filledMapelByStudent.get(n.studentId);
    if (!set) {
      set = new Set<string>();
      filledMapelByStudent.set(n.studentId, set);
    }
    set.add(n.mataPelajaranId);
  }

  // studentId -> Set<key> lembar LJK unik
  const ljkKeysByStudent = new Map<string, Set<string>>();
  for (let i = 0; i < ljkList.length; i++) {
    const ljk = ljkList[i];
    if (!ljk.studentId) continue;
    let set = ljkKeysByStudent.get(ljk.studentId);
    if (!set) {
      set = new Set<string>();
      ljkKeysByStudent.set(ljk.studentId, set);
    }
    const key = ljk.mataPelajaranId ? `mapel:${ljk.mataPelajaranId}` : `row:${ljk.id ?? i}`;
    set.add(key);
  }

  // Cache daftar mapel aktif per (grupDaimiId | jenisKey) agar tidak berulang untuk ribuan santri
  const activeMapelIdsByGrupCache = new Map<string, string[]>();
  const getTargetMapelIds = (grupDaimiId: string | null, jenisGrup: string | null): string[] => {
    const jenisKey = normalizeGrupKey(jenisGrup);
    const cacheKey = `${grupDaimiId || ''}::${jenisKey}`;
    const cached = activeMapelIdsByGrupCache.get(cacheKey);
    if (cached) return cached;

    const matched: string[] = [];
    for (const m of activeMapelList) {
      const hasActiveId =
        !!grupDaimiId && m.keaktifanGrup.some((k) => k.isActive && k.grupDaimiId === grupDaimiId);
      const hasActiveJenis =
        !!jenisKey &&
        m.keaktifanGrup.some((k) => k.isActive && normalizeGrupKey(k.jenisGrup) === jenisKey);
      if (hasActiveId || hasActiveJenis) {
        matched.push(m.id);
      }
    }
    activeMapelIdsByGrupCache.set(cacheKey, matched);
    return matched;
  };

  const cabangBuckets = new Map<string, MutableCabangBucket>();
  const globalKelasIds = new Set<string>();

  for (const s of siswaList) {
    const cabangId = s.cabangId || '__NO_CABANG__';
    const cabangName = s.cabangName || 'Tanpa Cabang';
    const cabangKode = s.cabangKode || '-';
    const wilayahId = s.wilayahId || '__NO_WILAYAH__';
    const wilayahName = s.wilayahName || 'Tanpa Wilayah';

    let bucket = cabangBuckets.get(cabangId);
    if (!bucket) {
      bucket = {
        cabangId,
        cabangKode,
        cabangName,
        wilayahId,
        wilayahName,
        kelasIds: new Set<string>(),
        totalSantri: 0,
        sudahCetakCount: 0,
        targetNilaiSlots: 0,
        filledNilaiSlots: 0,
        santriNilaiLengkapCount: 0,
        ljkScannedLembarCount: 0,
        ljkScannedSantriCount: 0,
      };
      cabangBuckets.set(cabangId, bucket);
    }

    bucket.totalSantri += 1;
    if (s.kelasId) {
      bucket.kelasIds.add(s.kelasId);
      globalKelasIds.add(s.kelasId);
    }

    const riwayat = riwayatByStudent.get(s.studentId);
    if (riwayat?.sudahCetak) {
      bucket.sudahCetakCount += 1;
    }

    const effectiveGrupId = riwayat?.grupDaimiId || s.grupDaimiId;
    const effectiveJenisGrup = riwayat?.jenisGrupDaimi || s.jenisGrupDaimi;
    const trimmedJenis = (effectiveJenisGrup || '').trim();
    const hasGrupDaimi = Boolean(effectiveGrupId || (trimmedJenis.length > 0 && trimmedJenis !== '-'));
    const targetMapelIds = hasGrupDaimi
      ? getTargetMapelIds(effectiveGrupId, effectiveJenisGrup)
      : [];
    const filledSet = filledMapelByStudent.get(s.studentId);

    let studentTargetSlots = 0;
    let filledForStudent = 0;

    if (targetMapelIds.length > 0) {
      studentTargetSlots = targetMapelIds.length;
      if (filledSet) {
        for (const mapelId of targetMapelIds) {
          if (filledSet.has(mapelId)) filledForStudent += 1;
        }
      }
      if (filledForStudent >= targetMapelIds.length) {
        bucket.santriNilaiLengkapCount += 1;
      }
    } else {
      // Santri tanpa Grup Daimi (atau grup belum punya mapel aktif):
      // tetap hitung nilai aktif yang sudah masuk & gunakan estimasi target slot standar
      // agar penyebut Nilai Masuk & Scan LJK konsisten untuk seluruh santri.
      filledForStudent = filledSet ? filledSet.size : 0;
      studentTargetSlots = Math.max(fallbackTargetMapelCount, filledForStudent);
    }

    bucket.targetNilaiSlots += studentTargetSlots;
    bucket.filledNilaiSlots += filledForStudent;

    const ljkSet = ljkKeysByStudent.get(s.studentId);
    if (ljkSet && ljkSet.size > 0) {
      bucket.ljkScannedLembarCount += ljkSet.size;
      bucket.ljkScannedSantriCount += 1;
    }
  }

  // Group cabang buckets into wilayah
  const wilayahMap = new Map<
    string,
    {
      wilayahId: string;
      wilayahName: string;
      cabangs: ERaporDashboardCabangItem[];
      totalKelas: number;
      totalSantri: number;
      sudahCetakCount: number;
      targetNilaiSlots: number;
      filledNilaiSlots: number;
      santriNilaiLengkapCount: number;
      ljkScannedLembarCount: number;
      ljkScannedSantriCount: number;
    }
  >();

  let totalSantri = 0;
  let sudahCetakCount = 0;
  let targetNilaiSlots = 0;
  let filledNilaiSlots = 0;
  let santriNilaiLengkapCount = 0;
  let ljkScannedLembarCount = 0;
  let ljkScannedSantriCount = 0;
  let cabangCetakTuntasCount = 0;
  let cabangNilaiTuntasCount = 0;

  for (const b of cabangBuckets.values()) {
    const cetakPct = roundPct(b.sudahCetakCount, b.totalSantri, true);
    const nilaiMasukPct = roundPct(b.filledNilaiSlots, b.targetNilaiSlots, true);
    const ljkScanPct = roundPct(b.ljkScannedLembarCount, b.targetNilaiSlots, true);

    if (b.totalSantri > 0 && b.sudahCetakCount >= b.totalSantri) {
      cabangCetakTuntasCount += 1;
    }
    if (b.targetNilaiSlots > 0 && b.filledNilaiSlots >= b.targetNilaiSlots) {
      cabangNilaiTuntasCount += 1;
    }

    const cabangItem: ERaporDashboardCabangItem = {
      cabangId: b.cabangId,
      cabangKode: b.cabangKode,
      cabangName: b.cabangName,
      wilayahId: b.wilayahId,
      wilayahName: b.wilayahName,
      totalKelas: b.kelasIds.size,
      totalSantri: b.totalSantri,
      sudahCetakCount: b.sudahCetakCount,
      cetakPct,
      targetNilaiSlots: b.targetNilaiSlots,
      filledNilaiSlots: b.filledNilaiSlots,
      nilaiMasukPct,
      santriNilaiLengkapCount: b.santriNilaiLengkapCount,
      ljkScannedLembarCount: b.ljkScannedLembarCount,
      ljkScannedSantriCount: b.ljkScannedSantriCount,
      ljkScanPct,
    };

    totalSantri += b.totalSantri;
    sudahCetakCount += b.sudahCetakCount;
    targetNilaiSlots += b.targetNilaiSlots;
    filledNilaiSlots += b.filledNilaiSlots;
    santriNilaiLengkapCount += b.santriNilaiLengkapCount;
    ljkScannedLembarCount += b.ljkScannedLembarCount;
    ljkScannedSantriCount += b.ljkScannedSantriCount;

    let wGroup = wilayahMap.get(b.wilayahId);
    if (!wGroup) {
      wGroup = {
        wilayahId: b.wilayahId,
        wilayahName: b.wilayahName,
        cabangs: [],
        totalKelas: 0,
        totalSantri: 0,
        sudahCetakCount: 0,
        targetNilaiSlots: 0,
        filledNilaiSlots: 0,
        santriNilaiLengkapCount: 0,
        ljkScannedLembarCount: 0,
        ljkScannedSantriCount: 0,
      };
      wilayahMap.set(b.wilayahId, wGroup);
    }

    wGroup.cabangs.push(cabangItem);
    wGroup.totalKelas += cabangItem.totalKelas;
    wGroup.totalSantri += cabangItem.totalSantri;
    wGroup.sudahCetakCount += cabangItem.sudahCetakCount;
    wGroup.targetNilaiSlots += cabangItem.targetNilaiSlots;
    wGroup.filledNilaiSlots += cabangItem.filledNilaiSlots;
    wGroup.santriNilaiLengkapCount += cabangItem.santriNilaiLengkapCount;
    wGroup.ljkScannedLembarCount += cabangItem.ljkScannedLembarCount;
    wGroup.ljkScannedSantriCount += cabangItem.ljkScannedSantriCount;
  }

  const byWilayah: ERaporDashboardWilayahItem[] = Array.from(wilayahMap.values())
    .map((w) => {
      w.cabangs.sort((a, b) => a.cabangName.localeCompare(b.cabangName, 'id'));
      return {
        wilayahId: w.wilayahId,
        wilayahName: w.wilayahName,
        totalCabang: w.cabangs.length,
        totalKelas: w.totalKelas,
        totalSantri: w.totalSantri,
        sudahCetakCount: w.sudahCetakCount,
        cetakPct: roundPct(w.sudahCetakCount, w.totalSantri, true),
        targetNilaiSlots: w.targetNilaiSlots,
        filledNilaiSlots: w.filledNilaiSlots,
        nilaiMasukPct: roundPct(w.filledNilaiSlots, w.targetNilaiSlots, true),
        santriNilaiLengkapCount: w.santriNilaiLengkapCount,
        ljkScannedLembarCount: w.ljkScannedLembarCount,
        ljkScannedSantriCount: w.ljkScannedSantriCount,
        ljkScanPct: roundPct(w.ljkScannedLembarCount, w.targetNilaiSlots, true),
        cabangs: w.cabangs,
      };
    })
    .sort((a, b) => a.wilayahName.localeCompare(b.wilayahName, 'id'));

  return {
    periode: { tahunAjaran, semester },
    summary: {
      totalWilayah: byWilayah.length,
      totalCabang: cabangBuckets.size,
      totalKelas: globalKelasIds.size,
      totalSantri,
      sudahCetakCount,
      belumCetakCount: Math.max(0, totalSantri - sudahCetakCount),
      cetakPct: roundPct(sudahCetakCount, totalSantri, true),
      targetNilaiSlots,
      filledNilaiSlots,
      nilaiMasukPct: roundPct(filledNilaiSlots, targetNilaiSlots, true),
      santriNilaiLengkapCount,
      santriNilaiLengkapPct: roundPct(santriNilaiLengkapCount, totalSantri, true),
      ljkScannedLembarCount,
      ljkScannedSantriCount,
      ljkScanPct: roundPct(ljkScannedLembarCount, targetNilaiSlots, true),
      cabangCetakTuntasCount,
      cabangNilaiTuntasCount,
    },
    byWilayah,
  };
}
