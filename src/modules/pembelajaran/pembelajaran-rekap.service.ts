import { Injectable, Inject, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { RedisService } from '../../common/redis/redis.service.js';
import { isCronLeader } from '../../common/utils/cluster-leader.util.js';
import {
  SyncCoalescer,
  createMemorySyncLockStore,
  createRedisSyncLockStore,
} from '../../common/utils/sync-coalescer.js';

type RekapMode = 'weekly' | 'monthly' | 'semester' | 'yearly';

/**
 * rekapPembelajaran.weeksJson stores every detail once in `details`; each week
 * only records the date range it covers (`detailsFrom`/`detailsTo`) instead of
 * a second copy of its details (that copy doubled the JSON — up to 13 MB for
 * one GLOBAL semester row). This rebuilds the `week.details` arrays readers
 * expect. Rows written before the change already carry `week.details` and are
 * returned unchanged.
 */
export function expandWeeksJson(json: any): any {
  if (!json || !Array.isArray(json.weeks) || !Array.isArray(json.details)) return json;
  const detailTimes: number[] = json.details.map((d: any) => new Date(d.tanggal).getTime());
  return {
    ...json,
    weeks: json.weeks.map((w: any) => {
      if (w.details !== undefined || w.detailsFrom === undefined) return w;
      const { detailsFrom, detailsTo, ...week } = w;
      const from = new Date(detailsFrom).getTime();
      const to = new Date(detailsTo).getTime();
      return { ...week, details: json.details.filter((_: any, i: number) => detailTimes[i] >= from && detailTimes[i] <= to) };
    })
  };
}

/**
 * Rekap rows are keyed by semester, so every spelling must map to one value.
 * The UI sends 'GANJIL'/'GENAP' while pengaturan (and every save-triggered
 * sync) uses 'Ganjil'/'Genap' — the two spellings produced two separate rekap
 * sets, and the UI-facing one was never refreshed.
 */
export function normalizeSemester(semester: string): string {
  const s = (semester || '').trim().toUpperCase();
  if (s === 'GANJIL' || s === '1') return 'Ganjil';
  if (s === 'GENAP' || s === '2') return 'Genap';
  return (semester || '').trim();
}

export const PEMBELAJARAN_REKAP_SYNC_OPTIONS = 'PEMBELAJARAN_REKAP_SYNC_OPTIONS';

export interface RekapSyncOptions {
  debounceMs: number;
  maxWaitMs: number;
  retryMs: number;
  lockTtlMs: number;
}

// Saves arrive in bursts at busy hours; wait for a quiet minute (at most 5)
// before recomputing, and only ever run one rekap sync at a time cluster-wide.
const DEFAULT_SYNC_OPTIONS: RekapSyncOptions = {
  debounceMs: 60_000,
  maxWaitMs: 5 * 60_000,
  retryMs: 15_000,
  lockTtlMs: 10 * 60_000,
};

@Injectable()
export class PembelajaranRekapService {
  private readonly logger = new Logger(PembelajaranRekapService.name);
  private readonly inFlight = new Map<string, Promise<{ count: number; periodeKey: string }>>();
  private readonly coalescer: SyncCoalescer;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(RedisService) redis?: RedisService,
    @Optional() @Inject(PEMBELAJARAN_REKAP_SYNC_OPTIONS) syncOptions?: RekapSyncOptions,
  ) {
    this.coalescer = new SyncCoalescer({
      ...(syncOptions || DEFAULT_SYNC_OPTIONS),
      namespace: 'rekap:pembelajaran',
      store: redis ? createRedisSyncLockStore(redis.getClient()) : createMemorySyncLockStore(),
      run: async key => {
        const [ta, sem, mode, periodeKey] = JSON.parse(key) as [string, string, RekapMode, string | null];
        await this.syncPeriod(ta, sem, mode, periodeKey ?? undefined);
      },
      logger: this.logger,
    });
  }

  /**
   * Ask for a period's rekap to be recomputed soon. Cheap and non-blocking:
   * bursts of requests are coalesced into one background sync (see SyncCoalescer).
   */
  requestSync(tahunAjaran: string, semester: string, mode: RekapMode, periodeKey?: string) {
    this.coalescer.request(JSON.stringify([tahunAjaran, normalizeSemester(semester), mode, periodeKey ?? null]));
  }

  // Helper: Count Saturdays between two dates (inclusive)
  public countSaturdays(startDate: Date, endDate: Date): number {
    let count = 0;
    const cur = new Date(startDate);
    cur.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    while (cur <= end) {
      if (cur.getDay() === 6) count++;
      cur.setDate(cur.getDate() + 1);
    }
    return count;
  }

  // Helper: status string for percent
  public statusForPercent(pct: number): 'Optimal' | 'Sesuai Jalur' | 'Berisiko' {
    if (pct >= 85) return 'Optimal';
    if (pct >= 60) return 'Sesuai Jalur';
    return 'Berisiko';
  }

  // Helper: Build Weeks Info dynamically (monthly mode adapts to 4 or 5 Saturdays)
  public buildWeeksInfo(startDate: Date, endDate: Date, mode: RekapMode | string) {
    const monthShortNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

    // In monthly mode, weeks correspond to the actual Saturdays in that month (4 or 5 weeks).
    if (mode === 'monthly') {
      const saturdays: Date[] = [];
      const curSat = new Date(startDate);
      curSat.setHours(0, 0, 0, 0);
      const endSat = new Date(endDate);
      endSat.setHours(23, 59, 59, 999);
      while (curSat <= endSat) {
        if (curSat.getDay() === 6) {
          saturdays.push(new Date(curSat));
        }
        curSat.setDate(curSat.getDate() + 1);
      }

      if (saturdays.length > 0) {
        return saturdays.map((satDay, sIdx) => {
          let wStart: Date;
          let wEnd: Date;

          if (sIdx === 0) {
            wStart = new Date(startDate);
          } else {
            const prevSat = saturdays[sIdx - 1];
            wStart = new Date(prevSat.getFullYear(), prevSat.getMonth(), prevSat.getDate() + 1, 0, 0, 0, 0);
          }

          if (sIdx === saturdays.length - 1) {
            wEnd = new Date(endDate);
          } else {
            wEnd = new Date(satDay.getFullYear(), satDay.getMonth(), satDay.getDate(), 23, 59, 59, 999);
          }

          const monthShort = monthShortNames[satDay.getMonth()] || '';
          const dayLabel = `Sabtu, ${String(satDay.getDate()).padStart(2, '0')} ${monthShort}`;

          return {
            weekNumber: sIdx + 1,
            dateLabel: dayLabel,
            saturdayDate: satDay.toISOString().split('T')[0],
            startDateIso: wStart.toISOString(),
            endDateIso: wEnd.toISOString(),
            dateRange: `${wStart.getDate()}-${wEnd.getDate()} ${monthShort}`
          };
        });
      }
    }

    const totalDays = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000)));
    const weekCount = Math.max(1, Math.ceil(totalDays / 7));

    return Array.from({ length: weekCount }, (_, weekIdx) => {
      const wStart = new Date(startDate.getTime() + weekIdx * 7 * 24 * 60 * 60 * 1000);
      const wEnd = new Date(Math.min(endDate.getTime(), wStart.getTime() + 6 * 24 * 60 * 60 * 1000));

      let satDay: Date | null = null;
      const curr = new Date(wStart);
      while (curr <= wEnd) {
        if (curr.getDay() === 6) {
          satDay = new Date(curr);
          break;
        }
        curr.setDate(curr.getDate() + 1);
      }

      const monthShort = monthShortNames[wStart.getMonth()] || '';
      const dayLabel = satDay
        ? `Sabtu, ${String(satDay.getDate()).padStart(2, '0')} ${monthShortNames[satDay.getMonth()]}`
        : `${wStart.getDate()}-${wEnd.getDate()} ${monthShort}`;

      return {
        weekNumber: weekIdx + 1,
        dateLabel: dayLabel,
        saturdayDate: satDay ? satDay.toISOString().split('T')[0] : null,
        startDateIso: wStart.toISOString(),
        endDateIso: wEnd.toISOString(),
        dateRange: `${wStart.getDate()}-${wEnd.getDate()} ${monthShort}`
      };
    });
  }

  // Resolve start and end dates for a period
  public resolvePeriodDates(
    mode: 'weekly' | 'monthly' | 'semester' | 'yearly',
    options: { weekStart?: string; month?: string; tahunAjaran?: string; semester?: string }
  ) {
    const now = new Date();
    let startDate: Date;
    let endDate: Date;
    let periodeKey = '';
    let periodeLabel = '';

    if (mode === 'weekly') {
      const baseDate = options.weekStart ? new Date(options.weekStart) : now;
      const day = baseDate.getDay();
      startDate = new Date(baseDate);
      startDate.setDate(baseDate.getDate() - day);
      startDate.setHours(0, 0, 0, 0);

      endDate = new Date(startDate);
      endDate.setDate(startDate.getDate() + 6);
      endDate.setHours(23, 59, 59, 999);

      const y = startDate.getFullYear();
      const m = String(startDate.getMonth() + 1).padStart(2, '0');
      const d = String(startDate.getDate()).padStart(2, '0');
      periodeKey = `${y}-${m}-${d}`;
      periodeLabel = `Minggu (${d}/${m} - ${String(endDate.getDate()).padStart(2, '0')}/${String(endDate.getMonth() + 1).padStart(2, '0')})`;
    } else if (mode === 'monthly') {
      let y: number;
      let m: number;
      if (options.month) {
        const parts = options.month.split('-');
        y = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10) - 1;
      } else {
        y = now.getFullYear();
        m = now.getMonth();
      }
      startDate = new Date(y, m, 1, 0, 0, 0, 0);
      endDate = new Date(y, m + 1, 0, 23, 59, 59, 999);

      const monthNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
      periodeKey = `${y}-${String(m + 1).padStart(2, '0')}`;
      periodeLabel = `Bulan ${monthNames[m]} ${y}`;
    } else if (mode === 'semester') {
      const [startYearStr, endYearStr] = (options.tahunAjaran || '').split('/');
      const startYear = parseInt(startYearStr) || now.getFullYear();
      const endYear = parseInt(endYearStr || '') || startYear + 1;
      const sem = (options.semester || '1').toUpperCase();

      if (sem === '1' || sem === 'GANJIL') {
        startDate = new Date(Date.UTC(startYear, 6, 1, 0, 0, 0, 0));
        endDate = new Date(Date.UTC(startYear, 11, 31, 23, 59, 59, 999));
        periodeKey = `${options.tahunAjaran || `${startYear}/${endYear}`}-1`;
        periodeLabel = `Semester Ganjil ${options.tahunAjaran || `${startYear}/${endYear}`}`;
      } else {
        startDate = new Date(Date.UTC(endYear, 0, 1, 0, 0, 0, 0));
        endDate = new Date(Date.UTC(endYear, 5, 30, 23, 59, 59, 999));
        periodeKey = `${options.tahunAjaran || `${startYear}/${endYear}`}-2`;
        periodeLabel = `Semester Genap ${options.tahunAjaran || `${startYear}/${endYear}`}`;
      }
    } else {
      const y = now.getFullYear();
      startDate = new Date(y, 0, 1, 0, 0, 0, 0);
      endDate = new Date(y, 11, 31, 23, 59, 59, 999);
      periodeKey = `${y}`;
      periodeLabel = `Tahun ${y}`;
    }

    return { startDate, endDate, periodeKey, periodeLabel };
  }

  // Generate and persist pre-calculated aggregations for a given period.
  // Concurrent calls for the same period (e.g. several users opening Ringkasan
  // on a cache miss) share one computation instead of each loading the period.
  syncPeriod(
    tahunAjaran: string,
    semester: string,
    mode: RekapMode,
    periodeKeyParam?: string
  ): Promise<{ count: number; periodeKey: string }> {
    semester = normalizeSemester(semester);
    const key = JSON.stringify([tahunAjaran, semester, mode, periodeKeyParam ?? null]);
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const job = this.computeAndPersist(tahunAjaran, semester, mode, periodeKeyParam).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, job);
    return job;
  }

  private async computeAndPersist(
    tahunAjaran: string,
    semester: string,
    mode: RekapMode,
    periodeKeyParam?: string
  ) {
    const { startDate, endDate, periodeKey } = this.resolvePeriodDates(mode, {
      month: mode === 'monthly' ? periodeKeyParam : undefined,
      weekStart: mode === 'weekly' ? periodeKeyParam : undefined,
      tahunAjaran,
      semester
    });

    const finalPeriodeKey = periodeKeyParam || periodeKey;
    const now = new Date();

    // 1. Calculate Saturday count & target denominator
    const totalSabtu = this.countSaturdays(startDate, endDate);
    let targetDenominator = 5;
    if (mode === 'weekly') targetDenominator = 5;
    else if (mode === 'monthly') targetDenominator = totalSabtu * 5;
    else if (mode === 'semester') targetDenominator = totalSabtu * 6;
    else if (mode === 'yearly') targetDenominator = 12;

    // 2. Fetch all active Classes, Pelaksanaan, and Absensi for this date window
    // Kelas hanya diikutkan jika cabang & wilayah induknya masih aktif -- jika tidak, kelas ini
    // tetap punya isActive=true sendiri tapi induknya sudah dinonaktifkan (mis. wilayah tes),
    // dan seharusnya tidak lagi muncul di rekap manapun.
    const rawKelasList = await this.prisma.kelas.findMany({
      where: {
        isActive: true,
        OR: [
          { cabangId: null },
          {
            cabang: {
              isActive: true,
              OR: [
                { wilayahId: null },
                { wilayah: { isActive: true } }
              ]
            }
          }
        ]
      },
      // Only the columns the aggregation reads; students are counted in SQL
      // instead of loading every siswaFormal row just to take .length.
      select: {
        id: true,
        name: true,
        cabangId: true,
        cabang: { select: { name: true, wilayahId: true, wilayah: { select: { name: true } } } },
        _count: { select: { siswaFormal: { where: { student: { isActive: true } } } } }
      },
      orderBy: { name: 'asc' }
    });

    const kelasIds = rawKelasList.map(k => k.id);
    const kelasById = new Map(rawKelasList.map(k => [k.id, k]));

    const pelaksanaanList = kelasIds.length > 0 ? await this.prisma.pelaksanaanSilabus.findMany({
      where: {
        kelasId: { in: kelasIds },
        tanggalDiajar: { gte: startDate, lte: endDate }
      },
      select: {
        kelasId: true,
        mataPelajaranId: true,
        tanggalDiajar: true,
        status: true,
        catatan: true,
        guru: { select: { name: true } },
        mataPelajaran: { select: { name: true } },
        silabus: { select: { mataPelajaran: { select: { name: true } } } }
      }
    }) : [];

    const absensiList = kelasIds.length > 0 ? await this.prisma.absensiMapel.findMany({
      where: {
        kelasId: { in: kelasIds },
        tanggal: { gte: startDate, lte: endDate },
        mataPelajaran: { aktifPembelajaran: true }
      },
      // ~190k rows per semester in production: plain columns only, no per-row
      // relation objects (mapel names are looked up once below).
      select: { kelasId: true, mataPelajaranId: true, tanggal: true, status: true }
    }) : [];

    const absensiMapelIds = Array.from(new Set(absensiList.map(a => a.mataPelajaranId)));
    const mapelNameById = new Map(
      absensiMapelIds.length > 0
        ? (await this.prisma.mataPelajaran.findMany({ where: { id: { in: absensiMapelIds } }, select: { id: true, name: true } }))
            .map(m => [m.id, m.name] as [string, string])
        : []
    );

    // 3. Build Weeks Info
    const weeksInfo = this.buildWeeksInfo(startDate, endDate, mode);

    // 4. Build aggregations for:
    // a) KELAS
    // b) CABANG
    // c) WILAYAH
    // d) GLOBAL

    type UnitAccumulator = {
      unitLevel: 'GLOBAL' | 'WILAYAH' | 'CABANG' | 'KELAS';
      unitId: string;
      unitName: string;
      parentName: string;
      cabangSet: Set<string>;
      kelasSet: Set<string>;
      jumlahSiswa: number;
      silabusCompleted: number;
      detailsMap: Map<string, any>;
      absensiMap: { hadir: number; sakit: number; izin: number; alpa: number };
    };

    const accumulators = new Map<string, UnitAccumulator>();

    const getAcc = (level: 'GLOBAL' | 'WILAYAH' | 'CABANG' | 'KELAS', id: string, name: string, parentName: string) => {
      const key = `${level}__${id}`;
      if (!accumulators.has(key)) {
        accumulators.set(key, {
          unitLevel: level,
          unitId: id,
          unitName: name,
          parentName,
          cabangSet: new Set(),
          kelasSet: new Set(),
          jumlahSiswa: 0,
          silabusCompleted: 0,
          detailsMap: new Map(),
          absensiMap: { hadir: 0, sakit: 0, izin: 0, alpa: 0 }
        });
      }
      return accumulators.get(key)!;
    };

    // Initialize all Wilayahs and Cabangs to ensure complete coverage
    const [allWilayahs, allCabangs] = await Promise.all([
      this.prisma.wilayah.findMany({ where: { isActive: true }, select: { id: true, name: true } }),
      this.prisma.cabang.findMany({ where: { isActive: true }, select: { id: true, name: true, wilayahId: true, wilayah: { select: { name: true } } } })
    ]);

    // Global
    getAcc('GLOBAL', 'GLOBAL', 'PUSAT NASIONAL', '');

    allWilayahs.forEach(w => {
      getAcc('WILAYAH', w.id, w.name, '');
    });

    allCabangs.forEach(c => {
      getAcc('CABANG', c.id, c.name, c.wilayah?.name || '');
    });

    const completedByKelas = new Map<string, number>();
    for (const p of pelaksanaanList) {
      if (p.status === 'COMPLETED') completedByKelas.set(p.kelasId, (completedByKelas.get(p.kelasId) || 0) + 1);
    }

    // First pelaksanaan per kelas+mapel+tanggal, for absensi rows whose detail
    // entry doesn't exist yet (replaces a pelaksanaanList.find() per absensi row).
    const pelByDetailKey = new Map<string, (typeof pelaksanaanList)[number]>();
    for (const p of pelaksanaanList) {
      if (!p.tanggalDiajar) continue;
      const dKey = `${p.kelasId}__${p.mataPelajaranId}__${p.tanggalDiajar.toISOString().split('T')[0]}`;
      if (!pelByDetailKey.has(dKey)) pelByDetailKey.set(dKey, p);
    }

    // Populate Class data
    rawKelasList.forEach(k => {
      const classStudents = k._count.siswaFormal;
      const cabangId = k.cabangId || 'unknown';
      const cabangName = k.cabang?.name || 'Tanpa Cabang';
      const wilayahId = k.cabang?.wilayahId || 'unknown';
      const wilayahName = k.cabang?.wilayah?.name || 'Tanpa Wilayah';

      const completedCount = completedByKelas.get(k.id) || 0;

      // 1. KELAS Level
      const accKelas = getAcc('KELAS', k.id, k.name, cabangName);
      if (k.cabangId) accKelas.cabangSet.add(k.cabangId);
      accKelas.kelasSet.add(k.id);
      accKelas.jumlahSiswa += classStudents;
      accKelas.silabusCompleted += completedCount;

      // 2. CABANG Level
      const accCabang = getAcc('CABANG', cabangId, cabangName, wilayahName);
      accCabang.cabangSet.add(cabangId);
      accCabang.kelasSet.add(k.id);
      accCabang.jumlahSiswa += classStudents;
      accCabang.silabusCompleted += completedCount;

      // 3. WILAYAH Level
      const accWilayah = getAcc('WILAYAH', wilayahId, wilayahName, '');
      accWilayah.cabangSet.add(cabangId);
      accWilayah.kelasSet.add(k.id);
      accWilayah.jumlahSiswa += classStudents;
      accWilayah.silabusCompleted += completedCount;

      // 4. GLOBAL Level
      const accGlobal = getAcc('GLOBAL', 'GLOBAL', 'PUSAT NASIONAL', '');
      accGlobal.cabangSet.add(cabangId);
      accGlobal.kelasSet.add(k.id);
      accGlobal.jumlahSiswa += classStudents;
      accGlobal.silabusCompleted += completedCount;
    });

    // Populate Pelaksanaan data (termasuk status LIBUR dan catatan alasan libur)
    pelaksanaanList.forEach(p => {
      const k = kelasById.get(p.kelasId);
      if (!k) return;
      const cabangId = k.cabangId || 'unknown';
      const cabangName = k.cabang?.name || 'Tanpa Cabang';
      const wilayahId = k.cabang?.wilayahId || 'unknown';
      const wilayahName = k.cabang?.wilayah?.name || 'Tanpa Wilayah';

      const levels: UnitAccumulator[] = [
        getAcc('KELAS', k.id, k.name, cabangName),
        getAcc('CABANG', cabangId, cabangName, wilayahName),
        getAcc('WILAYAH', wilayahId, wilayahName, ''),
        getAcc('GLOBAL', 'GLOBAL', 'PUSAT NASIONAL', '')
      ];

      const tglStr = p.tanggalDiajar ? p.tanggalDiajar.toISOString().split('T')[0] : '';
      if (!tglStr) return;
      const mapelName = p.mataPelajaran?.name || p.silabus?.mataPelajaran?.name || 'Mata Pelajaran';
      const dKey = `${p.kelasId}__${p.mataPelajaranId}__${tglStr}`;

      levels.forEach(acc => {
        if (!acc.detailsMap.has(dKey)) {
          acc.detailsMap.set(dKey, {
            id: dKey,
            kelasId: p.kelasId,
            kelasName: k.name,
            cabangId,
            cabangName,
            wilayahId,
            wilayahName,
            mataPelajaranId: p.mataPelajaranId,
            mataPelajaranName: mapelName,
            guruName: p.guru?.name || null,
            tanggal: tglStr,
            statusPelaksanaan: p.status,
            catatan: p.catatan || null,
            hadir: 0,
            sakit: 0,
            izin: 0,
            alpa: 0,
            totalSiswa: k._count.siswaFormal,
            persenHadirMapel: 0
          });
        } else {
          const d = acc.detailsMap.get(dKey)!;
          d.statusPelaksanaan = p.status;
          if (p.catatan) d.catatan = p.catatan;
          if (p.guru?.name) d.guruName = p.guru.name;
        }
      });
    });

    // Populate Absensi data
    absensiList.forEach(a => {
      const k = kelasById.get(a.kelasId);
      if (!k) return;
      const cabangId = k.cabangId || 'unknown';
      const cabangName = k.cabang?.name || 'Tanpa Cabang';
      const wilayahId = k.cabang?.wilayahId || 'unknown';
      const wilayahName = k.cabang?.wilayah?.name || 'Tanpa Wilayah';

      const levels: UnitAccumulator[] = [
        getAcc('KELAS', k.id, k.name, cabangName),
        getAcc('CABANG', cabangId, cabangName, wilayahName),
        getAcc('WILAYAH', wilayahId, wilayahName, ''),
        getAcc('GLOBAL', 'GLOBAL', 'PUSAT NASIONAL', '')
      ];

      // Detail mapel (same for every level — computed once per row)
      const mapelName = mapelNameById.get(a.mataPelajaranId) || 'Mata Pelajaran';
      const tglStr = a.tanggal.toISOString().split('T')[0];
      const dKey = `${a.kelasId}__${a.mataPelajaranId}__${tglStr}`;

      levels.forEach(acc => {
        if (a.status === 'HADIR') acc.absensiMap.hadir++;
        else if (a.status === 'SAKIT') acc.absensiMap.sakit++;
        else if (a.status === 'IZIN') acc.absensiMap.izin++;
        else if (a.status === 'ALPA') acc.absensiMap.alpa++;

        if (!acc.detailsMap.has(dKey)) {
          const pel = pelByDetailKey.get(dKey);
          acc.detailsMap.set(dKey, {
            id: dKey,
            kelasId: a.kelasId,
            kelasName: k.name,
            cabangId,
            cabangName,
            wilayahId,
            wilayahName,
            mataPelajaranId: a.mataPelajaranId,
            mataPelajaranName: mapelName,
            guruName: pel?.guru?.name || null,
            tanggal: tglStr,
            statusPelaksanaan: pel?.status || 'COMPLETED',
            catatan: pel?.catatan || null,
            hadir: 0,
            sakit: 0,
            izin: 0,
            alpa: 0,
            totalSiswa: k._count.siswaFormal,
            persenHadirMapel: 0
          });
        }
        const d = acc.detailsMap.get(dKey)!;
        if (a.status === 'HADIR') d.hadir++;
        else if (a.status === 'SAKIT') d.sakit++;
        else if (a.status === 'IZIN') d.izin++;
        else if (a.status === 'ALPA') d.alpa++;
      });
    });

    // 5. Compute weekly breakdown array & upsert into RekapPembelajaran
    //
    // Group once by kelasId so each unit's weekly breakdown only scans the
    // handful of rows belonging to its own classes, instead of re-filtering
    // the entire pelaksanaanList/absensiList (which can be 90k+ rows for a
    // semester) for every week x every one of the ~680 units. That O(weeks x
    // units x totalRows) blowup was the actual bottleneck: it blocked the
    // Node event loop for the whole server on a single cache-miss request.
    type PelRow = (typeof pelaksanaanList)[number];
    type AbsRow = (typeof absensiList)[number];

    // Week boundaries are the same for every unit — compute them once.
    const weekBounds = weeksInfo.map(wInfo => {
      const wStartDate = new Date(wInfo.startDateIso);
      wStartDate.setHours(0, 0, 0, 0);
      const wEndDate = new Date(wInfo.endDateIso);
      wEndDate.setHours(23, 59, 59, 999);
      return { start: wStartDate.getTime(), end: wEndDate.getTime(), isFuture: wStartDate.getTime() > now.getTime() };
    });
    const weeksOf = (t: number) => {
      const idx: number[] = [];
      for (let w = 0; w < weekBounds.length; w++) {
        if (t >= weekBounds[w].start && t <= weekBounds[w].end) idx.push(w);
      }
      return idx;
    };

    // Bucket every row by kelas and week in a single pass (source order kept),
    // so each unit's weekly breakdown just concatenates its own kelas' buckets
    // instead of re-filtering whole row lists per unit x week x cabang — that
    // re-filtering blocked a worker's event loop for tens of seconds per sync.
    const pelByKelasWeek = new Map<string, PelRow[][]>();
    for (const p of pelaksanaanList) {
      if (!p.tanggalDiajar) continue;
      let buckets = pelByKelasWeek.get(p.kelasId);
      if (!buckets) pelByKelasWeek.set(p.kelasId, (buckets = weekBounds.map(() => [])));
      for (const w of weeksOf(p.tanggalDiajar.getTime())) buckets[w].push(p);
    }
    const absByKelasWeek = new Map<string, AbsRow[][]>();
    for (const a of absensiList) {
      let buckets = absByKelasWeek.get(a.kelasId);
      if (!buckets) absByKelasWeek.set(a.kelasId, (buckets = weekBounds.map(() => [])));
      for (const w of weeksOf(a.tanggal.getTime())) buckets[w].push(a);
    }
    const rowsInWeek = <T,>(byKelasWeek: Map<string, T[][]>, kelasIds: Iterable<string>, w: number) => {
      const out: T[] = [];
      for (const kId of kelasIds) {
        const rows = byKelasWeek.get(kId)?.[w];
        if (rows) for (const r of rows) out.push(r);
      }
      return out;
    };

    const kelasIdsByCabang = new Map<string, string[]>();
    const cabangNameById = new Map<string, string | undefined>();
    const cabangIdByKelas = new Map<string, string>();
    for (const k of rawKelasList) {
      if (!k.cabangId) continue;
      cabangIdByKelas.set(k.id, k.cabangId);
      const arr = kelasIdsByCabang.get(k.cabangId);
      if (arr) arr.push(k.id); else kelasIdsByCabang.set(k.cabangId, [k.id]);
      if (!cabangNameById.has(k.cabangId)) cabangNameById.set(k.cabangId, k.cabang?.name);
    }

    // Per-cabang holiday status for one week: identical for every WILAYAH/GLOBAL
    // unit that contains the cabang, so compute once and share.
    // Libur berlaku per cabang (semua kelas ikut libur): cabang dianggap libur pada
    // pekan itu bila ada penandaan LIBUR dan tidak ada satu pun mapel terlaksana.
    // Cabang libur dikeluarkan dari target, supaya tidak tampil 0% seperti cabang
    // yang belum mengisi kontrol silabus.
    const cabangHolidayCache = new Map<string, any>();
    const cabangHolidayFor = (cId: string, w: number) => {
      const cacheKey = `${cId}__${w}`;
      if (cabangHolidayCache.has(cacheKey)) return cabangHolidayCache.get(cacheKey);
      const cKelasIds = kelasIdsByCabang.get(cId) || [];
      const cKelasCount = cKelasIds.length;
      const cPel = rowsInWeek(pelByKelasWeek, cKelasIds, w);
      const cCompleted = cPel.filter(p => p.status === 'COMPLETED').length;
      const cLibur = cPel.filter(p => p.status === 'LIBUR');
      const cLiburCount = cLibur.length;
      const isLibur = cLiburCount > 0 && cCompleted === 0;
      const cTarget = isLibur ? 0 : cKelasCount * 5;
      const cReasons = Array.from(new Set(cLibur.map(p => p.catatan?.trim()).filter((c): c is string => !!c)));

      const cAbs = rowsInWeek(absByKelasWeek, cKelasIds, w);
      const cHadir = cAbs.filter(a => a.status === 'HADIR').length;
      const cTotalAbs = cAbs.length;

      let cHolType: 'FULL_DAY' | 'PARTIAL' | 'NONE' = 'NONE';
      if (cLiburCount > 0) {
        cHolType = cCompleted === 0 ? 'FULL_DAY' : 'PARTIAL';
      }

      const cName = cabangNameById.get(cId) || allCabangs.find(c => c.id === cId)?.name || 'Cabang';

      const result = {
        cabangId: cId,
        cabangName: cName,
        isLibur,
        holidayType: cHolType,
        holidayReasons: cReasons,
        mapelCompleted: cCompleted,
        mapelLibur: cLiburCount,
        mapelTarget: cTarget,
        persenMapel: cTarget > 0 ? Math.min(100, Math.round((cCompleted / cTarget) * 100)) : 0,
        persenKehadiran: cTotalAbs > 0 ? Math.min(100, Math.round((cHadir / cTotalAbs) * 100)) : 0,
        totalKelas: cKelasCount
      };
      cabangHolidayCache.set(cacheKey, result);
      return result;
    };

    // Each unit's upsert is wrapped in a thunk (not fired immediately) so we can
    // run them in small bounded-concurrency batches below — with 324 units and
    // DATABASE_POOL_MAX=5, firing them all via Promise.all() at once queued
    // hundreds of writes behind 5 pool connections and was observed in
    // production taking 100+ seconds, starving every other query on the same
    // worker (including the request that triggered this sync).
    const upsertTasks = Array.from(accumulators.values()).map(acc => () => {
      const jumlahCabang = acc.cabangSet.size;
      const jumlahKelas = acc.kelasSet.size;
      const jumlahSiswa = acc.jumlahSiswa;
      const mapelTerlaksana = acc.silabusCompleted;

      const totalHadir = acc.absensiMap.hadir;
      const totalAbsensi = acc.absensiMap.hadir + acc.absensiMap.sakit + acc.absensiMap.izin + acc.absensiMap.alpa;
      const persenKehadiran = totalAbsensi > 0 ? Math.min(100, Math.round((totalHadir / totalAbsensi) * 100)) : 0;

      // Finalize details
      const details = Array.from(acc.detailsMap.values()).map(d => {
        const rec = d.hadir + d.sakit + d.izin + d.alpa;
        const tot = Math.max(d.totalSiswa || 1, rec, 1);
        return {
          ...d,
          totalSiswa: tot,
          persenHadirMapel: Math.min(100, Math.round((d.hadir / tot) * 100))
        };
      }).sort((a, b) => b.tanggal.localeCompare(a.tanggal));

      // Build weekly structure
      const weeks = weeksInfo.map((wInfo, wIdx) => {
        const { start: wStart, end: wEnd, isFuture } = weekBounds[wIdx];

        const wPelAll = rowsInWeek(pelByKelasWeek, acc.kelasSet, wIdx);
        const wMapelCompleted = wPelAll.filter(p => p.status === 'COMPLETED').length;

        let kelasLibur = 0;
        for (const kId of acc.kelasSet) {
          const cId = cabangIdByKelas.get(kId);
          if (cId && cabangHolidayFor(cId, wIdx).isLibur) kelasLibur++;
        }
        let cabangLibur = 0;
        for (const cId of acc.cabangSet) {
          if (kelasIdsByCabang.has(cId) && cabangHolidayFor(cId, wIdx).isLibur) cabangLibur++;
        }

        const wMapelTarget = (jumlahKelas - kelasLibur) * 5;
        const wPersenMapel = isFuture || wMapelTarget === 0 ? 0 : Math.min(100, Math.round((wMapelCompleted / wMapelTarget) * 100));

        const wPelLibur = wPelAll.filter(p => p.status === 'LIBUR');
        const wMapelLibur = wPelLibur.length;
        const holidayReasons = Array.from(new Set(
          wPelLibur.map(p => p.catatan?.trim()).filter((c): c is string => !!c)
        ));

        let holidayType: 'FULL_DAY' | 'PARTIAL' | 'NONE' = 'NONE';
        if (kelasLibur > 0) {
          holidayType = kelasLibur >= jumlahKelas ? 'FULL_DAY' : 'PARTIAL';
        }

        const wAbsAll = rowsInWeek(absByKelasWeek, acc.kelasSet, wIdx);
        const wHadir = wAbsAll.filter(a => a.status === 'HADIR').length;
        const wTotalAbs = wAbsAll.length;
        const wPersenHadir = isFuture ? 0 : (wTotalAbs > 0 ? Math.min(100, Math.round((wHadir / wTotalAbs) * 100)) : 0);

        // Agregasi status libur per cabang jika unitLevel adalah WILAYAH atau GLOBAL
        let cabangHolidays: any[] = [];
        if (acc.unitLevel === 'WILAYAH' || acc.unitLevel === 'GLOBAL') {
          cabangHolidays = Array.from(acc.cabangSet)
            .map(cId => cabangHolidayFor(cId, wIdx))
            .filter(c => c.totalKelas > 0);
        }

        return {
          weekNumber: wIdx + 1,
          dateLabel: wInfo.dateLabel,
          isFuture,
          mapelCompleted: isFuture ? 0 : wMapelCompleted,
          mapelTarget: wMapelTarget,
          persenMapel: wPersenMapel,
          hadir: isFuture ? 0 : wHadir,
          totalAbsensi: wTotalAbs,
          persenKehadiran: wPersenHadir,
          holidayType,
          holidayReasons,
          mapelLibur: wMapelLibur,
          kelasLibur,
          cabangLibur,
          cabangHolidays,
          // Details live once in weeksJson.details; readers rebuild this week's
          // slice from the range (see expandWeeksJson).
          detailsFrom: new Date(wStart).toISOString(),
          detailsTo: new Date(wEnd).toISOString()
        };
      });

      // Target periode: setiap pekan libur mengurangi jatah mapel kelas di cabang itu.
      // Mode tahunan memakai target tetap (bukan per pekan), jadi tidak dikurangi.
      const perWeekTarget = mode !== 'yearly' && totalSabtu > 0 ? targetDenominator / totalSabtu : 0;
      const liburKelasWeeks = weeks.reduce(
        (sum, w, wIdx) => sum + (weeksInfo[wIdx]?.saturdayDate ? w.kelasLibur : 0),
        0
      );
      const mapelTarget = Math.max(0, jumlahKelas * targetDenominator - liburKelasWeeks * perWeekTarget);
      const persenMapel = mapelTarget > 0 ? Math.min(100, Math.round((mapelTerlaksana / mapelTarget) * 100)) : 0;

      const weeksJsonData = {
        weeks,
        details
      };

      return this.prisma.rekapPembelajaran.upsert({
        where: {
          tahunAjaran_semester_periodeTipe_periodeKey_unitLevel_unitId_mataPelajaranId: {
            tahunAjaran,
            semester,
            periodeTipe: mode.toUpperCase(),
            periodeKey: finalPeriodeKey,
            unitLevel: acc.unitLevel,
            unitId: acc.unitId,
            mataPelajaranId: 'ALL'
          }
        },
        update: {
          unitName: acc.unitName,
          parentName: acc.parentName,
          jumlahCabang,
          jumlahKelas,
          jumlahSiswa,
          mapelTerlaksana,
          mapelTarget,
          persenMapel,
          totalHadir,
          totalAbsensi,
          persenKehadiran,
          weeksJson: weeksJsonData as any
        },
        create: {
          tahunAjaran,
          semester,
          periodeTipe: mode.toUpperCase(),
          periodeKey: finalPeriodeKey,
          unitLevel: acc.unitLevel,
          unitId: acc.unitId,
          unitName: acc.unitName,
          parentName: acc.parentName,
          mataPelajaranId: 'ALL',
          jumlahCabang,
          jumlahKelas,
          jumlahSiswa,
          mapelTerlaksana,
          mapelTarget,
          persenMapel,
          totalHadir,
          totalAbsensi,
          persenKehadiran,
          weeksJson: weeksJsonData as any
        }
      });
    });

    const UPSERT_BATCH_SIZE = 4;
    for (let i = 0; i < upsertTasks.length; i += UPSERT_BATCH_SIZE) {
      await Promise.all(upsertTasks.slice(i, i + UPSERT_BATCH_SIZE).map(task => task()));
    }
    this.logger.log(`RekapPembelajaran synced successfully for ${tahunAjaran} ${semester} ${mode} ${finalPeriodeKey} (${upsertTasks.length} units).`);
    return { count: upsertTasks.length, periodeKey: finalPeriodeKey };
  }

  // Fast read from pre-calculated RekapPembelajaran table
  async getRingkasanFromRekap(
    user: any,
    queryParams?: {
      mode?: 'weekly' | 'monthly' | 'semester' | 'yearly';
      weekStart?: string;
      month?: string;
      tahunAjaran?: string;
      semester?: string;
      kelasId?: string;
      wilayahId?: string;
      cabangId?: string;
      // false = leave the per-week detail rows out (they are the bulk of the
      // payload, several MB); the UI fetches one week via getRingkasanWeekDetails.
      withDetails?: boolean;
    } | string,
    kelasIdLegacy?: string,
    wilayahIdLegacy?: string,
    cabangIdLegacy?: string
  ) {
    let mode: 'weekly' | 'monthly' | 'semester' | 'yearly' = 'monthly';
    let weekStart: string | undefined;
    let month: string | undefined;
    let reqTahunAjaran: string | undefined;
    let reqSemester: string | undefined;
    let kelasId: string | undefined;
    let wilayahId: string | undefined;
    let cabangId: string | undefined;
    let withDetails = true;

    if (typeof queryParams === 'object' && queryParams !== null) {
      mode = queryParams.mode || 'monthly';
      weekStart = queryParams.weekStart;
      month = queryParams.month;
      reqTahunAjaran = queryParams.tahunAjaran;
      reqSemester = queryParams.semester;
      kelasId = queryParams.kelasId;
      wilayahId = queryParams.wilayahId;
      cabangId = queryParams.cabangId;
      withDetails = queryParams.withDetails !== false;
    } else {
      month = queryParams;
      kelasId = kelasIdLegacy;
      wilayahId = wilayahIdLegacy;
      cabangId = cabangIdLegacy;
    }

    const pengaturan = await this.prisma.pengaturanAkademik.findFirst();
    const tahunAjaran = reqTahunAjaran || pengaturan?.tahunAjaran || '';
    const semester = normalizeSemester(reqSemester || pengaturan?.semesterAktif || '');

    const scopeLevel: 'GLOBAL' | 'WILAYAH' | 'CABANG' =
      user?.scope === 'CABANG' ? 'CABANG' : user?.scope === 'WILAYAH' ? 'WILAYAH' : 'GLOBAL';

    let breakdownLevel: 'WILAYAH' | 'CABANG' | 'KELAS' = 'KELAS';
    if (scopeLevel === 'CABANG' || cabangId) {
      breakdownLevel = 'KELAS';
    } else if (scopeLevel === 'WILAYAH' || wilayahId) {
      breakdownLevel = 'CABANG';
    } else {
      breakdownLevel = 'WILAYAH';
    }

    const unitLabel = breakdownLevel === 'WILAYAH' ? 'Wilayah' : breakdownLevel === 'CABANG' ? 'Cabang' : 'Kelas';

    const { startDate, endDate, periodeKey, periodeLabel } = this.resolvePeriodDates(mode, {
      month,
      weekStart,
      tahunAjaran,
      semester
    });

    const emptyFilterOptions = {
      wilayahList: [] as Array<{ id: string; name: string }>,
      cabangList: [] as Array<{ id: string; name: string; wilayahId: string | null }>,
    };

    if (!tahunAjaran || !semester) {
      return {
        tahunAjaran, semester, scopeLevel, unitLabel, selectedMonth: month || '', periodeLabel,
        totalSilabusCompleted: 0, totalSilabusTarget: 0, persenSilabus: 0,
        hadir: 0, totalAbsensi: 0, persenKehadiran: 0, kehadiranDelta: 0,
        persenPelajaranTerlaksana: 0, belumMulai: 0,
        statusDistribution: { optimal: 0, sesuaiJalur: 0, berisiko: 0 },
        breakdownTotal: 0, unitBreakdown: [], filterOptions: emptyFilterOptions,
        kelasOptions: [], selectedKelasId: null, pemantauanMingguan: [], weeksInfo: []
      };
    }

    // Check if pre-calculated records exist for this period
    let rekapRecords = await this.prisma.rekapPembelajaran.findMany({
      where: {
        tahunAjaran,
        semester,
        periodeTipe: mode.toUpperCase(),
        periodeKey,
        unitLevel: breakdownLevel,
        mataPelajaranId: 'ALL'
      }
    });

    // If not found in summary table, compute and persist immediately
    if (rekapRecords.length === 0) {
      await this.syncPeriod(tahunAjaran, semester, mode, periodeKey);
      rekapRecords = await this.prisma.rekapPembelajaran.findMany({
        where: {
          tahunAjaran,
          semester,
          periodeTipe: mode.toUpperCase(),
          periodeKey,
          unitLevel: breakdownLevel,
          mataPelajaranId: 'ALL'
        }
      });
    }

    // Filter Options
    const filterOptions = { ...emptyFilterOptions };
    if (scopeLevel === 'GLOBAL') {
      const [allWilayah, allCabang] = await Promise.all([
        this.prisma.wilayah.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        this.prisma.cabang.findMany({
          where: { isActive: true, kelas: { some: { isActive: true } } },
          select: { id: true, name: true, wilayahId: true },
          orderBy: { name: 'asc' }
        })
      ]);
      filterOptions.wilayahList = allWilayah;
      filterOptions.cabangList = allCabang;
    } else if (scopeLevel === 'WILAYAH') {
      const allCabang = await this.prisma.cabang.findMany({
        where: { wilayahId: user.wilayahId, isActive: true, kelas: { some: { isActive: true } } },
        select: { id: true, name: true, wilayahId: true },
        orderBy: { name: 'asc' }
      });
      filterOptions.cabangList = allCabang;
    }

    // Buang baris cache rekapPembelajaran yang sudah usang untuk wilayah/cabang yang sekarang
    // dinonaktifkan -- syncPeriod melakukan upsert per unit, jadi baris lama untuk unit yang
    // sudah tidak aktif tidak otomatis terhapus, harus disaring ulang di sini saat dibaca.
    let filteredRekap = rekapRecords;
    if (breakdownLevel === 'WILAYAH' && scopeLevel === 'GLOBAL') {
      const validWilayahIds = new Set(filterOptions.wilayahList.map(w => w.id));
      filteredRekap = filteredRekap.filter(r => validWilayahIds.has(r.unitId));
    } else if (breakdownLevel === 'CABANG') {
      const validCabangIds = new Set(filterOptions.cabangList.map(c => c.id));
      filteredRekap = filteredRekap.filter(r => validCabangIds.has(r.unitId) && (r.jumlahKelas ?? 0) > 0);
    }

    if (breakdownLevel === 'CABANG') {
      const effectiveWilayahId = user?.scope === 'WILAYAH' ? user.wilayahId : wilayahId;
      if (effectiveWilayahId) {
        // match parentName or query matching cabangs
        const validCabangIds = new Set(filterOptions.cabangList.filter(c => c.wilayahId === effectiveWilayahId).map(c => c.id));
        filteredRekap = filteredRekap.filter(r => validCabangIds.has(r.unitId));
      }
      if (cabangId) {
        filteredRekap = filteredRekap.filter(r => r.unitId === cabangId);
      }
      filteredRekap = filteredRekap.filter(r => (r.jumlahKelas ?? 0) > 0);
    } else if (breakdownLevel === 'KELAS') {
      const effectiveCabangId = user?.scope === 'CABANG' ? user.cabangId : cabangId;
      if (effectiveCabangId) {
        // Filter by class belonging to cabang
        const classesInCabang = await this.prisma.kelas.findMany({
          where: { cabangId: effectiveCabangId, isActive: true },
          select: { id: true }
        });
        const validClassIds = new Set(classesInCabang.map(k => k.id));
        filteredRekap = filteredRekap.filter(r => validClassIds.has(r.unitId));
      }
      if (kelasId) {
        filteredRekap = filteredRekap.filter(r => r.unitId === kelasId);
      }
    }

    // Extract weeksInfo from the first record's JSON
    const firstJson = (filteredRekap[0]?.weeksJson as any) || (rekapRecords[0]?.weeksJson as any);
    const weeksInfo = firstJson?.weeks ? firstJson.weeks.map((w: any) => ({
      weekNumber: w.weekNumber,
      dateLabel: w.dateLabel,
      saturdayDate: w.dateLabel,
      startDateIso: '',
      endDateIso: '',
      dateRange: w.dateLabel
    })) : [];

    // Map rows to unitBreakdown shape expected by frontend
    const unitBreakdown = filteredRekap.map(r => {
      const json = (withDetails ? expandWeeksJson(r.weeksJson as any) : (r.weeksJson as any)) || {};
      const weeks = withDetails
        ? (json.weeks || [])
        : (json.weeks || []).map(({ details: _d, detailsFrom: _f, detailsTo: _t, ...w }: any) => w);
      const details = json.details || [];

      return {
        id: r.unitId,
        name: r.unitName,
        parentName: r.parentName || '',
        jumlahCabang: r.jumlahCabang,
        jumlahKelas: r.jumlahKelas,
        jumlahSiswa: r.jumlahSiswa,
        silabusCompleted: r.mapelTerlaksana,
        silabusTotal: r.mapelTarget,
        persenSilabus: Math.round(r.persenMapel),
        hadir: r.totalHadir,
        totalAbsensi: r.totalAbsensi,
        persenKehadiran: Math.round(r.persenKehadiran),
        status: this.statusForPercent(r.persenMapel),
        ...(withDetails ? { details } : {}),
        weeks
      };
    });

    // Summary totals
    const totalSilabusCompleted = unitBreakdown.reduce((acc, u) => acc + u.silabusCompleted, 0);
    const totalSilabusTarget = unitBreakdown.reduce((acc, u) => acc + u.silabusTotal, 0);
    const persenSilabus = totalSilabusTarget > 0 ? Math.min(100, Math.round((totalSilabusCompleted / totalSilabusTarget) * 100)) : 0;
    const hadir = unitBreakdown.reduce((acc, u) => acc + u.hadir, 0);
    const totalAbsensi = unitBreakdown.reduce((acc, u) => acc + u.totalAbsensi, 0);
    const persenKehadiran = totalAbsensi > 0 ? Math.min(100, Math.round((hadir / totalAbsensi) * 100)) : 0;

    // Status distribution
    const statusDistribution = unitBreakdown
      .map(u => u.status)
      .reduce(
        (acc, status) => {
          if (status === 'Optimal') acc.optimal++;
          else if (status === 'Sesuai Jalur') acc.sesuaiJalur++;
          else acc.berisiko++;
          return acc;
        },
        { optimal: 0, sesuaiJalur: 0, berisiko: 0 }
      );

    // Final average persenKehadiran excluding TES-WILAYAH and 0-class units for official compliance
    const validUnitsForTotal = unitBreakdown.filter(
      u => !u.name?.toUpperCase().includes('TES-WILAYAH') && !u.name?.toUpperCase().startsWith('TES-') && (u.jumlahKelas ?? 0) > 0
    );
    const finalPersenKehadiran = validUnitsForTotal.length > 0
      ? Math.min(100, Math.round(validUnitsForTotal.reduce((acc, u) => acc + (u.persenKehadiran || 0), 0) / validUnitsForTotal.length))
      : persenKehadiran;

    return {
      tahunAjaran,
      semester,
      scopeLevel,
      unitLabel,
      selectedMonth: month || '',
      periodeLabel,
      totalSilabusCompleted,
      totalSilabusTarget,
      persenSilabus,
      hadir,
      totalAbsensi,
      persenKehadiran: finalPersenKehadiran,
      kehadiranDelta: 0,
      persenPelajaranTerlaksana: persenSilabus,
      belumMulai: statusDistribution.berisiko,
      statusDistribution,
      breakdownTotal: unitBreakdown.length,
      unitBreakdown,
      filterOptions,
      kelasOptions: [],
      selectedKelasId: kelasId || null,
      pemantauanMingguan: [],
      weeksInfo
    };
  }

  /**
   * Detail rows of one week for the given units, as the full Ringkasan response
   * would have carried them. Built on getRingkasanFromRekap so the caller's
   * scope and filters apply identically — units outside them are never returned.
   */
  async getRingkasanWeekDetails(
    user: any,
    query: Parameters<PembelajaranRekapService['getRingkasanFromRekap']>[1],
    unitIds: string[],
    weekNumber: number
  ): Promise<{ details: any[] }> {
    const base = typeof query === 'object' && query !== null ? query : {};
    const full = await this.getRingkasanFromRekap(user, { ...base, withDetails: true });
    const wanted = new Set(unitIds);
    const details = full.unitBreakdown
      .filter((u: any) => wanted.has(u.id))
      .flatMap((u: any) => u.weeks?.[weekNumber - 1]?.details || []);
    return { details };
  }

  // Daily Cron Job to keep current active periods fresh
  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async handleNightlyCron() {
    if (!isCronLeader()) return;
    this.logger.log('Starting nightly Pembelajaran Rekap sync...');
    try {
      const pengaturan = await this.prisma.pengaturanAkademik.findFirst();
      if (!pengaturan) return;
      const { tahunAjaran, semesterAktif } = pengaturan;

      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

      // Sync monthly, weekly, semester (active) and yearly (current year) so
      // that "Per Semester"/"Per Tahun" reads also hit the fast rekap path
      // instead of triggering a synchronous recompute on first request.
      await this.syncPeriod(tahunAjaran, semesterAktif, 'monthly', currentMonth);
      await this.syncPeriod(tahunAjaran, semesterAktif, 'weekly');
      await this.syncPeriod(tahunAjaran, semesterAktif, 'semester');
      await this.syncPeriod(tahunAjaran, semesterAktif, 'yearly');
      this.logger.log('Nightly Pembelajaran Rekap sync completed.');
    } catch (err: any) {
      this.logger.error('Failed nightly Pembelajaran Rekap sync', err?.message || err);
    }
  }
}
