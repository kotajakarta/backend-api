import { Injectable, Inject } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';

import { DashboardRekapService } from './dashboard-rekap.service.js';

const matchSubject = (subjectName: string | undefined | null, subKey: string) => {
  if (!subjectName) return false;
  const nameLower = subjectName.toLowerCase().trim();
  if (nameLower === subKey) return true;
  if (nameLower.includes(subKey)) return true;
  if (subKey === 'pkn' && (nameLower.includes('pancasila') || nameLower.includes('kewarganegaraan'))) return true;
  return false;
};

@Injectable()
export class DashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DashboardRekapService) private readonly rekapService: DashboardRekapService
  ) {}

  async syncRekap(user?: any) {
    if (user && user.scope !== 'GLOBAL') {
      return this.rekapService.syncScopedRekap(user);
    }
    return this.rekapService.syncAllRekap();
  }

  async getStats(user: any, query: any = {}) {
    try {
      const aggregated = await this.rekapService.getStatsFromRekap(user, query);
      if (aggregated) {
        return aggregated;
      }
    } catch (err) {
      console.error('[DashboardService] getStatsFromRekap failed, falling back to legacy:', err);
    }
    return this.getStatsLegacy(user, query);
  }

  async getStatsLegacy(user: any, query: any = {}) {
    let whereClause: any = {};
    const { wilayahId, cabangId, jenisKelamin, lembagaMuadalahId } = query;

    if (user.scope === 'WILAYAH') {
      whereClause.wilayahId = user.wilayahId;
    } else if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope)) {
      whereClause.cabangId = user.cabangId;
      if (user.scope === 'WALI_KELAS' && user.staffId) {
        whereClause.siswaFormal = { kelas: { waliKelasId: user.staffId } };
      } else if (user.scope === 'GURU' && user.staffId) {
        whereClause.siswaFormal = { kelas: { guruMapelKelas: { some: { staffId: user.staffId } } } };
      }
    }

    if (wilayahId && user.scope === 'GLOBAL') {
      whereClause.wilayahId = wilayahId;
    }
    if (cabangId && (user.scope === 'GLOBAL' || user.scope === 'WILAYAH')) {
      whereClause.cabangId = cabangId;
    }
    if (lembagaMuadalahId && user.scope === 'GLOBAL') {
      whereClause.siswaFormal = {
        kelas: { lembagaMuadalahId: lembagaMuadalahId }
      };
    }

    const studentWhere: any = { statusPool: 'AKTIF_CABANG', isActive: true, ...whereClause };
    if (jenisKelamin) {
      studentWhere.biodata = { jenisKelamin };
    }

    const totalSantri = await this.prisma.student.count({
      where: studentWhere
    });

    // 1. Chart Distribusi Grup Daimi (Murni berdasarkan Jenis Grup Daimi dari Master / Pesantren)
    const masterJenisRecords = await this.prisma.jenisGrupDaimi.findMany({
      orderBy: { createdAt: 'asc' }
    });

    let masterCategories: string[] = [];
    if (masterJenisRecords.length > 0) {
      masterCategories = masterJenisRecords
        .map(j => j.name?.trim())
        .filter((name): name is string => !!name);
    } else {
      masterCategories = ['HAZIRLIK', 'HAFIZLIK', 'IBTIDAI', 'IHZARI'];
    }

    const allGrupDaimi = await this.prisma.grupDaimi.findMany({
      select: { id: true, name: true, jenis: true }
    });

    const grupIdToJenis = new Map<string, string>();
    const grupNameToJenis = new Map<string, string>();

    allGrupDaimi.forEach(g => {
      if (g.jenis && g.jenis.trim()) {
        const trimmedJenis = g.jenis.trim();
        grupIdToJenis.set(g.id, trimmedJenis);
        grupNameToJenis.set(g.name.trim().toLowerCase(), trimmedJenis);
      }
    });

    const resolveMasterJenis = (candidate?: string | null): string | null => {
      if (!candidate) return null;
      const clean = candidate.trim();
      if (!clean || clean === '-' || clean.toLowerCase().includes('tanpa') || clean.toLowerCase().startsWith('no.')) {
        return null;
      }
      const lower = clean.toLowerCase();
      // 1. Exact match
      const exact = masterCategories.find(mc => mc.toLowerCase() === lower);
      if (exact) return exact;

      // 2. Prefix / containment match
      const matched = masterCategories.find(mc => {
        const mcLower = mc.toLowerCase();
        return lower === mcLower || lower.startsWith(mcLower) || lower.includes(mcLower);
      });
      return matched || null;
    };

    const countsMap = new Map<string, number>();
    masterCategories.forEach(cat => countsMap.set(cat, 0));
    countsMap.set('No. Grup', 0);

    const studentsWithDaimi = await this.prisma.student.findMany({
      where: studentWhere,
      select: {
        id: true,
        grupDaimi: true,
        dataDaimi: {
          select: {
            grupId: true,
            grup: {
              select: {
                id: true,
                name: true,
                jenis: true
              }
            }
          }
        }
      }
    });

    studentsWithDaimi.forEach(s => {
      let jenisVal = s.dataDaimi?.grup?.jenis;

      if (!jenisVal && s.dataDaimi?.grupId) {
        jenisVal = grupIdToJenis.get(s.dataDaimi.grupId);
      }

      if (!jenisVal && s.dataDaimi?.grup?.name) {
        jenisVal = grupNameToJenis.get(s.dataDaimi.grup.name.trim().toLowerCase()) || s.dataDaimi.grup.name;
      }

      if (!jenisVal && s.grupDaimi) {
        jenisVal = grupNameToJenis.get(s.grupDaimi.trim().toLowerCase()) || s.grupDaimi;
      }

      const resolved = resolveMasterJenis(jenisVal);
      if (resolved) {
        countsMap.set(resolved, (countsMap.get(resolved) || 0) + 1);
      } else {
        countsMap.set('No. Grup', (countsMap.get('No. Grup') || 0) + 1);
      }
    });

    const chartGrupDaimi: { name: string; value: number }[] = [];
    masterCategories.forEach(cat => {
      chartGrupDaimi.push({
        name: cat,
        value: countsMap.get(cat) || 0
      });
    });

    const noGrupCount = countsMap.get('No. Grup') || 0;
    if (noGrupCount > 0) {
      chartGrupDaimi.push({
        name: 'No. Grup',
        value: noGrupCount
      });
    }

    const siswaFormalList = await this.prisma.siswaFormal.findMany({
      where: { student: studentWhere },
      include: { kelas: true }
    });

    const tingkatCounts = {
      '7': 0, '8': 0, '9': 0, '10': 0, '11': 0, '12': 0
    };

    siswaFormalList.forEach(sf => {
      if (sf.kelas) {
        const t = sf.kelas.tingkat || sf.kelas.name || '';
        const tUpper = t.toUpperCase();
        if (tUpper.includes('12') || tUpper.includes('XII')) tingkatCounts['12']++;
        else if (tUpper.includes('11') || tUpper.includes('XI')) tingkatCounts['11']++;
        else if (tUpper.includes('10') || tUpper.includes('X')) tingkatCounts['10']++;
        else if (tUpper.includes('9') || tUpper.includes('IX')) tingkatCounts['9']++;
        else if (tUpper.includes('8') || tUpper.includes('VIII')) tingkatCounts['8']++;
        else if (tUpper.includes('7') || tUpper.includes('VII')) tingkatCounts['7']++;
      }
    });

    const totalSantriFormal = tingkatCounts['7'] + tingkatCounts['8'] + tingkatCounts['9'] + tingkatCounts['10'] + tingkatCounts['11'] + tingkatCounts['12'];
    const nonMuadalahCount = Math.max(0, totalSantri - totalSantriFormal);

    const chartStatistikTambahan = [
      { name: '7', value: tingkatCounts['7'] },
      { name: '8', value: tingkatCounts['8'] },
      { name: '9', value: tingkatCounts['9'] },
      { name: '10', value: tingkatCounts['10'] },
      { name: '11', value: tingkatCounts['11'] },
      { name: '12', value: tingkatCounts['12'] },
      { name: 'Non Muadalah', value: nonMuadalahCount }
    ];

    const kelasWhere: any = { isActive: true };
    if (lembagaMuadalahId) {
      kelasWhere.lembagaMuadalahId = lembagaMuadalahId;
    }
    if (cabangId) {
      kelasWhere.cabangId = cabangId;
    } else if (wilayahId) {
      kelasWhere.cabang = { wilayahId };
    } else {
      if (user.scope === 'WILAYAH') kelasWhere.cabang = { wilayahId: user.wilayahId };
      else if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope)) {
        kelasWhere.cabangId = user.cabangId;
        if (user.scope === 'WALI_KELAS' && user.staffId) {
          kelasWhere.waliKelasId = user.staffId;
        } else if (user.scope === 'GURU' && user.staffId) {
          kelasWhere.guruMapelKelas = { some: { staffId: user.staffId } };
        }
      }
    }

    const totalKelas = await this.prisma.kelas.count({
      where: kelasWhere
    });

    // Subject coverage logic
    const requiredSubjects = ['matematika', 'bahasa indonesia', 'bahasa inggris', 'ipa', 'pkn'];
    
    const cabangWhere: any = { isActive: true };
    if (cabangId) {
      cabangWhere.id = cabangId;
    } else if (wilayahId) {
      cabangWhere.wilayahId = wilayahId;
    } else {
      if (user.scope === 'WILAYAH') cabangWhere.wilayahId = user.wilayahId;
      else if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope)) cabangWhere.id = user.cabangId;
    }

    const cabangs = await this.prisma.cabang.findMany({
      where: cabangWhere,
      select: {
        id: true,
        name: true,
        wilayahId: true,
        wilayah: { select: { name: true } },
        kelas: {
          where: { isActive: true },
          select: {
            id: true,
            guruMapelKelas: {
              select: {
                mataPelajaran: { select: { name: true } }
              }
            }
          }
        }
      },
      orderBy: [
        { wilayahId: 'asc' },
        { name: 'asc' }
      ]
    });

    const ketersediaanGuru = [];
    for (const cabang of cabangs) {
      if (cabang.kelas.length === 0) continue;
      const missing = [];
      for (const sub of requiredSubjects) {
        let hasTeacherInAllClasses = true;
        for (const k of cabang.kelas) {
          const hasTeacher = k.guruMapelKelas.some(
            gmk => matchSubject(gmk.mataPelajaran?.name, sub)
          );
          if (!hasTeacher) {
            hasTeacherInAllClasses = false;
            break;
          }
        }
        if (!hasTeacherInAllClasses) {
          missing.push(sub);
        }
      }
      let status = 'hijau';
      if (missing.length === requiredSubjects.length) {
        status = 'merah';
      } else if (missing.length > 0) {
        status = 'kuning';
      }

      ketersediaanGuru.push({
        cabangId: cabang.id,
        cabangName: cabang.name,
        wilayahName: cabang.wilayah?.name || 'Pusat/Lainnya',
        missingSubjects: missing,
        status
      });
    }

    const activityWhere: any = {};
    if (cabangId) {
      activityWhere.cabangId = cabangId;
    } else if (wilayahId) {
      activityWhere.wilayahId = wilayahId;
    } else {
      if (user.scope === 'WILAYAH') activityWhere.wilayahId = user.wilayahId;
      else if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope)) activityWhere.cabangId = user.cabangId;
    }

    const recentLogs = await this.prisma.auditLog.findMany({
      take: 10,
      orderBy: { createdAt: 'desc' },
      where: activityWhere
    });

    const activities = recentLogs.map((log: any) => ({
      title: log.details,
      time: log.createdAt.toISOString(),
      author: log.actorName || 'Sistem'
    }));

    // Progres Cetak Rapor Muadalah untuk TA/Semester aktif (hanya relevan bagi divisi Formal)
    let raporCetakProgress: {
      tahunAjaran: string;
      semester: string;
      sudahCetak: number;
      total: number;
      percent: number;
    } | null = null;

    const pengaturanAkademik = await this.prisma.pengaturanAkademik.findFirst();
    let taAktif = pengaturanAkademik?.tahunAjaran || '';
    let semAktif = pengaturanAkademik?.semesterAktif || '';

    if (user.divisi === 'FORMAL' || user.divisi === 'ALL') {
      if (taAktif && semAktif) {

        let kelasWhereRapor: any = {};
        if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope) && user.cabangId) {
          kelasWhereRapor = {
            cabangId: user.cabangId,
            ...(user.scope === 'WALI_KELAS' && user.staffId ? { waliKelasId: user.staffId } : {}),
            ...(user.scope === 'GURU' && user.staffId ? { guruMapelKelas: { some: { staffId: user.staffId } } } : {})
          };
        } else if (user.scope === 'WILAYAH' && user.wilayahId) {
          kelasWhereRapor = { cabang: { wilayahId: user.wilayahId } };
        }

        const siswaFormalIds = await this.prisma.siswaFormal.findMany({
          where: { kelas: kelasWhereRapor },
          select: { studentId: true }
        });
        const totalRapor = siswaFormalIds.length;
        const sudahCetakCount = totalRapor === 0 ? 0 : await this.prisma.riwayatKelasFormal.count({
          where: {
            studentId: { in: siswaFormalIds.map(s => s.studentId) },
            tahunAjaran: taAktif,
            semester: semAktif,
            sudahCetak: true
          }
        });

        raporCetakProgress = {
          tahunAjaran: taAktif,
          semester: semAktif,
          sudahCetak: sudahCetakCount,
          total: totalRapor,
          percent: totalRapor > 0 ? Math.round((sudahCetakCount / totalRapor) * 100) : 0
        };
      }
    }

    // Kelengkapan Data Siswa
    const totalSantriWithFullData = await this.prisma.student.count({
      where: {
        ...studentWhere,
        biodata: {
          ...(studentWhere.biodata || {}),
          nik: { not: null },
          noKk: { not: null },
          nisn: { not: null },
          tempatLahir: { not: null },
          tanggalLahir: { not: null },
          namaAyah: { not: null }
        }
      }
    });

    const kelengkapanSiswa = {
      total: totalSantri,
      lengkap: totalSantriWithFullData,
      percent: totalSantri > 0 ? Math.round((totalSantriWithFullData / totalSantri) * 100) : 0
    };

    // Kelengkapan Data Guru
    const staffWhere: any = { statusPool: 'AKTIF_CABANG' };
    if (cabangWhere.id) staffWhere.cabangId = cabangWhere.id;
    else if (cabangWhere.wilayahId) staffWhere.wilayahId = cabangWhere.wilayahId;

    const totalGuru = await this.prisma.staff.count({ where: staffWhere });
    const totalGuruLengkap = await this.prisma.staff.count({
      where: {
        ...staffWhere,
        phone: { not: null },
        ktpUrl: { not: null }
      }
    });

    const kelengkapanGuru = {
      total: totalGuru,
      lengkap: totalGuruLengkap,
      percent: totalGuru > 0 ? Math.round((totalGuruLengkap / totalGuru) * 100) : 0
    };

    let kelengkapanEntities = [];
    const fullDataBiodataCondition = {
      nik: { not: null },
      noKk: { not: null },
      nisn: { not: null },
      tempatLahir: { not: null },
      tanggalLahir: { not: null },
      namaAyah: { not: null }
    };

    const guruLengkapCondition = {
      phone: { not: null },
      ktpUrl: { not: null }
    };

    if (user.scope === 'GLOBAL') {
      const wilayahs = await this.prisma.wilayah.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
      for (const w of wilayahs) {
        const total = await this.prisma.student.count({
          where: { ...studentWhere, wilayahId: w.id }
        });
        const lengkap = total === 0 ? 0 : await this.prisma.student.count({
          where: { ...studentWhere, wilayahId: w.id, biodata: { ...(studentWhere.biodata || {}), ...fullDataBiodataCondition } }
        });
        
        const totalGuru = await this.prisma.staff.count({
          where: { statusPool: 'AKTIF_CABANG', wilayahId: w.id }
        });
        const lengkapGuru = totalGuru === 0 ? 0 : await this.prisma.staff.count({
          where: { statusPool: 'AKTIF_CABANG', wilayahId: w.id, ...guruLengkapCondition }
        });

        kelengkapanEntities.push({
          id: w.id,
          name: w.name,
          type: 'wilayah',
          siswa: { total, lengkap, percent: total > 0 ? Math.round((lengkap / total) * 100) : 0 },
          guru: { total: totalGuru, lengkap: lengkapGuru, percent: totalGuru > 0 ? Math.round((lengkapGuru / totalGuru) * 100) : 0 }
        });
      }
    } else if (user.scope === 'WILAYAH') {
      const cabangs = await this.prisma.cabang.findMany({
        where: { wilayahId: user.wilayahId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' }
      });
      for (const c of cabangs) {
        const total = await this.prisma.student.count({
          where: { ...studentWhere, cabangId: c.id }
        });
        const lengkap = total === 0 ? 0 : await this.prisma.student.count({
          where: { ...studentWhere, cabangId: c.id, biodata: { ...(studentWhere.biodata || {}), ...fullDataBiodataCondition } }
        });

        const totalGuru = await this.prisma.staff.count({
          where: { statusPool: 'AKTIF_CABANG', cabangId: c.id }
        });
        const lengkapGuru = totalGuru === 0 ? 0 : await this.prisma.staff.count({
          where: { statusPool: 'AKTIF_CABANG', cabangId: c.id, ...guruLengkapCondition }
        });

        kelengkapanEntities.push({
          id: c.id,
          name: c.name,
          type: 'cabang',
          siswa: { total, lengkap, percent: total > 0 ? Math.round((lengkap / total) * 100) : 0 },
          guru: { total: totalGuru, lengkap: lengkapGuru, percent: totalGuru > 0 ? Math.round((lengkapGuru / totalGuru) * 100) : 0 }
        });
      }
    } else {
      const kelasList = await this.prisma.kelas.findMany({
        where: { cabangId: user.cabangId, isActive: true },
        orderBy: { name: 'asc' }
      });
      for (const k of kelasList) {
        const kelasCondition = {
          OR: [
            { siswaFormal: { kelasId: k.id } },
            ...(taAktif && semAktif ? [{ riwayatKelasFormal: { some: { kelasId: k.id, tahunAjaran: taAktif, semester: semAktif } } }] : [{ riwayatKelasFormal: { some: { kelasId: k.id } } }])
          ]
        };
        const total = await this.prisma.student.count({
          where: { 
            ...studentWhere, 
            ...kelasCondition
          }
        });
        const lengkap = total === 0 ? 0 : await this.prisma.student.count({
          where: { 
            ...studentWhere, 
            ...kelasCondition,
            biodata: { ...(studentWhere.biodata || {}), ...fullDataBiodataCondition }
          }
        });
        kelengkapanEntities.push({
          id: k.id,
          name: k.name,
          type: 'kelas',
          siswa: { total, lengkap, percent: total > 0 ? Math.round((lengkap / total) * 100) : 0 }
        });
      }

      const tanpaKelasCondition = {
        AND: [
          { OR: [{ siswaFormal: null }, { siswaFormal: { kelasId: null } }] },
          ...(taAktif && semAktif ? [{ riwayatKelasFormal: { none: { tahunAjaran: taAktif, semester: semAktif } } }] : [{ riwayatKelasFormal: { none: {} } }])
        ]
      };
      const totalBelum = await this.prisma.student.count({
        where: {
          ...studentWhere,
          ...tanpaKelasCondition
        }
      });
      if (totalBelum > 0) {
        const lengkapBelum = await this.prisma.student.count({
          where: {
            ...studentWhere,
            ...tanpaKelasCondition,
            biodata: { ...(studentWhere.biodata || {}), ...fullDataBiodataCondition }
          }
        });
        kelengkapanEntities.push({
          id: 'tanpa_kelas',
          name: 'Belum Masuk Kelas',
          type: 'tanpa_kelas',
          siswa: { total: totalBelum, lengkap: lengkapBelum, percent: Math.round((lengkapBelum / totalBelum) * 100) }
        });
      }
    }


    let rbacIdentity: any = {
      operatorName: user.operatorName || user.username,
      scope: user.scope,
      wilayahName: null,
      cabangName: null,
      ketuaCabangName: null,
      ketuaCabangPhone: null,
      ketuaMuadalahName: null,
      ketuaMuadalahPhone: null
    };

    if (user.scope === 'WILAYAH' && user.wilayahId) {
      const w = await this.prisma.wilayah.findUnique({ where: { id: user.wilayahId } });
      if (w) {
        rbacIdentity.wilayahName = (w as any).name;
        rbacIdentity.ketuaMuadalahName = (w as any).ketuaMuadalahName || null;
        rbacIdentity.ketuaMuadalahPhone = (w as any).ketuaMuadalahPhone || null;
      }
    }

    if (['CABANG', 'WALI_KELAS', 'GURU'].includes(user.scope) && user.cabangId) {
      const c = await this.prisma.cabang.findUnique({ 
        where: { id: user.cabangId },
        include: { wilayah: true }
      });
      if (c) {
        rbacIdentity.cabangName = c.name;
        rbacIdentity.wilayahName = c.wilayah?.name;
        
        if (c.ketuaCabangId) {
          const ketuaC = await this.prisma.staff.findUnique({ where: { id: c.ketuaCabangId } });
          if (ketuaC) {
            rbacIdentity.ketuaCabangName = ketuaC.name;
            rbacIdentity.ketuaCabangPhone = (ketuaC as any).phone || null;
          }
        }
        if (c.ketuaMuadalahId) {
          const ketuaM = await this.prisma.staff.findUnique({ where: { id: c.ketuaMuadalahId } });
          if (ketuaM) {
            rbacIdentity.ketuaMuadalahName = ketuaM.name;
            rbacIdentity.ketuaMuadalahPhone = (ketuaM as any).phone || null;
          }
        }
      }
    }

    return {
      totalSantri,
      totalSantriMuadalah: totalSantriFormal,
      totalSantriNonMuadalah: nonMuadalahCount,
      totalKelas,
      totalGuru,
      rbacIdentity,
      cabangMissingSubjectsCount: ketersediaanGuru.filter(k => k.status !== 'hijau').length,
      ketersediaanGuru,
      chartGrupDaimi,
      chartKelas: chartStatistikTambahan,
      activities,
      raporCetakProgress,
      kelengkapanSiswa,
      kelengkapanGuru,
      kelengkapanEntities
    };
  }

  async getKetersediaanGuruDetail(user: any) {
    const requiredSubjects = ['matematika', 'bahasa indonesia', 'bahasa inggris', 'ipa', 'pkn'];

    const cabangs = await this.prisma.cabang.findMany({
      where: user.scope === 'GLOBAL'
        ? { isActive: true }
        : user.scope === 'WILAYAH'
          ? { wilayahId: user.wilayahId, isActive: true }
          : { id: user.cabangId },
      include: {
        wilayah: { select: { id: true, name: true } },
        kelas: {
          where: { isActive: true },
          orderBy: { name: 'asc' },
          include: {
            guruMapelKelas: {
              include: {
                mataPelajaran: { select: { id: true, name: true } },
                staff: { select: { id: true, name: true } }
              }
            },
            siswaFormal: {
              where: { student: { isActive: true } },
              select: { id: true }
            }
          }
        }
      },
      orderBy: [{ wilayahId: 'asc' }, { name: 'asc' }]
    });

    const result = [];

    for (const cabang of cabangs) {
      if (cabang.kelas.length === 0) continue;
      const kelasDetail = [];

      for (const kelas of cabang.kelas) {
        const subjectCoverage = requiredSubjects.map(sub => {
          const assignment = kelas.guruMapelKelas.find(
            gmk => matchSubject(gmk.mataPelajaran?.name, sub)
          );
          return {
            mapel: sub,
            hasGuru: !!assignment,
            guruName: assignment?.staff?.name || null,
            guruId: assignment?.staff?.id || null,
          };
        });

        const missingCount = subjectCoverage.filter(s => !s.hasGuru).length;
        kelasDetail.push({
          kelasId: kelas.id,
          kelasName: kelas.name,
          tingkat: kelas.tingkat || null,
          subjectCoverage,
          missingCount,
          jumlahSiswa: kelas.siswaFormal.length,
          status: missingCount === 0 ? 'lengkap' : missingCount === requiredSubjects.length ? 'kosong' : 'sebagian'
        });
      }

      const totalMissing = kelasDetail.reduce((sum, k) => sum + k.missingCount, 0);
      const hasAnyCoverage = kelasDetail.some(k => k.missingCount < requiredSubjects.length);
      const isAllCovered = kelasDetail.length > 0 && kelasDetail.every(k => k.missingCount === 0);

      result.push({
        cabangId: cabang.id,
        cabangName: cabang.name,
        wilayahId: cabang.wilayah?.id || null,
        wilayahName: cabang.wilayah?.name || 'Pusat/Lainnya',
        totalKelas: cabang.kelas.length,
        totalMissingSlots: totalMissing,
        status: isAllCovered ? 'hijau' : hasAnyCoverage ? 'kuning' : 'merah',
        kelas: kelasDetail
      });
    }

    return result;
  }
}
