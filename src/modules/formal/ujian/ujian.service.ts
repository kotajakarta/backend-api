import {
  Injectable,
  Inject,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import crypto from 'crypto';
import path from 'path';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import {
  CreatePeriodeUjianDto,
  UpdatePeriodeUjianDto,
  CreateJadwalUjianDto,
  UpdateJadwalUjianDto,
  UpsertBapUjianDto,
  UpsertBapUjianHarianDto,
} from './dto/ujian.dto.js';
import {
  UjianScopeUser,
  UjianDashboardStats,
  BapDocumentCategory,
  normalizeTingkat,
  isTingkatMatch,
  buildUjianKelasWhereClause,
  validateImageMagicBytes,
  validateLampiranMagicBytes,
  validateBapDocumentMagicBytes,
  isValidBapDocumentCategory,
  validateBapSubmitRequirements,
  computeUjianDashboardHarianStats,
  normalizeJenisGrupDaimi,
  toDateKey,
  parseDateOnlyUtc,
  getMaxBapHarianDocuments,
  computeStudentKelengkapanPercent,
} from './ujian-helper.js';

const MAX_BAP_PHOTOS = 20;
const MAX_PHOTO_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_PHOTO_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
const MAX_BAP_DOCUMENTS_PER_CATEGORY = 5;
const MAX_BAP_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_BAP_DOCUMENT_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
const MAX_LAMPIRAN_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB
const ALLOWED_LAMPIRAN_EXTENSIONS = ['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.jpg', '.jpeg', '.png', '.webp'];
const ALLOWED_LAMPIRAN_KATEGORI = ['TATA_TERTIB', 'PANDUAN', 'FORMAT', 'UMUM'];

@Injectable()
export class UjianService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MinioService) private readonly minioService: MinioService,
  ) {}

  private assertGlobalOnly(user: UjianScopeUser): void {
    if (user?.scope !== 'GLOBAL') {
      throw new ForbiddenException(
        'Hanya Admin Pusat (Global) yang memiliki izin mengelola periode dan jadwal ujian.',
      );
    }
  }

  private assertCanWriteBap(user: UjianScopeUser): void {
    if (!user?.scope || user.scope === 'AUDITOR') {
      throw new ForbiddenException('Akun dengan mode hanya-baca tidak dapat mengubah BAP ujian.');
    }
    if (!['GLOBAL', 'WILAYAH', 'CABANG', 'WALI_KELAS'].includes(user.scope)) {
      throw new ForbiddenException('Scope akun Anda tidak memiliki izin mengisi BAP ujian.');
    }
  }

  private async assertKelasAccess(kelasId: string, user: UjianScopeUser) {
    const where = buildUjianKelasWhereClause(user, { kelasId });
    const kelas = await this.prisma.kelas.findFirst({
      where: where as any,
      include: {
        cabang: { select: { id: true, name: true, wilayahId: true } },
        lembagaMuadalah: { select: { id: true, name: true } },
      },
    });

    if (!kelas) {
      throw new ForbiddenException('Kelas tidak ditemukan atau berada di luar hak akses Anda.');
    }
    if (!kelas.cabangId) {
      throw new BadRequestException('Kelas belum terhubung ke cabang.');
    }
    return kelas;
  }

  private async assertCabangAccess(cabangId: string, user: UjianScopeUser) {
    if (!cabangId) {
      throw new BadRequestException('Parameter cabangId wajib diisi.');
    }
    const cabang = await this.prisma.cabang.findUnique({
      where: { id: cabangId },
      select: { id: true, name: true, wilayahId: true, wilayah: { select: { name: true } } },
    });
    if (!cabang) {
      throw new NotFoundException('Cabang tidak ditemukan.');
    }

    const scope = user?.scope;
    if (scope === 'GLOBAL' || scope === 'AUDITOR') {
      return cabang;
    }
    if (scope === 'WILAYAH') {
      if (!user.wilayahId || cabang.wilayahId !== user.wilayahId) {
        throw new ForbiddenException('Cabang berada di luar wilayah hak akses Anda.');
      }
      return cabang;
    }
    if (scope === 'CABANG' || scope === 'WALI_KELAS') {
      if (!user.cabangId || cabang.id !== user.cabangId) {
        throw new ForbiddenException('Cabang berada di luar hak akses Anda.');
      }
      return cabang;
    }
    throw new ForbiddenException('Scope akun Anda tidak memiliki izin mengakses cabang ini.');
  }

  // ── PERIODE UJIAN (CRUD: GLOBAL ONLY) ────────────────────────────────────

  async getPeriodes() {
    return this.prisma.periodeUjian.findMany({
      orderBy: [{ isActive: 'desc' }, { tanggalMulai: 'desc' }, { createdAt: 'desc' }],
      include: {
        _count: { select: { jadwalUjian: true, lampiranUjian: true } },
      },
    });
  }

  async createPeriode(dto: CreatePeriodeUjianDto, user: UjianScopeUser) {
    this.assertGlobalOnly(user);
    const mulai = new Date(dto.tanggalMulai);
    const selesai = new Date(dto.tanggalSelesai);
    if (Number.isNaN(mulai.getTime()) || Number.isNaN(selesai.getTime())) {
      throw new BadRequestException('Format tanggal mulai atau tanggal selesai tidak valid.');
    }
    if (selesai < mulai) {
      throw new BadRequestException('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
    }

    return this.prisma.periodeUjian.create({
      data: {
        nama: dto.nama.trim(),
        jenisUjian: dto.jenisUjian,
        tahunAjaran: dto.tahunAjaran.trim(),
        semester: dto.semester,
        tanggalMulai: mulai,
        tanggalSelesai: selesai,
        keterangan: dto.keterangan?.trim() || null,
        isActive: dto.isActive ?? true,
        createdById: user.id || null,
      },
    });
  }

  async updatePeriode(id: string, dto: UpdatePeriodeUjianDto, user: UjianScopeUser) {
    this.assertGlobalOnly(user);
    const existing = await this.prisma.periodeUjian.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Periode ujian tidak ditemukan.');

    const tanggalMulai = dto.tanggalMulai ? new Date(dto.tanggalMulai) : existing.tanggalMulai;
    const tanggalSelesai = dto.tanggalSelesai ? new Date(dto.tanggalSelesai) : existing.tanggalSelesai;
    if (Number.isNaN(tanggalMulai.getTime()) || Number.isNaN(tanggalSelesai.getTime())) {
      throw new BadRequestException('Format tanggal tidak valid.');
    }
    if (tanggalSelesai < tanggalMulai) {
      throw new BadRequestException('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
    }

    return this.prisma.periodeUjian.update({
      where: { id },
      data: {
        ...(dto.nama !== undefined ? { nama: dto.nama.trim() } : {}),
        ...(dto.jenisUjian !== undefined ? { jenisUjian: dto.jenisUjian } : {}),
        ...(dto.tahunAjaran !== undefined ? { tahunAjaran: dto.tahunAjaran.trim() } : {}),
        ...(dto.semester !== undefined ? { semester: dto.semester } : {}),
        ...(dto.tanggalMulai !== undefined ? { tanggalMulai } : {}),
        ...(dto.tanggalSelesai !== undefined ? { tanggalSelesai } : {}),
        ...(dto.keterangan !== undefined ? { keterangan: dto.keterangan?.trim() || null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async deletePeriode(id: string, user: UjianScopeUser) {
    this.assertGlobalOnly(user);
    const existing = await this.prisma.periodeUjian.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Periode ujian tidak ditemukan.');

    await this.prisma.periodeUjian.delete({ where: { id } });
    return { success: true, message: 'Periode ujian berhasil dihapus.' };
  }

  // ── JADWAL UJIAN (READ: ALL, MUTATION: GLOBAL ONLY) ──────────────────────

  async getJadwals(query: { periodeId?: string; tingkat?: string }) {
    const where: Record<string, unknown> = {};
    if (query.periodeId) where.periodeId = query.periodeId;
    if (query.tingkat?.trim()) {
      const normalized = normalizeTingkat(query.tingkat);
      where.tingkat = normalized === 'SEMUA' ? 'SEMUA' : { in: [normalized, 'SEMUA'] };
    }

    return this.prisma.jadwalUjian.findMany({
      where,
      orderBy: [{ tanggal: 'asc' }, { jamMulai: 'asc' }, { tingkat: 'asc' }],
      include: {
        mataPelajaran: { select: { id: true, name: true, kodeMapel: true } },
        periode: { select: { id: true, nama: true, jenisUjian: true, tahunAjaran: true, semester: true } },
        _count: { select: { bapUjian: true } },
      },
    });
  }

  async createJadwal(dto: CreateJadwalUjianDto, user: UjianScopeUser) {
    this.assertGlobalOnly(user);
    const periode = await this.prisma.periodeUjian.findUnique({ where: { id: dto.periodeId } });
    if (!periode) throw new NotFoundException('Periode ujian tidak ditemukan.');

    const mapel = await this.prisma.mataPelajaran.findUnique({ where: { id: dto.mataPelajaranId } });
    if (!mapel) throw new NotFoundException('Mata pelajaran tidak ditemukan.');

    const tanggal = new Date(dto.tanggal);
    if (Number.isNaN(tanggal.getTime())) {
      throw new BadRequestException('Format tanggal jadwal tidak valid.');
    }

    return this.prisma.jadwalUjian.create({
      data: {
        periodeId: dto.periodeId,
        tingkat: normalizeTingkat(dto.tingkat),
        mataPelajaranId: dto.mataPelajaranId,
        tanggal,
        jamMulai: dto.jamMulai.trim(),
        jamSelesai: dto.jamSelesai.trim(),
        keterangan: dto.keterangan?.trim() || null,
        jenisGrupDaimi: normalizeJenisGrupDaimi(dto.jenisGrupDaimi),
      },
      include: {
        mataPelajaran: { select: { id: true, name: true, kodeMapel: true } },
      },
    });
  }

  async updateJadwal(id: string, dto: UpdateJadwalUjianDto, user: UjianScopeUser) {
    this.assertGlobalOnly(user);
    const existing = await this.prisma.jadwalUjian.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Jadwal ujian tidak ditemukan.');

    let tanggal = existing.tanggal;
    if (dto.tanggal !== undefined) {
      tanggal = new Date(dto.tanggal);
      if (Number.isNaN(tanggal.getTime())) {
        throw new BadRequestException('Format tanggal jadwal tidak valid.');
      }
    }

    return this.prisma.jadwalUjian.update({
      where: { id },
      data: {
        ...(dto.tingkat !== undefined ? { tingkat: normalizeTingkat(dto.tingkat) } : {}),
        ...(dto.mataPelajaranId !== undefined ? { mataPelajaranId: dto.mataPelajaranId } : {}),
        ...(dto.tanggal !== undefined ? { tanggal } : {}),
        ...(dto.jamMulai !== undefined ? { jamMulai: dto.jamMulai.trim() } : {}),
        ...(dto.jamSelesai !== undefined ? { jamSelesai: dto.jamSelesai.trim() } : {}),
        ...(dto.keterangan !== undefined ? { keterangan: dto.keterangan?.trim() || null } : {}),
        ...(dto.jenisGrupDaimi !== undefined
          ? { jenisGrupDaimi: normalizeJenisGrupDaimi(dto.jenisGrupDaimi) }
          : {}),
      },
      include: {
        mataPelajaran: { select: { id: true, name: true, kodeMapel: true } },
      },
    });
  }

  async deleteJadwal(id: string, user: UjianScopeUser) {
    this.assertGlobalOnly(user);
    const existing = await this.prisma.jadwalUjian.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Jadwal ujian tidak ditemukan.');

    await this.prisma.jadwalUjian.delete({ where: { id } });
    return { success: true, message: 'Jadwal ujian berhasil dihapus.' };
  }

  // ── DASHBOARD PELAKSANAAN UJIAN ──────────────────────────────────────────

  async getDashboard(
    query: { periodeId?: string; wilayahId?: string; cabangId?: string; kelasId?: string },
    user: UjianScopeUser,
  ): Promise<UjianDashboardStats> {
    if (!query.periodeId) {
      return computeUjianDashboardHarianStats([], [], []);
    }

    const kelasWhere = buildUjianKelasWhereClause(user, {
      wilayahId: query.wilayahId,
      cabangId: query.cabangId,
      kelasId: query.kelasId,
    });

    const [jadwals, kelasList] = await Promise.all([
      this.prisma.jadwalUjian.findMany({
        where: { periodeId: query.periodeId },
        select: { id: true, tingkat: true, tanggal: true },
      }),
      this.prisma.kelas.findMany({
        where: kelasWhere as any,
        select: {
          id: true,
          name: true,
          tingkat: true,
          cabangId: true,
          cabang: { select: { name: true } },
        },
      }),
    ]);

    const cabangIds = Array.from(
      new Set(kelasList.map((k) => k.cabangId).filter((id): id is string => Boolean(id))),
    );

    const baps =
      jadwals.length > 0 && cabangIds.length > 0
        ? await this.prisma.bapUjianHarian.findMany({
            where: {
              periodeId: query.periodeId,
              cabangId: { in: cabangIds },
            },
            select: {
              cabangId: true,
              tanggal: true,
              status: true,
              absensi: {
                where: query.kelasId
                  ? { student: { siswaFormal: { kelasId: query.kelasId } } }
                  : undefined,
                select: { status: true },
              },
            },
          })
        : [];

    return computeUjianDashboardHarianStats(
      jadwals,
      kelasList.map((k) => ({
        id: k.id,
        name: k.name,
        tingkat: k.tingkat,
        cabangId: k.cabangId,
        cabangName: k.cabang?.name || null,
      })),
      baps,
    );
  }

  // ── BAP UJIAN (ABSENSI + FOTO + BERITA ACARA) ────────────────────────────

  async getBapSlots(
    query: { periodeId?: string; wilayahId?: string; cabangId?: string; kelasId?: string; tingkat?: string },
    user: UjianScopeUser,
  ) {
    if (!query.periodeId) return [];

    const kelasWhere = buildUjianKelasWhereClause(user, {
      wilayahId: query.wilayahId,
      cabangId: query.cabangId,
      kelasId: query.kelasId,
    });

    const jadwalWhere: Record<string, unknown> = { periodeId: query.periodeId };
    if (query.tingkat?.trim()) {
      const normalized = normalizeTingkat(query.tingkat);
      jadwalWhere.tingkat = normalized === 'SEMUA' ? 'SEMUA' : { in: [normalized, 'SEMUA'] };
    }

    const [jadwals, kelasList] = await Promise.all([
      this.prisma.jadwalUjian.findMany({
        where: jadwalWhere,
        orderBy: [{ tanggal: 'asc' }, { jamMulai: 'asc' }],
        include: {
          mataPelajaran: { select: { id: true, name: true, kodeMapel: true } },
        },
      }),
      this.prisma.kelas.findMany({
        where: kelasWhere as any,
        orderBy: [{ tingkat: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          tingkat: true,
          cabangId: true,
          cabang: { select: { id: true, name: true } },
          _count: { select: { siswaFormal: true } },
        },
      }),
    ]);

    const jadwalIds = jadwals.map((j) => j.id);
    const kelasIds = kelasList.map((k) => k.id);

    const baps =
      jadwalIds.length > 0 && kelasIds.length > 0
        ? await this.prisma.bapUjian.findMany({
            where: {
              jadwalUjianId: { in: jadwalIds },
              kelasId: { in: kelasIds },
            },
            include: {
              absensi: { select: { status: true } },
            },
          })
        : [];

    const bapMap = new Map(baps.map((b) => [`${b.jadwalUjianId}::${b.kelasId}`, b]));

    const slots: Array<{
      jadwalUjianId: string;
      kelasId: string;
      bapId: string | null;
      tanggal: Date;
      jamMulai: string;
      jamSelesai: string;
      tingkat: string;
      mapelName: string;
      kelasName: string;
      cabangId: string | null;
      cabangName: string;
      totalSiswa: number;
      status: 'BELUM_DIISI' | 'DRAFT' | 'SUBMITTED';
      namaPengawas: string | null;
      fotoCount: number;
      bapFileCount: number;
      absensiFileCount: number;
      hadir: number;
      sakit: number;
      izin: number;
      alpa: number;
      submittedAt: Date | null;
    }> = [];

    for (const j of jadwals) {
      const jTingkat = normalizeTingkat(j.tingkat);
      for (const k of kelasList) {
        if (!isTingkatMatch(jTingkat, k.tingkat || k.name)) continue;

        const bap = bapMap.get(`${j.id}::${k.id}`);
        let hadir = 0;
        let sakit = 0;
        let izin = 0;
        let alpa = 0;
        if (bap) {
          for (const a of bap.absensi) {
            if (a.status === 'HADIR') hadir++;
            else if (a.status === 'SAKIT') sakit++;
            else if (a.status === 'IZIN') izin++;
            else if (a.status === 'ALPA') alpa++;
          }
        }

        slots.push({
          jadwalUjianId: j.id,
          kelasId: k.id,
          bapId: bap?.id || null,
          tanggal: j.tanggal,
          jamMulai: j.jamMulai,
          jamSelesai: j.jamSelesai,
          tingkat: jTingkat,
          mapelName: j.mataPelajaran.name,
          kelasName: k.name,
          cabangId: k.cabangId,
          cabangName: k.cabang?.name || '-',
          totalSiswa: k._count.siswaFormal,
          status: bap ? (bap.status === 'SUBMITTED' ? 'SUBMITTED' : 'DRAFT') : 'BELUM_DIISI',
          namaPengawas: bap?.namaPengawas || null,
          fotoCount: bap?.fotoUrls?.length || 0,
          bapFileCount: bap?.bapFileUrls?.length || 0,
          absensiFileCount: bap?.absensiFileUrls?.length || 0,
          hadir,
          sakit,
          izin,
          alpa,
          submittedAt: bap?.submittedAt || null,
        });
      }
    }

    return slots;
  }

  async getBapDetail(jadwalUjianId: string, kelasId: string, user: UjianScopeUser) {
    if (!jadwalUjianId || !kelasId) {
      throw new BadRequestException('Parameter jadwalUjianId dan kelasId wajib diisi.');
    }

    const [kelas, jadwal] = await Promise.all([
      this.assertKelasAccess(kelasId, user),
      this.prisma.jadwalUjian.findUnique({
        where: { id: jadwalUjianId },
        include: {
          mataPelajaran: { select: { id: true, name: true, kodeMapel: true } },
          periode: { select: { id: true, nama: true, jenisUjian: true, tahunAjaran: true, semester: true } },
        },
      }),
    ]);

    if (!jadwal) {
      throw new NotFoundException('Jadwal ujian tidak ditemukan.');
    }

    const [students, bap] = await Promise.all([
      this.prisma.student.findMany({
        where: {
          siswaFormal: { kelasId },
          statusPool: { not: 'TERSEDIA' },
        },
        orderBy: { biodata: { fullName: 'asc' } },
        select: {
          id: true,
          biodata: { select: { fullName: true, nisn: true } },
          siswaFormal: { select: { nisn: true, nis: true } },
        },
      }),
      this.prisma.bapUjian.findUnique({
        where: { jadwalUjianId_kelasId: { jadwalUjianId, kelasId } },
        include: { absensi: true },
      }),
    ]);

    const absensiMap = new Map((bap?.absensi || []).map((a) => [a.studentId, a]));

    return {
      bap: bap
        ? {
            id: bap.id,
            jadwalUjianId: bap.jadwalUjianId,
            kelasId: bap.kelasId,
            cabangId: bap.cabangId,
            namaPengawas: bap.namaPengawas || '',
            waktuMulaiAktual: bap.waktuMulaiAktual || jadwal.jamMulai,
            waktuSelesaiAktual: bap.waktuSelesaiAktual || jadwal.jamSelesai,
            catatanKejadian: bap.catatanKejadian || '',
            fotoUrls: bap.fotoUrls || [],
            bapFileUrls: bap.bapFileUrls || [],
            absensiFileUrls: bap.absensiFileUrls || [],
            status: bap.status,
            submittedAt: bap.submittedAt,
          }
        : {
            id: null,
            jadwalUjianId,
            kelasId,
            cabangId: kelas.cabangId,
            namaPengawas: '',
            waktuMulaiAktual: jadwal.jamMulai,
            waktuSelesaiAktual: jadwal.jamSelesai,
            catatanKejadian: '',
            fotoUrls: [],
            bapFileUrls: [],
            absensiFileUrls: [],
            status: 'DRAFT',
            submittedAt: null,
          },
      jadwal,
      kelas: {
        id: kelas.id,
        name: kelas.name,
        tingkat: kelas.tingkat,
        cabangName: kelas.cabang?.name || '-',
        lembagaName: kelas.lembagaMuadalah?.name || '-',
      },
      students: students.map((s) => {
        const rec = absensiMap.get(s.id);
        return {
          studentId: s.id,
          fullName: s.biodata?.fullName || 'Siswa',
          nisn: s.siswaFormal?.nisn || s.biodata?.nisn || '-',
          status: rec?.status || 'HADIR',
          keterangan: rec?.keterangan || '',
        };
      }),
    };
  }

  async upsertBap(dto: UpsertBapUjianDto, user: UjianScopeUser) {
    this.assertCanWriteBap(user);
    const kelas = await this.assertKelasAccess(dto.kelasId, user);

    const jadwal = await this.prisma.jadwalUjian.findUnique({
      where: { id: dto.jadwalUjianId },
      include: { periode: { select: { isActive: true } } },
    });
    if (!jadwal) {
      throw new NotFoundException('Jadwal ujian tidak ditemukan.');
    }
    if (!jadwal.periode?.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Riwayat/Arsip) sehingga BAP tidak dapat diubah.',
      );
    }

    // Validasi semua studentId berasal dari kelas ini (anti-IDOR absensi)
    const absensiItems = dto.absensi || [];
    if (absensiItems.length > 0) {
      const kelasStudents = await this.prisma.student.findMany({
        where: { siswaFormal: { kelasId: dto.kelasId } },
        select: { id: true },
      });
      const validIds = new Set(kelasStudents.map((s) => s.id));
      const invalidStudent = absensiItems.find((a) => !validIds.has(a.studentId));
      if (invalidStudent) {
        throw new BadRequestException('Terdapat data siswa yang tidak terdaftar pada kelas ini.');
      }
    }

    const nextStatus = dto.status === 'SUBMITTED' ? 'SUBMITTED' : 'DRAFT';

    if (nextStatus === 'SUBMITTED') {
      const existingBap = await this.prisma.bapUjian.findUnique({
        where: {
          jadwalUjianId_kelasId: {
            jadwalUjianId: dto.jadwalUjianId,
            kelasId: dto.kelasId,
          },
        },
        select: { bapFileUrls: true, absensiFileUrls: true },
      });
      const submitErr = validateBapSubmitRequirements(
        existingBap?.bapFileUrls,
        existingBap?.absensiFileUrls,
      );
      if (submitErr) {
        throw new BadRequestException(submitErr);
      }
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const bap = await tx.bapUjian.upsert({
        where: {
          jadwalUjianId_kelasId: {
            jadwalUjianId: dto.jadwalUjianId,
            kelasId: dto.kelasId,
          },
        },
        create: {
          jadwalUjianId: dto.jadwalUjianId,
          kelasId: dto.kelasId,
          cabangId: kelas.cabangId!,
          namaPengawas: dto.namaPengawas?.trim() || null,
          waktuMulaiAktual: dto.waktuMulaiAktual?.trim() || null,
          waktuSelesaiAktual: dto.waktuSelesaiAktual?.trim() || null,
          catatanKejadian: dto.catatanKejadian?.trim() || null,
          status: nextStatus,
          submittedAt: nextStatus === 'SUBMITTED' ? new Date() : null,
          submittedById: nextStatus === 'SUBMITTED' ? user.id || null : null,
        },
        update: {
          ...(dto.namaPengawas !== undefined ? { namaPengawas: dto.namaPengawas?.trim() || null } : {}),
          ...(dto.waktuMulaiAktual !== undefined ? { waktuMulaiAktual: dto.waktuMulaiAktual?.trim() || null } : {}),
          ...(dto.waktuSelesaiAktual !== undefined ? { waktuSelesaiAktual: dto.waktuSelesaiAktual?.trim() || null } : {}),
          ...(dto.catatanKejadian !== undefined ? { catatanKejadian: dto.catatanKejadian?.trim() || null } : {}),
          status: nextStatus,
          ...(nextStatus === 'SUBMITTED'
            ? { submittedAt: new Date(), submittedById: user.id || null }
            : {}),
        },
      });

      if (absensiItems.length > 0) {
        for (const item of absensiItems) {
          await tx.absensiUjian.upsert({
            where: {
              bapUjianId_studentId: {
                bapUjianId: bap.id,
                studentId: item.studentId,
              },
            },
            create: {
              bapUjianId: bap.id,
              studentId: item.studentId,
              status: item.status,
              keterangan: item.keterangan?.trim() || null,
            },
            update: {
              status: item.status,
              keterangan: item.keterangan?.trim() || null,
            },
          });
        }
      }

      return bap;
    });

    return {
      success: true,
      message:
        nextStatus === 'SUBMITTED'
          ? 'BAP ujian berhasil disubmit.'
          : 'Draft BAP ujian berhasil disimpan.',
      data: saved,
    };
  }

  async uploadBapPhoto(bapId: string, file: any, user: UjianScopeUser) {
    this.assertCanWriteBap(user);
    if (!file || !file.buffer) {
      throw new BadRequestException('File foto dokumentasi wajib diunggah.');
    }
    if (file.size > MAX_PHOTO_SIZE_BYTES) {
      throw new BadRequestException('Ukuran foto maksimal 5 MB.');
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_PHOTO_EXTENSIONS.includes(ext)) {
      throw new BadRequestException('Format foto harus berupa JPG, JPEG, PNG, atau WEBP.');
    }
    if (!validateImageMagicBytes(file.buffer, file.mimetype)) {
      throw new BadRequestException('Isi file tidak valid atau tidak sesuai format gambar.');
    }

    const bap = await this.prisma.bapUjian.findUnique({
      where: { id: bapId },
      include: { jadwalUjian: { include: { periode: { select: { isActive: true } } } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian tidak ditemukan.');
    if (!bap.jadwalUjian?.periode?.isActive) {
      throw new ForbiddenException('Periode ujian ini sudah ditutup (Arsip) sehingga foto tidak dapat diubah.');
    }
    await this.assertKelasAccess(bap.kelasId, user);

    if ((bap.fotoUrls || []).length >= MAX_BAP_PHOTOS) {
      throw new BadRequestException(`Maksimal ${MAX_BAP_PHOTOS} foto dokumentasi per BAP.`);
    }

    const randomName = `bap_${crypto.randomBytes(16).toString('hex')}${ext}`;
    const objectKey = `ujian-bap/${randomName}`;
    await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);

    const photoUrl = `/api/v1/formal/ujian/bap/photo/${randomName}`;
    const updated = await this.prisma.bapUjian.update({
      where: { id: bapId },
      data: {
        fotoUrls: [...(bap.fotoUrls || []), photoUrl],
      },
    });

    return {
      success: true,
      photoUrl,
      fotoUrls: updated.fotoUrls,
    };
  }

  async uploadBapPhotos(bapId: string, files: any[], user: UjianScopeUser) {
    this.assertCanWriteBap(user);
    if (!Array.isArray(files) || files.length === 0) {
      throw new BadRequestException('Minimal 1 file foto dokumentasi wajib diunggah.');
    }

    const bap = await this.prisma.bapUjian.findUnique({
      where: { id: bapId },
      include: { jadwalUjian: { include: { periode: { select: { isActive: true } } } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian tidak ditemukan.');
    if (!bap.jadwalUjian?.periode?.isActive) {
      throw new ForbiddenException('Periode ujian ini sudah ditutup (Arsip) sehingga foto tidak dapat diubah.');
    }
    await this.assertKelasAccess(bap.kelasId, user);

    const currentUrls = bap.fotoUrls || [];
    if (currentUrls.length + files.length > MAX_BAP_PHOTOS) {
      throw new BadRequestException(
        `Maksimal ${MAX_BAP_PHOTOS} foto dokumentasi per BAP (sisa kuota: ${Math.max(0, MAX_BAP_PHOTOS - currentUrls.length)}).`,
      );
    }

    // Validasi seluruh file sebelum upload ke MinIO
    const validated: Array<{ file: any; ext: string }> = [];
    for (const file of files) {
      if (!file || !file.buffer) {
        throw new BadRequestException('Salah satu file foto tidak valid.');
      }
      if (file.size > MAX_PHOTO_SIZE_BYTES) {
        throw new BadRequestException(`Ukuran file "${file.originalname}" melebihi batas 5 MB.`);
      }
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!ALLOWED_PHOTO_EXTENSIONS.includes(ext)) {
        throw new BadRequestException(
          `Format file "${file.originalname}" harus JPG, JPEG, PNG, atau WEBP.`,
        );
      }
      if (!validateImageMagicBytes(file.buffer, file.mimetype)) {
        throw new BadRequestException(
          `Isi file "${file.originalname}" tidak valid atau tidak sesuai format gambar.`,
        );
      }
      validated.push({ file, ext });
    }

    const uploadedUrls: string[] = [];
    for (const { file, ext } of validated) {
      const randomName = `bap_${crypto.randomBytes(16).toString('hex')}${ext}`;
      const objectKey = `ujian-bap/${randomName}`;
      await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);
      uploadedUrls.push(`/api/v1/formal/ujian/bap/photo/${randomName}`);
    }

    const updated = await this.prisma.bapUjian.update({
      where: { id: bapId },
      data: {
        fotoUrls: [...currentUrls, ...uploadedUrls],
      },
    });

    return {
      success: true,
      uploadedCount: uploadedUrls.length,
      fotoUrls: updated.fotoUrls,
    };
  }

  async deleteBapPhoto(bapId: string, photoUrl: string, user: UjianScopeUser) {
    this.assertCanWriteBap(user);
    const bap = await this.prisma.bapUjian.findUnique({
      where: { id: bapId },
      include: { jadwalUjian: { include: { periode: { select: { isActive: true } } } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian tidak ditemukan.');
    if (!bap.jadwalUjian?.periode?.isActive) {
      throw new ForbiddenException('Periode ujian ini sudah ditutup (Arsip) sehingga foto tidak dapat diubah.');
    }
    await this.assertKelasAccess(bap.kelasId, user);

    const currentUrls = bap.fotoUrls || [];
    if (!currentUrls.includes(photoUrl)) {
      throw new NotFoundException('Foto tidak ditemukan pada BAP ini.');
    }

    const safeFilename = path.basename(photoUrl);
    try {
      await this.minioService.deleteObject(`ujian-bap/${safeFilename}`);
    } catch {
      // Tetap lanjut hapus referensi di DB jika objek sudah tidak ada di storage
    }

    const nextUrls = currentUrls.filter((u) => u !== photoUrl);
    await this.prisma.bapUjian.update({
      where: { id: bapId },
      data: { fotoUrls: nextUrls },
    });

    return { success: true, fotoUrls: nextUrls };
  }

  async uploadBapDocuments(
    bapId: string,
    categoryRaw: string,
    files: any[],
    user: UjianScopeUser,
  ) {
    this.assertCanWriteBap(user);
    if (!isValidBapDocumentCategory(categoryRaw)) {
      throw new BadRequestException('Kategori dokumen tidak valid (gunakan "bap" atau "absensi").');
    }
    const category: BapDocumentCategory = categoryRaw;

    if (!Array.isArray(files) || files.length === 0) {
      throw new BadRequestException('Minimal 1 file dokumen wajib diunggah.');
    }

    const bap = await this.prisma.bapUjian.findUnique({
      where: { id: bapId },
      include: { jadwalUjian: { include: { periode: { select: { isActive: true } } } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian tidak ditemukan.');
    if (!bap.jadwalUjian?.periode?.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Arsip) sehingga dokumen tidak dapat diubah.',
      );
    }
    await this.assertKelasAccess(bap.kelasId, user);

    const currentUrls = category === 'bap' ? bap.bapFileUrls || [] : bap.absensiFileUrls || [];
    if (currentUrls.length + files.length > MAX_BAP_DOCUMENTS_PER_CATEGORY) {
      throw new BadRequestException(
        `Maksimal ${MAX_BAP_DOCUMENTS_PER_CATEGORY} file per kategori (sisa kuota: ${Math.max(0, MAX_BAP_DOCUMENTS_PER_CATEGORY - currentUrls.length)}).`,
      );
    }

    const validated: Array<{ file: any; ext: string }> = [];
    for (const file of files) {
      if (!file || !file.buffer) {
        throw new BadRequestException('Salah satu file dokumen tidak valid.');
      }
      if (file.size > MAX_BAP_DOCUMENT_SIZE_BYTES) {
        throw new BadRequestException(`Ukuran file "${file.originalname}" melebihi batas 10 MB.`);
      }
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!ALLOWED_BAP_DOCUMENT_EXTENSIONS.includes(ext)) {
        throw new BadRequestException(
          `Format file "${file.originalname}" harus PDF, JPG, JPEG, PNG, atau WEBP.`,
        );
      }
      if (!validateBapDocumentMagicBytes(file.buffer, ext, file.mimetype)) {
        throw new BadRequestException(
          `Isi file "${file.originalname}" tidak valid atau tidak sesuai format PDF/gambar.`,
        );
      }
      validated.push({ file, ext });
    }

    const prefix = category === 'bap' ? 'bapdoc' : 'absensidoc';
    const uploadedUrls: string[] = [];
    for (const { file, ext } of validated) {
      const randomName = `${prefix}_${crypto.randomBytes(16).toString('hex')}${ext}`;
      const objectKey = `ujian-bap/${randomName}`;
      await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);
      uploadedUrls.push(`/api/v1/formal/ujian/bap/photo/${randomName}`);
    }

    const nextUrls = [...currentUrls, ...uploadedUrls];
    const updated = await this.prisma.bapUjian.update({
      where: { id: bapId },
      data: category === 'bap' ? { bapFileUrls: nextUrls } : { absensiFileUrls: nextUrls },
    });

    return {
      success: true,
      category,
      uploadedCount: uploadedUrls.length,
      bapFileUrls: updated.bapFileUrls,
      absensiFileUrls: updated.absensiFileUrls,
    };
  }

  async deleteBapDocument(
    bapId: string,
    categoryRaw: string,
    fileUrl: string,
    user: UjianScopeUser,
  ) {
    this.assertCanWriteBap(user);
    if (!isValidBapDocumentCategory(categoryRaw)) {
      throw new BadRequestException('Kategori dokumen tidak valid (gunakan "bap" atau "absensi").');
    }
    const category: BapDocumentCategory = categoryRaw;

    const bap = await this.prisma.bapUjian.findUnique({
      where: { id: bapId },
      include: { jadwalUjian: { include: { periode: { select: { isActive: true } } } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian tidak ditemukan.');
    if (!bap.jadwalUjian?.periode?.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Arsip) sehingga dokumen tidak dapat diubah.',
      );
    }
    await this.assertKelasAccess(bap.kelasId, user);

    const currentUrls = category === 'bap' ? bap.bapFileUrls || [] : bap.absensiFileUrls || [];
    if (!currentUrls.includes(fileUrl)) {
      throw new NotFoundException('Dokumen tidak ditemukan pada BAP ini.');
    }

    const safeFilename = path.basename(fileUrl);
    try {
      await this.minioService.deleteObject(`ujian-bap/${safeFilename}`);
    } catch {
      // Tetap lanjut hapus referensi di DB jika objek sudah tidak ada di storage
    }

    const nextUrls = currentUrls.filter((u) => u !== fileUrl);
    const updated = await this.prisma.bapUjian.update({
      where: { id: bapId },
      data: category === 'bap' ? { bapFileUrls: nextUrls } : { absensiFileUrls: nextUrls },
    });

    return {
      success: true,
      category,
      bapFileUrls: updated.bapFileUrls,
      absensiFileUrls: updated.absensiFileUrls,
    };
  }

  // ── BAP UJIAN HARIAN (PER HARI × CABANG, ABSENSI PER MAPEL × SISWA) ──────

  async getBapHarianSlots(
    query: { periodeId?: string; wilayahId?: string; cabangId?: string; kelasId?: string },
    user: UjianScopeUser,
  ) {
    if (!query.periodeId) return [];

    const kelasWhere = buildUjianKelasWhereClause(user, {
      wilayahId: query.wilayahId,
      cabangId: query.cabangId,
      kelasId: query.kelasId,
    });

    const [jadwals, kelasList] = await Promise.all([
      this.prisma.jadwalUjian.findMany({
        where: { periodeId: query.periodeId },
        orderBy: [{ tanggal: 'asc' }, { jamMulai: 'asc' }, { tingkat: 'asc' }],
        include: {
          mataPelajaran: { select: { id: true, name: true, kodeMapel: true } },
        },
      }),
      this.prisma.kelas.findMany({
        where: kelasWhere as any,
        orderBy: [{ tingkat: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          tingkat: true,
          cabangId: true,
          cabang: { select: { id: true, name: true } },
          _count: { select: { siswaFormal: true } },
        },
      }),
    ]);

    type SlotAcc = {
      dateKey: string;
      cabangId: string;
      cabangName: string;
      jadwalIds: Set<string>;
      mapelNames: Set<string>;
      kelasMap: Map<string, number>;
    };

    const slotAccMap = new Map<string, SlotAcc>();

    for (const j of jadwals) {
      const dateKey = toDateKey(j.tanggal);
      const jTingkat = normalizeTingkat(j.tingkat);
      if (!dateKey || !jTingkat) continue;

      for (const k of kelasList) {
        if (!k.cabangId) continue;
        if (!isTingkatMatch(jTingkat, k.tingkat || k.name)) continue;

        const key = `${dateKey}::${k.cabangId}`;
        if (!slotAccMap.has(key)) {
          slotAccMap.set(key, {
            dateKey,
            cabangId: k.cabangId,
            cabangName: k.cabang?.name || '-',
            jadwalIds: new Set<string>(),
            mapelNames: new Set<string>(),
            kelasMap: new Map<string, number>(),
          });
        }
        const acc = slotAccMap.get(key)!;
        acc.jadwalIds.add(j.id);
        acc.mapelNames.add(j.mataPelajaran.name);
        if (!acc.kelasMap.has(k.id)) {
          acc.kelasMap.set(k.id, k._count.siswaFormal);
        }
      }
    }

    if (slotAccMap.size === 0) return [];

    const cabangIds = Array.from(new Set(Array.from(slotAccMap.values()).map((s) => s.cabangId)));
    const baps = await this.prisma.bapUjianHarian.findMany({
      where: {
        periodeId: query.periodeId,
        cabangId: { in: cabangIds },
      },
      include: {
        absensi: { select: { status: true } },
      },
    });

    const bapMap = new Map<string, (typeof baps)[number]>();
    for (const b of baps) {
      const dk = toDateKey(b.tanggal);
      if (dk) bapMap.set(`${dk}::${b.cabangId}`, b);
    }

    const slots = Array.from(slotAccMap.entries()).map(([key, acc]) => {
      const bap = bapMap.get(key);
      let hadir = 0;
      let sakit = 0;
      let izin = 0;
      let alpa = 0;
      if (bap) {
        for (const a of bap.absensi) {
          if (a.status === 'HADIR') hadir++;
          else if (a.status === 'SAKIT') sakit++;
          else if (a.status === 'IZIN') izin++;
          else if (a.status === 'ALPA') alpa++;
        }
      }

      let totalSiswa = 0;
      for (const count of acc.kelasMap.values()) {
        totalSiswa += count;
      }

      return {
        periodeId: query.periodeId!,
        cabangId: acc.cabangId,
        cabangName: acc.cabangName,
        tanggal: acc.dateKey,
        bapHarianId: bap?.id || null,
        mapelCount: acc.jadwalIds.size,
        mapelNames: Array.from(acc.mapelNames),
        kelasCount: acc.kelasMap.size,
        totalSiswa,
        status: (bap
          ? bap.status === 'SUBMITTED'
            ? 'SUBMITTED'
            : 'DRAFT'
          : 'BELUM_DIISI') as 'BELUM_DIISI' | 'DRAFT' | 'SUBMITTED',
        namaPengawas: bap?.namaPengawas || null,
        fotoCount: bap?.fotoUrls?.length || 0,
        bapFileCount: bap?.bapFileUrls?.length || 0,
        absensiFileCount: bap?.absensiFileUrls?.length || 0,
        hadir,
        sakit,
        izin,
        alpa,
        submittedAt: bap?.submittedAt || null,
      };
    });

    slots.sort((a, b) => {
      const d = a.tanggal.localeCompare(b.tanggal);
      return d !== 0 ? d : a.cabangName.localeCompare(b.cabangName);
    });

    return slots;
  }

  async getBapHarianDetail(
    periodeId: string,
    cabangId: string,
    tanggalStr: string,
    user: UjianScopeUser,
  ) {
    if (!periodeId || !cabangId || !tanggalStr) {
      throw new BadRequestException('Parameter periodeId, cabangId, dan tanggal wajib diisi.');
    }
    const tanggalDate = parseDateOnlyUtc(tanggalStr);
    if (!tanggalDate) {
      throw new BadRequestException('Format tanggal tidak valid (gunakan YYYY-MM-DD).');
    }

    const [cabang, periode] = await Promise.all([
      this.assertCabangAccess(cabangId, user),
      this.prisma.periodeUjian.findUnique({
        where: { id: periodeId },
        select: {
          id: true,
          nama: true,
          jenisUjian: true,
          tahunAjaran: true,
          semester: true,
          isActive: true,
        },
      }),
    ]);
    if (!periode) {
      throw new NotFoundException('Periode ujian tidak ditemukan.');
    }

    const kelasWhere = buildUjianKelasWhereClause(user, { cabangId });

    const [allJadwals, kelasList, bap] = await Promise.all([
      this.prisma.jadwalUjian.findMany({
        where: { periodeId },
        orderBy: [{ jamMulai: 'asc' }, { tingkat: 'asc' }],
        include: {
          mataPelajaran: { select: { id: true, name: true, kodeMapel: true } },
        },
      }),
      this.prisma.kelas.findMany({
        where: kelasWhere as any,
        orderBy: [{ tingkat: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          tingkat: true,
          lembagaMuadalah: { select: { id: true, name: true } },
        },
      }),
      this.prisma.bapUjianHarian.findUnique({
        where: {
          periodeId_cabangId_tanggal: {
            periodeId,
            cabangId,
            tanggal: tanggalDate,
          },
        },
        include: { absensi: true },
      }),
    ]);

    const dayJadwals = allJadwals.filter((j) => toDateKey(j.tanggal) === tanggalStr);
    const kelasIds = kelasList.map((k) => k.id);

    const students =
      kelasIds.length > 0
        ? await this.prisma.student.findMany({
            where: {
              siswaFormal: { kelasId: { in: kelasIds } },
              statusPool: { not: 'TERSEDIA' },
            },
            orderBy: { biodata: { fullName: 'asc' } },
            select: {
              id: true,
              biodata: { select: { fullName: true, nisn: true } },
              siswaFormal: { select: { kelasId: true, nisn: true, nis: true } },
            },
          })
        : [];

    const studentsByKelas = new Map<string, typeof students>();
    for (const s of students) {
      const kId = s.siswaFormal?.kelasId;
      if (!kId) continue;
      if (!studentsByKelas.has(kId)) studentsByKelas.set(kId, []);
      studentsByKelas.get(kId)!.push(s);
    }

    const absensiMap = new Map(
      (bap?.absensi || []).map((a) => [`${a.jadwalUjianId}::${a.studentId}`, a]),
    );

    const jadwalList = dayJadwals
      .map((j) => {
        const jTingkat = normalizeTingkat(j.tingkat);
        const matchingKelas = kelasList.filter((k) => isTingkatMatch(jTingkat, k.tingkat || k.name));
        if (matchingKelas.length === 0) return null;

        return {
          jadwalUjianId: j.id,
          tingkat: jTingkat,
          jamMulai: j.jamMulai,
          jamSelesai: j.jamSelesai,
          mataPelajaran: j.mataPelajaran,
          kelasList: matchingKelas.map((k) => {
            const kStudents = studentsByKelas.get(k.id) || [];
            return {
              kelasId: k.id,
              kelasName: k.name,
              tingkat: k.tingkat,
              lembagaName: k.lembagaMuadalah?.name || '-',
              students: kStudents.map((s) => {
                const rec = absensiMap.get(`${j.id}::${s.id}`);
                return {
                  studentId: s.id,
                  fullName: s.biodata?.fullName || 'Siswa',
                  nisn: s.siswaFormal?.nisn || s.biodata?.nisn || '-',
                  status: (rec?.status || 'HADIR') as 'HADIR' | 'SAKIT' | 'IZIN' | 'ALPA',
                  keterangan: rec?.keterangan || '',
                };
              }),
            };
          }),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return {
      bap: bap
        ? {
            id: bap.id,
            periodeId: bap.periodeId,
            cabangId: bap.cabangId,
            tanggal: toDateKey(bap.tanggal),
            namaPengawas: bap.namaPengawas || '',
            catatanKejadian: bap.catatanKejadian || '',
            fotoUrls: bap.fotoUrls || [],
            bapFileUrls: bap.bapFileUrls || [],
            absensiFileUrls: bap.absensiFileUrls || [],
            status: bap.status,
            submittedAt: bap.submittedAt,
          }
        : {
            id: null,
            periodeId,
            cabangId,
            tanggal: tanggalStr,
            namaPengawas: '',
            catatanKejadian: '',
            fotoUrls: [],
            bapFileUrls: [],
            absensiFileUrls: [],
            status: 'DRAFT',
            submittedAt: null,
          },
      periode,
      cabang: {
        id: cabang.id,
        name: cabang.name,
        wilayahName: cabang.wilayah?.name || '-',
      },
      jadwalList,
    };
  }

  async upsertBapHarian(dto: UpsertBapUjianHarianDto, user: UjianScopeUser) {
    this.assertCanWriteBap(user);
    await this.assertCabangAccess(dto.cabangId, user);

    const tanggalDate = parseDateOnlyUtc(dto.tanggal);
    if (!tanggalDate) {
      throw new BadRequestException('Format tanggal tidak valid (gunakan YYYY-MM-DD).');
    }

    const periode = await this.prisma.periodeUjian.findUnique({
      where: { id: dto.periodeId },
      select: { id: true, isActive: true },
    });
    if (!periode) {
      throw new NotFoundException('Periode ujian tidak ditemukan.');
    }
    if (!periode.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Riwayat/Arsip) sehingga BAP tidak dapat diubah.',
      );
    }

    const absensiItems = dto.absensi || [];
    if (absensiItems.length > 0) {
      const kelasWhere = buildUjianKelasWhereClause(user, { cabangId: dto.cabangId });
      const [allJadwals, kelasList] = await Promise.all([
        this.prisma.jadwalUjian.findMany({
          where: { periodeId: dto.periodeId },
          select: { id: true, tingkat: true, tanggal: true },
        }),
        this.prisma.kelas.findMany({
          where: kelasWhere as any,
          select: { id: true, name: true, tingkat: true },
        }),
      ]);

      const dayJadwals = allJadwals.filter((j) => toDateKey(j.tanggal) === dto.tanggal.trim());
      const kelasIds = kelasList.map((k) => k.id);
      const students =
        kelasIds.length > 0
          ? await this.prisma.student.findMany({
              where: { siswaFormal: { kelasId: { in: kelasIds } } },
              select: { id: true, siswaFormal: { select: { kelasId: true } } },
            })
          : [];

      const studentKelasMap = new Map<string, string>();
      for (const s of students) {
        if (s.siswaFormal?.kelasId) {
          studentKelasMap.set(s.id, s.siswaFormal.kelasId);
        }
      }

      const validJadwalKelasMap = new Map<string, Set<string>>();
      for (const j of dayJadwals) {
        const jTingkat = normalizeTingkat(j.tingkat);
        const matchingKelasIds = new Set<string>();
        for (const k of kelasList) {
          if (isTingkatMatch(jTingkat, k.tingkat || k.name)) {
            matchingKelasIds.add(k.id);
          }
        }
        validJadwalKelasMap.set(j.id, matchingKelasIds);
      }

      for (const item of absensiItems) {
        const allowedKelas = validJadwalKelasMap.get(item.jadwalUjianId);
        const studentKelasId = studentKelasMap.get(item.studentId);
        if (!allowedKelas || !studentKelasId || !allowedKelas.has(studentKelasId)) {
          throw new BadRequestException(
            'Terdapat data jadwal atau siswa yang tidak terdaftar pada cabang/hari ini.',
          );
        }
      }
    }

    const nextStatus = dto.status === 'SUBMITTED' ? 'SUBMITTED' : 'DRAFT';

    if (nextStatus === 'SUBMITTED') {
      const existingBap = await this.prisma.bapUjianHarian.findUnique({
        where: {
          periodeId_cabangId_tanggal: {
            periodeId: dto.periodeId,
            cabangId: dto.cabangId,
            tanggal: tanggalDate,
          },
        },
        select: { bapFileUrls: true, absensiFileUrls: true },
      });
      const submitErr = validateBapSubmitRequirements(
        existingBap?.bapFileUrls,
        existingBap?.absensiFileUrls,
      );
      if (submitErr) {
        throw new BadRequestException(submitErr);
      }
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const bap = await tx.bapUjianHarian.upsert({
        where: {
          periodeId_cabangId_tanggal: {
            periodeId: dto.periodeId,
            cabangId: dto.cabangId,
            tanggal: tanggalDate,
          },
        },
        create: {
          periodeId: dto.periodeId,
          cabangId: dto.cabangId,
          tanggal: tanggalDate,
          namaPengawas: dto.namaPengawas?.trim() || null,
          catatanKejadian: dto.catatanKejadian?.trim() || null,
          status: nextStatus,
          submittedAt: nextStatus === 'SUBMITTED' ? new Date() : null,
          submittedById: nextStatus === 'SUBMITTED' ? user.id || null : null,
        },
        update: {
          ...(dto.namaPengawas !== undefined ? { namaPengawas: dto.namaPengawas?.trim() || null } : {}),
          ...(dto.catatanKejadian !== undefined
            ? { catatanKejadian: dto.catatanKejadian?.trim() || null }
            : {}),
          status: nextStatus,
          ...(nextStatus === 'SUBMITTED'
            ? { submittedAt: new Date(), submittedById: user.id || null }
            : {}),
        },
      });

      if (absensiItems.length > 0) {
        for (const item of absensiItems) {
          await tx.absensiUjianHarian.upsert({
            where: {
              bapHarianId_jadwalUjianId_studentId: {
                bapHarianId: bap.id,
                jadwalUjianId: item.jadwalUjianId,
                studentId: item.studentId,
              },
            },
            create: {
              bapHarianId: bap.id,
              jadwalUjianId: item.jadwalUjianId,
              studentId: item.studentId,
              status: item.status,
              keterangan: item.keterangan?.trim() || null,
            },
            update: {
              status: item.status,
              keterangan: item.keterangan?.trim() || null,
            },
          });
        }
      }

      return bap;
    });

    return {
      success: true,
      message:
        nextStatus === 'SUBMITTED'
          ? 'BAP ujian harian berhasil disubmit.'
          : 'Draft BAP ujian harian berhasil disimpan.',
      data: saved,
    };
  }

  async uploadBapHarianDocuments(
    bapHarianId: string,
    categoryRaw: string,
    files: any[],
    user: UjianScopeUser,
  ) {
    this.assertCanWriteBap(user);
    if (!isValidBapDocumentCategory(categoryRaw)) {
      throw new BadRequestException('Kategori dokumen tidak valid (gunakan "bap" atau "absensi").');
    }
    const category: BapDocumentCategory = categoryRaw;

    if (!Array.isArray(files) || files.length === 0) {
      throw new BadRequestException('Minimal 1 file dokumen wajib diunggah.');
    }

    const bap = await this.prisma.bapUjianHarian.findUnique({
      where: { id: bapHarianId },
      include: { periode: { select: { isActive: true } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian harian tidak ditemukan.');
    if (!bap.periode?.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Arsip) sehingga dokumen tidak dapat diubah.',
      );
    }
    await this.assertCabangAccess(bap.cabangId, user);

    const maxAllowed = getMaxBapHarianDocuments(category);
    const currentUrls = category === 'bap' ? bap.bapFileUrls || [] : bap.absensiFileUrls || [];
    if (currentUrls.length + files.length > maxAllowed) {
      throw new BadRequestException(
        `Maksimal ${maxAllowed} file per kategori (sisa kuota: ${Math.max(0, maxAllowed - currentUrls.length)}).`,
      );
    }

    const validated: Array<{ file: any; ext: string }> = [];
    for (const file of files) {
      if (!file || !file.buffer) {
        throw new BadRequestException('Salah satu file dokumen tidak valid.');
      }
      if (file.size > MAX_BAP_DOCUMENT_SIZE_BYTES) {
        throw new BadRequestException(`Ukuran file "${file.originalname}" melebihi batas 10 MB.`);
      }
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!ALLOWED_BAP_DOCUMENT_EXTENSIONS.includes(ext)) {
        throw new BadRequestException(
          `Format file "${file.originalname}" harus PDF, JPG, JPEG, PNG, atau WEBP.`,
        );
      }
      if (!validateBapDocumentMagicBytes(file.buffer, ext, file.mimetype)) {
        throw new BadRequestException(
          `Isi file "${file.originalname}" tidak valid atau tidak sesuai format PDF/gambar.`,
        );
      }
      validated.push({ file, ext });
    }

    const prefix = category === 'bap' ? 'bapharian' : 'absensiharian';
    const uploadedUrls: string[] = [];
    for (const { file, ext } of validated) {
      const randomName = `${prefix}_${crypto.randomBytes(16).toString('hex')}${ext}`;
      const objectKey = `ujian-bap/${randomName}`;
      await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);
      uploadedUrls.push(`/api/v1/formal/ujian/bap/photo/${randomName}`);
    }

    const nextUrls = [...currentUrls, ...uploadedUrls];
    const updated = await this.prisma.bapUjianHarian.update({
      where: { id: bapHarianId },
      data: category === 'bap' ? { bapFileUrls: nextUrls } : { absensiFileUrls: nextUrls },
    });

    return {
      success: true,
      category,
      uploadedCount: uploadedUrls.length,
      bapFileUrls: updated.bapFileUrls,
      absensiFileUrls: updated.absensiFileUrls,
    };
  }

  async deleteBapHarianDocument(
    bapHarianId: string,
    categoryRaw: string,
    fileUrl: string,
    user: UjianScopeUser,
  ) {
    this.assertCanWriteBap(user);
    if (!isValidBapDocumentCategory(categoryRaw)) {
      throw new BadRequestException('Kategori dokumen tidak valid (gunakan "bap" atau "absensi").');
    }
    const category: BapDocumentCategory = categoryRaw;

    const bap = await this.prisma.bapUjianHarian.findUnique({
      where: { id: bapHarianId },
      include: { periode: { select: { isActive: true } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian harian tidak ditemukan.');
    if (!bap.periode?.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Arsip) sehingga dokumen tidak dapat diubah.',
      );
    }
    await this.assertCabangAccess(bap.cabangId, user);

    const currentUrls = category === 'bap' ? bap.bapFileUrls || [] : bap.absensiFileUrls || [];
    if (!currentUrls.includes(fileUrl)) {
      throw new NotFoundException('Dokumen tidak ditemukan pada BAP harian ini.');
    }

    const safeFilename = path.basename(fileUrl);
    try {
      await this.minioService.deleteObject(`ujian-bap/${safeFilename}`);
    } catch {
      // Tetap lanjut hapus referensi di DB jika objek sudah tidak ada di storage
    }

    const nextUrls = currentUrls.filter((u) => u !== fileUrl);
    const updated = await this.prisma.bapUjianHarian.update({
      where: { id: bapHarianId },
      data: category === 'bap' ? { bapFileUrls: nextUrls } : { absensiFileUrls: nextUrls },
    });

    return {
      success: true,
      category,
      bapFileUrls: updated.bapFileUrls,
      absensiFileUrls: updated.absensiFileUrls,
    };
  }

  async uploadBapHarianPhotos(bapHarianId: string, files: any[], user: UjianScopeUser) {
    this.assertCanWriteBap(user);
    if (!Array.isArray(files) || files.length === 0) {
      throw new BadRequestException('Minimal 1 file foto dokumentasi wajib diunggah.');
    }

    const bap = await this.prisma.bapUjianHarian.findUnique({
      where: { id: bapHarianId },
      include: { periode: { select: { isActive: true } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian harian tidak ditemukan.');
    if (!bap.periode?.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Arsip) sehingga foto tidak dapat diubah.',
      );
    }
    await this.assertCabangAccess(bap.cabangId, user);

    const currentUrls = bap.fotoUrls || [];
    if (currentUrls.length + files.length > MAX_BAP_PHOTOS) {
      throw new BadRequestException(
        `Maksimal ${MAX_BAP_PHOTOS} foto dokumentasi per BAP harian (sisa kuota: ${Math.max(0, MAX_BAP_PHOTOS - currentUrls.length)}).`,
      );
    }

    const validated: Array<{ file: any; ext: string }> = [];
    for (const file of files) {
      if (!file || !file.buffer) {
        throw new BadRequestException('Salah satu file foto tidak valid.');
      }
      if (file.size > MAX_PHOTO_SIZE_BYTES) {
        throw new BadRequestException(`Ukuran file "${file.originalname}" melebihi batas 5 MB.`);
      }
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!ALLOWED_PHOTO_EXTENSIONS.includes(ext)) {
        throw new BadRequestException(
          `Format file "${file.originalname}" harus JPG, JPEG, PNG, atau WEBP.`,
        );
      }
      if (!validateImageMagicBytes(file.buffer, file.mimetype)) {
        throw new BadRequestException(
          `Isi file "${file.originalname}" tidak valid atau tidak sesuai format gambar.`,
        );
      }
      validated.push({ file, ext });
    }

    const uploadedUrls: string[] = [];
    for (const { file, ext } of validated) {
      const randomName = `bapharian_foto_${crypto.randomBytes(16).toString('hex')}${ext}`;
      const objectKey = `ujian-bap/${randomName}`;
      await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);
      uploadedUrls.push(`/api/v1/formal/ujian/bap/photo/${randomName}`);
    }

    const updated = await this.prisma.bapUjianHarian.update({
      where: { id: bapHarianId },
      data: { fotoUrls: [...currentUrls, ...uploadedUrls] },
    });

    return {
      success: true,
      uploadedCount: uploadedUrls.length,
      fotoUrls: updated.fotoUrls,
    };
  }

  async deleteBapHarianPhoto(bapHarianId: string, photoUrl: string, user: UjianScopeUser) {
    this.assertCanWriteBap(user);
    const bap = await this.prisma.bapUjianHarian.findUnique({
      where: { id: bapHarianId },
      include: { periode: { select: { isActive: true } } },
    });
    if (!bap) throw new NotFoundException('BAP ujian harian tidak ditemukan.');
    if (!bap.periode?.isActive) {
      throw new ForbiddenException(
        'Periode ujian ini sudah ditutup (Arsip) sehingga foto tidak dapat diubah.',
      );
    }
    await this.assertCabangAccess(bap.cabangId, user);

    const currentUrls = bap.fotoUrls || [];
    if (!currentUrls.includes(photoUrl)) {
      throw new NotFoundException('Foto tidak ditemukan pada BAP harian ini.');
    }

    const safeFilename = path.basename(photoUrl);
    try {
      await this.minioService.deleteObject(`ujian-bap/${safeFilename}`);
    } catch {
      // Tetap lanjut hapus referensi di DB jika objek sudah tidak ada di storage
    }

    const nextUrls = currentUrls.filter((u) => u !== photoUrl);
    await this.prisma.bapUjianHarian.update({
      where: { id: bapHarianId },
      data: { fotoUrls: nextUrls },
    });

    return { success: true, fotoUrls: nextUrls };
  }

  // ── LAMPIRAN UJIAN (READ: ALL, MUTATION: GLOBAL ONLY) ────────────────────

  async getLampiran(periodeId?: string) {
    if (!periodeId) return [];
    return this.prisma.lampiranUjian.findMany({
      where: { periodeId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async uploadLampiran(
    body: { periodeId: string; judul: string; kategori?: string; deskripsi?: string },
    file: any,
    user: UjianScopeUser,
  ) {
    this.assertGlobalOnly(user);
    if (!body.periodeId || !body.judul?.trim()) {
      throw new BadRequestException('Periode ujian dan judul lampiran wajib diisi.');
    }
    if (!file || !file.buffer) {
      throw new BadRequestException('File lampiran wajib diunggah.');
    }
    if (file.size > MAX_LAMPIRAN_SIZE_BYTES) {
      throw new BadRequestException('Ukuran file lampiran maksimal 15 MB.');
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_LAMPIRAN_EXTENSIONS.includes(ext)) {
      throw new BadRequestException(
        'Format file harus berupa PDF, DOC/DOCX, XLS/XLSX, atau gambar (JPG/PNG/WEBP).',
      );
    }
    if (!validateLampiranMagicBytes(file.buffer, ext)) {
      throw new BadRequestException('Isi file tidak valid atau tidak sesuai ekstensi.');
    }

    const periode = await this.prisma.periodeUjian.findUnique({ where: { id: body.periodeId } });
    if (!periode) throw new NotFoundException('Periode ujian tidak ditemukan.');

    const kategori = ALLOWED_LAMPIRAN_KATEGORI.includes((body.kategori || '').toUpperCase())
      ? (body.kategori || 'UMUM').toUpperCase()
      : 'UMUM';

    const randomName = `lampiran_${crypto.randomBytes(16).toString('hex')}${ext}`;
    const objectKey = `ujian-lampiran/${randomName}`;
    await this.minioService.uploadBuffer(
      objectKey,
      file.buffer,
      file.mimetype || 'application/octet-stream',
    );

    const fileUrl = `/api/v1/formal/ujian/lampiran/file/${randomName}`;
    return this.prisma.lampiranUjian.create({
      data: {
        periodeId: body.periodeId,
        judul: body.judul.trim().slice(0, 150),
        kategori,
        deskripsi: body.deskripsi?.trim().slice(0, 500) || null,
        fileName: path.basename(file.originalname || randomName),
        fileUrl,
        mimeType: file.mimetype || null,
        fileSize: file.size || null,
        uploadedById: user.id || null,
      },
    });
  }

  async deleteLampiran(id: string, user: UjianScopeUser) {
    this.assertGlobalOnly(user);
    const existing = await this.prisma.lampiranUjian.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Lampiran ujian tidak ditemukan.');

    const safeFilename = path.basename(existing.fileUrl);
    try {
      await this.minioService.deleteObject(`ujian-lampiran/${safeFilename}`);
    } catch {
      // Tetap lanjut hapus metadata DB
    }

    await this.prisma.lampiranUjian.delete({ where: { id } });
    return { success: true, message: 'Lampiran ujian berhasil dihapus.' };
  }

  /**
   * Mengambil daftar peserta ujian lintas kelas sesuai filter cabang/wilayah dan scope user
   * untuk keperluan ekspor XLSX Kartu Ujian.
   */
  async getKartuUjianExportData(
    filter: { cabangId?: string; wilayahId?: string },
    user: UjianScopeUser,
  ): Promise<
    Array<{
      studentId: string;
      nama: string;
      kelas: string;
      tingkat: string;
      cabang: string;
      wilayah: string;
      lembaga: string;
      kelengkapanPersen: number;
    }>
  > {
    let kelasWhere: Record<string, unknown>;
    if (user?.scope === 'GURU') {
      kelasWhere = {
        AND: [
          { isActive: true },
          { cabangId: user.cabangId || '__UNAUTHORIZED__' },
          ...(user.staffId
            ? [{ guruMapelKelas: { some: { staffId: user.staffId } } }]
            : []),
        ],
      };
    } else {
      kelasWhere = buildUjianKelasWhereClause(user, {
        cabangId: filter.cabangId || undefined,
        wilayahId: filter.wilayahId || undefined,
      });
    }

    const students = await this.prisma.student.findMany({
      where: {
        statusPool: { not: 'TERSEDIA' },
        siswaFormal: {
          kelas: kelasWhere as any,
        },
      },
      select: {
        id: true,
        biodata: {
          select: {
            fullName: true,
            nik: true,
            nisn: true,
            tempatLahir: true,
            tanggalLahir: true,
            jenisKelamin: true,
            namaIbu: true,
            namaAyah: true,
            phone: true,
            address: true,
            alamatJalan: true,
            fotoUrl: true,
            ijazahUrl: true,
            kkUrl: true,
          },
        },
        cabang: {
          select: {
            name: true,
            nameResmi: true,
            wilayah: { select: { name: true } },
          },
        },
        siswaFormal: {
          select: {
            tingkat: true,
            kelas: {
              select: {
                name: true,
                tingkat: true,
                lembagaMuadalah: { select: { name: true } },
                cabang: {
                  select: {
                    name: true,
                    nameResmi: true,
                    wilayah: { select: { name: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    return students
      .map((s) => {
        const kelas = s.siswaFormal?.kelas;
        const cabangObj = kelas?.cabang || s.cabang;
        const lembaga =
          kelas?.lembagaMuadalah?.name ||
          kelas?.cabang?.nameResmi ||
          kelas?.cabang?.name ||
          s.cabang?.nameResmi ||
          s.cabang?.name ||
          '-';
        return {
          studentId: s.id,
          nama: s.biodata?.fullName || 'Siswa',
          kelas: kelas?.name || '-',
          tingkat: kelas?.tingkat || s.siswaFormal?.tingkat || '',
          cabang: cabangObj?.name || '-',
          wilayah: cabangObj?.wilayah?.name || '-',
          lembaga,
          kelengkapanPersen: computeStudentKelengkapanPercent(s.biodata),
        };
      })
      .sort(
        (a, b) =>
          a.wilayah.localeCompare(b.wilayah) ||
          a.cabang.localeCompare(b.cabang) ||
          a.kelas.localeCompare(b.kelas) ||
          a.nama.localeCompare(b.nama),
      );
  }

  /**
   * Menghasilkan data absensi otomatis per (Kelas x Mata Pelajaran) berdasarkan jadwal periode
   * dan daftar siswa aktif pada kelas yang sesuai scope & filter user.
   */
  async getLampiranAbsensiOtomatis(
    query: { periodeId?: string; wilayahId?: string; cabangId?: string; kelasId?: string },
    user: UjianScopeUser,
  ): Promise<{
    periode: {
      id: string;
      nama: string;
      jenisUjian: string;
      tahunAjaran: string;
      semester: string;
    };
    sheets: Array<{
      jadwalUjianId: string;
      tanggal: string;
      jamMulai: string;
      jamSelesai: string;
      mataPelajaranName: string;
      kelasId: string;
      kelasName: string;
      tingkat: string;
      cabangName: string;
      wilayahName: string;
      students: Array<{ studentId: string; fullName: string; nisn: string }>;
    }>;
  }> {
    if (!query.periodeId) {
      throw new BadRequestException('Parameter periodeId wajib diisi.');
    }

    const periode = await this.prisma.periodeUjian.findUnique({
      where: { id: query.periodeId },
      select: {
        id: true,
        nama: true,
        jenisUjian: true,
        tahunAjaran: true,
        semester: true,
      },
    });
    if (!periode) {
      throw new NotFoundException('Periode ujian tidak ditemukan.');
    }

    let kelasWhere: Record<string, unknown>;
    if (user?.scope === 'GURU') {
      kelasWhere = {
        AND: [
          { isActive: true },
          { cabangId: user.cabangId || '__UNAUTHORIZED__' },
          ...(user.staffId ? [{ guruMapelKelas: { some: { staffId: user.staffId } } }] : []),
          ...(query.kelasId ? [{ id: query.kelasId }] : []),
        ],
      };
    } else {
      kelasWhere = buildUjianKelasWhereClause(user, {
        wilayahId: query.wilayahId || undefined,
        cabangId: query.cabangId || undefined,
        kelasId: query.kelasId || undefined,
      });
    }

    const [jadwals, kelasList] = await Promise.all([
      this.prisma.jadwalUjian.findMany({
        where: { periodeId: query.periodeId },
        orderBy: [{ tanggal: 'asc' }, { jamMulai: 'asc' }, { tingkat: 'asc' }],
        include: {
          mataPelajaran: { select: { id: true, name: true } },
        },
      }),
      this.prisma.kelas.findMany({
        where: kelasWhere as any,
        orderBy: [{ cabang: { name: 'asc' } }, { tingkat: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          tingkat: true,
          cabang: {
            select: {
              name: true,
              wilayah: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const kelasIds = kelasList.map((k) => k.id);
    const students =
      kelasIds.length > 0
        ? await this.prisma.student.findMany({
            where: {
              siswaFormal: { kelasId: { in: kelasIds } },
              statusPool: { not: 'TERSEDIA' },
            },
            orderBy: { biodata: { fullName: 'asc' } },
            select: {
              id: true,
              biodata: { select: { fullName: true, nisn: true } },
              siswaFormal: { select: { kelasId: true, nisn: true } },
            },
          })
        : [];

    const studentsByKelas = new Map<
      string,
      Array<{ studentId: string; fullName: string; nisn: string }>
    >();
    for (const st of students) {
      const kId = st.siswaFormal?.kelasId;
      if (!kId) continue;
      const list = studentsByKelas.get(kId) || [];
      list.push({
        studentId: st.id,
        fullName: st.biodata?.fullName || 'Siswa',
        nisn: st.siswaFormal?.nisn || st.biodata?.nisn || '-',
      });
      studentsByKelas.set(kId, list);
    }

    const sheets: Array<{
      jadwalUjianId: string;
      tanggal: string;
      jamMulai: string;
      jamSelesai: string;
      mataPelajaranName: string;
      kelasId: string;
      kelasName: string;
      tingkat: string;
      cabangName: string;
      wilayahName: string;
      students: Array<{ studentId: string; fullName: string; nisn: string }>;
    }> = [];

    for (const j of jadwals) {
      const dateKey = toDateKey(j.tanggal);
      for (const k of kelasList) {
        if (!isTingkatMatch(j.tingkat, k.tingkat || k.name)) continue;
        sheets.push({
          jadwalUjianId: j.id,
          tanggal: dateKey,
          jamMulai: j.jamMulai,
          jamSelesai: j.jamSelesai,
          mataPelajaranName: j.mataPelajaran.name,
          kelasId: k.id,
          kelasName: k.name,
          tingkat: k.tingkat || '',
          cabangName: k.cabang?.name || '-',
          wilayahName: k.cabang?.wilayah?.name || '-',
          students: studentsByKelas.get(k.id) || [],
        });
      }
    }

    return { periode, sheets };
  }
}
