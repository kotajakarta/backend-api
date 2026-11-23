import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import {
  KODE_BERKAS_KHUSUS_VISA,
  KODE_BERKAS_VALID,
} from './beasiswa-turkiye.constants.js';
import {
  assertAksesPeserta,
  hitungDiffPesertaLengkap,
  hitungPersenKelengkapanVisa,
  hitungUsia,
  resolveGenderFilter,
  type UserKonteksTurkiye,
} from './beasiswa-turkiye-scope.js';
import {
  bacaBerkasTurkiye,
  hapusBerkasTurkiye,
  simpanBerkasTurkiye,
} from './beasiswa-turkiye.storage.js';
import type {
  BulkTarikPesertaTurkiyeDto,
  CreateAngkatanDto,
  CreateBolgeDto,
  CreateMintikaDto,
  CreateYurtDto,
  UpdateAngkatanDto,
  UpdateKomparasiPasporDto,
  UpdateNamaPenempatanDto,
  UpdateVisaTiketTurkiyeDto,
  UpsertJenisVisaDto,
  UpsertPesertaTurkiyeDto,
  VerifikasiBerkasTurkiyeDto,
} from './dto/beasiswa-turkiye.dto.js';

type UserAktorTurkiye = UserKonteksTurkiye & {
  id?: string;
  operatorName?: string | null;
  username?: string | null;
  email?: string | null;
};

const resolveNamaAktor = (user: UserAktorTurkiye): string =>
  user.operatorName?.trim() || user.username?.trim() || user.email?.trim() || user.scope || 'Operator';

interface PesertaLogMeta {
  id?: string | null;
  angkatanId: string;
  cabangId: string;
  wilayahId: string;
  jenisKelamin: string;
  namaDepanPaspor: string;
  namaBelakangPaspor?: string | null;
}

const buildLogPayload = (
  user: UserAktorTurkiye,
  peserta: PesertaLogMeta,
  aksi: string,
  perubahan?: Array<{ field: string; label: string; lama: string | null; baru: string | null }>,
  catatan?: string | null,
) => ({
  pesertaId: peserta.id ?? null,
  angkatanId: peserta.angkatanId,
  cabangId: peserta.cabangId,
  wilayahId: peserta.wilayahId,
  jenisKelamin: peserta.jenisKelamin,
  namaPeserta: `${peserta.namaDepanPaspor} ${peserta.namaBelakangPaspor ?? ''}`.trim(),
  userId: user.id ?? null,
  namaUser: resolveNamaAktor(user),
  scopeUser: user.scope,
  aksi,
  ...(perubahan && perubahan.length > 0 ? { perubahan: perubahan as unknown as Prisma.InputJsonValue } : {}),
  ...(catatan ? { catatan } : {}),
});

const toDateOrNull = (val?: string | null): Date | null | undefined => {
  if (val === undefined) return undefined;
  if (!val) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`Format tanggal tidak valid: ${val}`);
  }
  return d;
};

@Injectable()
export class BeasiswaTurkiyeService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async resolveNamaEsantriMap(studentIds: Array<string | null | undefined>): Promise<Map<string, string>> {
    const ids = Array.from(new Set(studentIds.filter((id): id is string => Boolean(id))));
    if (ids.length === 0) return new Map();
    const students = await this.prisma.student.findMany({
      where: { id: { in: ids } },
      select: { id: true, biodata: { select: { fullName: true } } },
    });
    const map = new Map<string, string>();
    for (const s of students) {
      if (s.biodata?.fullName) map.set(s.id, s.biodata.fullName);
    }
    return map;
  }

  private perkayaPeserta<
    T extends {
      studentId?: string | null;
      jenisVisa?: string | null;
      tanggalLahirPaspor: Date | null;
      hardCopyFotoBiometrik: boolean;
      jenisSuratIzinWali: string | null;
      berkas: { jenisBerkas: string; statusVerifikasi: string }[];
    },
  >(p: T, namaEsantriMap?: Map<string, string>, jenisVisaBerkasMap?: Map<string, string[]>) {
    const customBerkas = p.jenisVisa ? (jenisVisaBerkasMap?.get(p.jenisVisa) ?? null) : null;
    const kelengkapanVisa = hitungPersenKelengkapanVisa(p, p.berkas, customBerkas);
    const usia = hitungUsia(p.tanggalLahirPaspor);
    const namaLengkapEsantri = p.studentId ? (namaEsantriMap?.get(p.studentId) ?? null) : null;
    return { ...p, usia, kelengkapanVisa, namaLengkapEsantri };
  }

  async listAngkatan() {
    return this.prisma.angkatanTurkiye.findMany({
      orderBy: { tahun: 'desc' },
      include: { _count: { select: { peserta: true } } },
    });
  }

  async createAngkatan(dto: CreateAngkatanDto) {
    const existing = await this.prisma.angkatanTurkiye.findUnique({
      where: { tahun: dto.tahun },
    });
    if (existing) {
      throw new ConflictException(`Angkatan tahun ${dto.tahun} sudah ada.`);
    }
    return this.prisma.angkatanTurkiye.create({
      data: {
        tahun: dto.tahun,
        nama: dto.nama,
        isActive: dto.isActive ?? true,
        keterangan: dto.keterangan ?? null,
      },
    });
  }

  async updateAngkatan(id: string, dto: UpdateAngkatanDto) {
    const found = await this.prisma.angkatanTurkiye.findUnique({ where: { id } });
    if (!found) throw new NotFoundException('Angkatan tidak ditemukan.');
    return this.prisma.angkatanTurkiye.update({
      where: { id },
      data: {
        ...(dto.nama !== undefined ? { nama: dto.nama } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.keterangan !== undefined ? { keterangan: dto.keterangan } : {}),
      },
    });
  }

  async listSantriCabang(
    user: UserKonteksTurkiye,
    cabangIdQuery?: string,
    search?: string,
    angkatanId?: string,
  ) {
    const cabangId = user.scope === 'CABANG' ? user.cabangId : cabangIdQuery;
    const where: Record<string, unknown> = { isActive: true };
    if (cabangId) {
      where.cabangId = cabangId;
    } else if (user.scope === 'WILAYAH' && user.wilayahId) {
      where.wilayahId = user.wilayahId;
    }
    const gender = user.scope === 'WILAYAH' ? resolveGenderFilter(user.activeScopes, user.isGlobalScope) : null;
    const biodataWhere: Record<string, unknown> = {};
    if (gender) biodataWhere.jenisKelamin = gender;
    if (search) {
      biodataWhere.OR = [
        { fullName: { contains: search, mode: 'insensitive' } },
        { nisLokal: { contains: search, mode: 'insensitive' } },
        { noGlodemy: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (Object.keys(biodataWhere).length > 0) {
      where.biodata = biodataWhere;
    }

    const [list, registered] = await Promise.all([
      this.prisma.student.findMany({
        where,
        take: 300,
        orderBy: { biodata: { fullName: 'asc' } },
        select: {
          id: true,
          cabangId: true,
          wilayahId: true,
          cabang: { select: { id: true, name: true } },
          biodata: {
            select: {
              fullName: true,
              nisLokal: true,
              noGlodemy: true,
              jenisKelamin: true,
              tempatLahir: true,
              tanggalLahir: true,
              nik: true,
            },
          },
          dataDaimi: {
            select: {
              grup: { select: { jenis: true, name: true } },
              kelas: { select: { grup: { select: { jenis: true, name: true } } } },
            },
          },
          siswaFormal: {
            select: {
              tingkat: true,
              kelas: { select: { tingkat: true, name: true } },
            },
          },
        },
      }),
      angkatanId
        ? this.prisma.pesertaTurkiye.findMany({
            where: { angkatanId, studentId: { not: null } },
            select: { studentId: true },
          })
        : Promise.resolve([]),
    ]);

    const registeredSet = new Set(registered.map((r) => r.studentId).filter(Boolean));

    return list.map((s) => ({
      id: s.id,
      nis: s.biodata?.nisLokal ?? null,
      noGlodemy: s.biodata?.noGlodemy ?? null,
      name: s.biodata?.fullName ?? '',
      gender: s.biodata?.jenisKelamin ?? null,
      birthPlace: s.biodata?.tempatLahir ?? null,
      birthDate: s.biodata?.tanggalLahir ?? null,
      nik: s.biodata?.nik ?? null,
      cabangId: s.cabangId,
      wilayahId: s.wilayahId,
      cabang: s.cabang,
      jenisGrupDaimi:
        s.dataDaimi?.grup?.jenis ||
        s.dataDaimi?.kelas?.grup?.jenis ||
        null,
      tingkat:
        s.siswaFormal?.tingkat ||
        s.siswaFormal?.kelas?.tingkat ||
        null,
      sudahTerdaftar: registeredSet.has(s.id),
    }));
  }

  async listPeserta(
    user: UserKonteksTurkiye,
    query: { angkatanId?: string; statusAlur?: string; jenisKelamin?: string; bolgeTujuan?: string; search?: string },
  ) {
    const where: Record<string, unknown> = {};
    if (query.angkatanId) where.angkatanId = query.angkatanId;
    if (query.statusAlur) where.statusAlur = query.statusAlur;
    if (query.bolgeTujuan) where.bolgeTujuan = { contains: query.bolgeTujuan, mode: 'insensitive' };

    if (user.scope === 'CABANG') {
      if (!user.cabangId) throw new ForbiddenException('Cabang akun tidak ditemukan.');
      where.cabangId = user.cabangId;
      if (query.jenisKelamin) where.jenisKelamin = query.jenisKelamin;
    } else if (user.scope === 'WILAYAH') {
      if (!user.wilayahId) throw new ForbiddenException('Wilayah akun tidak ditemukan.');
      where.wilayahId = user.wilayahId;
      const scopeGender = resolveGenderFilter(user.activeScopes, user.isGlobalScope);
      if (scopeGender) {
        where.jenisKelamin = scopeGender;
      } else if (query.jenisKelamin) {
        where.jenisKelamin = query.jenisKelamin;
      }
    } else if (user.scope === 'GLOBAL' || user.scope === 'AUDITOR') {
      if (query.jenisKelamin) where.jenisKelamin = query.jenisKelamin;
    } else {
      throw new ForbiddenException('Scope akun tidak diizinkan.');
    }

    if (query.search) {
      where.OR = [
        { namaDepanPaspor: { contains: query.search, mode: 'insensitive' } },
        { namaBelakangPaspor: { contains: query.search, mode: 'insensitive' } },
        { nomorPaspor: { contains: query.search, mode: 'insensitive' } },
        { nik: { contains: query.search, mode: 'insensitive' } },
        { bolgeTujuan: { contains: query.search, mode: 'insensitive' } },
        { mintikaTujuan: { contains: query.search, mode: 'insensitive' } },
        { yurtTujuan: { contains: query.search, mode: 'insensitive' } },
        { daimiLevelTurki: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const rows = await this.prisma.pesertaTurkiye.findMany({
      where,
      orderBy: [{ siraNo: 'asc' }, { createdAt: 'desc' }],
      include: {
        angkatan: { select: { id: true, tahun: true, nama: true } },
        cabang: { select: { id: true, name: true, kode: true } },
        wilayah: { select: { id: true, name: true } },
        berkas: true,
      },
    });

    const [namaMap, jenisVisaRows] = await Promise.all([
      this.resolveNamaEsantriMap(rows.map((r) => r.studentId)),
      this.prisma.jenisVisaTurkiye.findMany({
        select: { nama: true, requiredBerkas: true },
      }),
    ]);
    const jenisVisaBerkasMap = new Map<string, string[]>();
    for (const jv of jenisVisaRows) {
      if (Array.isArray(jv.requiredBerkas)) {
        jenisVisaBerkasMap.set(
          jv.nama,
          jv.requiredBerkas.filter((x): x is string => typeof x === 'string'),
        );
      }
    }
    return rows.map((r) => this.perkayaPeserta(r, namaMap, jenisVisaBerkasMap));
  }

  async getPeserta(user: UserKonteksTurkiye, id: string) {
    const row = await this.prisma.pesertaTurkiye.findUnique({
      where: { id },
      include: {
        angkatan: { select: { id: true, tahun: true, nama: true } },
        cabang: { select: { id: true, name: true, kode: true } },
        wilayah: { select: { id: true, name: true } },
        berkas: true,
      },
    });
    if (!row) throw new NotFoundException('Peserta Beasiswa Turkiye tidak ditemukan.');
    assertAksesPeserta(user, row);
    const namaMap = await this.resolveNamaEsantriMap([row.studentId]);
    return this.perkayaPeserta(row, namaMap);
  }

  async bulkTarikPeserta(user: UserAktorTurkiye, dto: BulkTarikPesertaTurkiyeDto) {
    const angkatan = await this.prisma.angkatanTurkiye.findUnique({ where: { id: dto.angkatanId } });
    if (!angkatan) throw new NotFoundException('Angkatan tidak ditemukan.');

    const uniqueIds = Array.from(new Set(dto.studentIds || [])).filter(Boolean);
    if (uniqueIds.length === 0) {
      throw new BadRequestException('Pilih minimal 1 santri untuk ditarik.');
    }

    const [students, existingPeserta] = await Promise.all([
      this.prisma.student.findMany({
        where: { id: { in: uniqueIds }, isActive: true },
        include: {
          cabang: {
            select: {
              id: true,
              name: true,
              wilayahId: true,
              wilayah: { select: { name: true } },
            },
          },
          biodata: {
            select: {
              fullName: true,
              noGlodemy: true,
              jenisKelamin: true,
              tempatLahir: true,
              tanggalLahir: true,
              nik: true,
            },
          },
        },
      }),
      this.prisma.pesertaTurkiye.findMany({
        where: { angkatanId: dto.angkatanId, studentId: { in: uniqueIds } },
        select: { studentId: true },
      }),
    ]);

    const existingSet = new Set(existingPeserta.map((p) => p.studentId).filter(Boolean));
    const createdIds: string[] = [];
    let skippedCount = 0;

    for (const st of students) {
      if (existingSet.has(st.id)) {
        skippedCount++;
        continue;
      }
      if (!st.cabang || !st.cabang.wilayahId) {
        skippedCount++;
        continue;
      }

      const jenisKelamin: 'L' | 'P' = st.biodata?.jenisKelamin === 'P' ? 'P' : 'L';
      assertAksesPeserta(user, {
        cabangId: st.cabang.id,
        wilayahId: st.cabang.wilayahId,
        jenisKelamin,
      });

      const fullName = (st.biodata?.fullName || '').trim() || 'Santri';
      const created = await this.prisma.pesertaTurkiye.create({
        data: {
          angkatanId: dto.angkatanId,
          studentId: st.id,
          cabangId: st.cabang.id,
          wilayahId: st.cabang.wilayahId,
          jenisKelamin,
          negaraAsal: 'Indonesia',
          mintikaAsal: st.cabang.wilayah?.name || null,
          yurtAsal: st.cabang.name,
          glodemyNo: st.biodata?.noGlodemy ?? null,
          nik: st.biodata?.nik ?? null,
          namaDepanPaspor: fullName,
          namaBelakangPaspor: null,
          tempatLahirPaspor: st.biodata?.tempatLahir ?? null,
          tanggalLahirPaspor: st.biodata?.tanggalLahir ?? null,
          statusAlur: 'DRAFT',
        },
      });

      createdIds.push(created.id);
      const genderLabel = jenisKelamin === 'L' ? 'Putra' : 'Putri';
      await this.prisma.logPasporTurkiye.create({
        data: buildLogPayload(user, created, 'TAMBAH_DATA', [
          {
            field: 'peserta',
            label: 'Tarik Santri Cabang',
            lama: null,
            baru: `${fullName} (${genderLabel}) — ${st.cabang.name}`,
          },
        ]),
      });
    }

    return {
      createdCount: createdIds.length,
      skippedCount,
      createdIds,
    };
  }

  async createPeserta(user: UserAktorTurkiye, dto: UpsertPesertaTurkiyeDto) {
    const angkatan = await this.prisma.angkatanTurkiye.findUnique({ where: { id: dto.angkatanId } });
    if (!angkatan) throw new NotFoundException('Angkatan tidak ditemukan.');

    let cabangId = user.scope === 'CABANG' ? user.cabangId : dto.cabangId;
    if (!cabangId && dto.studentId) {
      const student = await this.prisma.student.findUnique({ where: { id: dto.studentId } });
      if (!student) throw new NotFoundException('Santri referensi tidak ditemukan.');
      cabangId = student.cabangId ?? undefined;
    }
    if (!cabangId) throw new BadRequestException('Cabang peserta wajib diisi.');

    const cabang = await this.prisma.cabang.findUnique({
      where: { id: cabangId },
      include: { wilayah: { select: { name: true } } },
    });
    if (!cabang || !cabang.wilayahId) {
      throw new BadRequestException('Cabang atau wilayah cabang tidak valid.');
    }

    assertAksesPeserta(user, {
      cabangId: cabang.id,
      wilayahId: cabang.wilayahId,
      jenisKelamin: dto.jenisKelamin,
    });

    if (dto.studentId) {
      const dup = await this.prisma.pesertaTurkiye.findUnique({
        where: { angkatanId_studentId: { angkatanId: dto.angkatanId, studentId: dto.studentId } },
      });
      if (dup) throw new ConflictException('Santri sudah terdaftar pada angkatan ini.');
    }

    const created = await this.prisma.pesertaTurkiye.create({
      data: {
        angkatanId: dto.angkatanId,
        studentId: dto.studentId ?? null,
        cabangId: cabang.id,
        wilayahId: cabang.wilayahId,
        siraNo: dto.siraNo ?? null,
        jenisKelamin: dto.jenisKelamin,
        negaraAsal: dto.negaraAsal ?? 'Indonesia',
        mintikaAsal: dto.mintikaAsal || cabang.wilayah?.name || null,
        yurtAsal: dto.yurtAsal ?? cabang.name,
        namaGuruPembimbing: dto.namaGuruPembimbing ?? null,
        noHpGuruPembimbing: dto.noHpGuruPembimbing ?? null,
        glodemyNo: dto.glodemyNo ?? null,
        nik: dto.nik ?? null,
        namaDepanPaspor: dto.namaDepanPaspor,
        namaBelakangPaspor: dto.namaBelakangPaspor ?? null,
        nomorPaspor: dto.nomorPaspor ?? null,
        tempatLahirPaspor: dto.tempatLahirPaspor ?? null,
        tanggalLahirPaspor: toDateOrNull(dto.tanggalLahirPaspor) ?? null,
        tanggalTerbitPaspor: toDateOrNull(dto.tanggalTerbitPaspor) ?? null,
        tanggalExpiredPaspor: toDateOrNull(dto.tanggalExpiredPaspor) ?? null,
        kantorPenerbitPaspor: dto.kantorPenerbitPaspor ?? null,
        validasiKursus: dto.validasiKursus ?? false,
        validasiMintika: dto.validasiMintika ?? false,
        validasiBolge: dto.validasiBolge ?? false,
        validasiRikBolge: dto.validasiRikBolge ?? false,
        levelBahasaTurki: dto.levelBahasaTurki ?? null,
        levelBahasaArab: dto.levelBahasaArab ?? null,
        statusHafalan: dto.statusHafalan ?? null,
        penilaianAkhlak: dto.penilaianAkhlak ?? null,
        nilaiUjianTulis: dto.nilaiUjianTulis ?? null,
        nilaiUjianLisan: dto.nilaiUjianLisan ?? null,
        nilaiUjianTurki: dto.nilaiUjianTurki ?? null,
        jenisIjazah: dto.jenisIjazah ?? null,
        kelasPenyetaraan: dto.kelasPenyetaraan ?? null,
        tingkatIjazah: dto.tingkatIjazah ?? null,
        noHpPelajar: dto.noHpPelajar ?? null,
        statusIbu: dto.statusIbu ?? null,
        namaIbu: dto.namaIbu ?? null,
        noHpIbu: dto.noHpIbu ?? null,
        statusAyah: dto.statusAyah ?? null,
        namaAyah: dto.namaAyah ?? null,
        noHpAyah: dto.noHpAyah ?? null,
        statusOrangTuaGabungan: dto.statusOrangTuaGabungan ?? null,
        alamatJalan: dto.alamatJalan ?? null,
        desaKelurahan: dto.desaKelurahan ?? null,
        kecamatan: dto.kecamatan ?? null,
        kabupatenKota: dto.kabupatenKota ?? null,
        provinsi: dto.provinsi ?? null,
        kodePos: dto.kodePos ?? null,
        statusKebutuhanMuvafakat: dto.statusKebutuhanMuvafakat ?? null,
        statusKelengkapanMuvafakat: dto.statusKelengkapanMuvafakat ?? null,
        jenisSuratIzinWali: dto.jenisSuratIzinWali ?? null,
        hardCopyFotoBiometrik: dto.hardCopyFotoBiometrik ?? false,
        jenisVisa: dto.jenisVisa ?? null,
        statusAlur: dto.statusAlur ?? 'DRAFT',
      },
      include: {
        angkatan: { select: { id: true, tahun: true, nama: true } },
        cabang: { select: { id: true, name: true, kode: true } },
        wilayah: { select: { id: true, name: true } },
        berkas: true,
      },
    });

    const namaLengkap = `${created.namaDepanPaspor} ${created.namaBelakangPaspor ?? ''}`.trim();
    const genderLabel = created.jenisKelamin === 'L' ? 'Putra' : 'Putri';
    await this.prisma.logPasporTurkiye.create({
      data: buildLogPayload(user, created, 'TAMBAH_DATA', [
        {
          field: 'peserta',
          label: 'Peserta Baru',
          lama: null,
          baru: `${namaLengkap} (${cabang.name}, ${genderLabel})`,
        },
      ]),
    });

    const namaMap = await this.resolveNamaEsantriMap([created.studentId]);
    return this.perkayaPeserta(created, namaMap);
  }

  async updatePeserta(user: UserAktorTurkiye, id: string, dto: Partial<UpsertPesertaTurkiyeDto>) {
    const existing = await this.prisma.pesertaTurkiye.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, existing);

    const akanMengaktifkanValidasi =
      (dto.validasiKursus === true && !existing.validasiKursus) ||
      (dto.validasiMintika === true && !existing.validasiMintika) ||
      (dto.validasiBolge === true && !existing.validasiBolge) ||
      (dto.validasiRikBolge === true && !existing.validasiRikBolge);

    if (akanMengaktifkanValidasi) {
      const cekTerisi = (val: unknown): boolean => {
        if (val === null || val === undefined) return false;
        if (typeof val === 'string') return val.trim().length > 0;
        return true;
      };
      const mergedIdentitas: ReadonlyArray<readonly [string, unknown]> = [
        ['Nama Depan Paspor (ADI)', dto.namaDepanPaspor !== undefined ? dto.namaDepanPaspor : existing.namaDepanPaspor],
        ['Nama Belakang Paspor (SOYADI)', dto.namaBelakangPaspor !== undefined ? dto.namaBelakangPaspor : existing.namaBelakangPaspor],
        ['Nomor Paspor', dto.nomorPaspor !== undefined ? dto.nomorPaspor : existing.nomorPaspor],
        ['Tempat Lahir (Sesuai Paspor)', dto.tempatLahirPaspor !== undefined ? dto.tempatLahirPaspor : existing.tempatLahirPaspor],
        ['Tanggal Lahir (Sesuai Paspor)', dto.tanggalLahirPaspor !== undefined ? toDateOrNull(dto.tanggalLahirPaspor) : existing.tanggalLahirPaspor],
        ['Tanggal Terbit Paspor', dto.tanggalTerbitPaspor !== undefined ? toDateOrNull(dto.tanggalTerbitPaspor) : existing.tanggalTerbitPaspor],
        ['Tanggal Kadaluarsa Paspor', dto.tanggalExpiredPaspor !== undefined ? toDateOrNull(dto.tanggalExpiredPaspor) : existing.tanggalExpiredPaspor],
        ['Kantor Imigrasi Penerbit', dto.kantorPenerbitPaspor !== undefined ? dto.kantorPenerbitPaspor : existing.kantorPenerbitPaspor],
      ];
      const kosong = mergedIdentitas.filter(([, v]) => !cekTerisi(v)).map(([label]) => label);
      if (kosong.length > 0) {
        throw new BadRequestException(
          `Validasi Paspor tidak dapat dicentang sebelum seluruh data Identitas & Paspor lengkap. Field kosong: ${kosong.join(', ')}.`,
        );
      }
    }

    const updated = await this.prisma.pesertaTurkiye.update({
      where: { id },
      data: {
        ...(dto.siraNo !== undefined ? { siraNo: dto.siraNo } : {}),
        ...(dto.jenisKelamin !== undefined ? { jenisKelamin: dto.jenisKelamin } : {}),
        ...(dto.negaraAsal !== undefined ? { negaraAsal: dto.negaraAsal } : {}),
        ...(dto.mintikaAsal !== undefined ? { mintikaAsal: dto.mintikaAsal } : {}),
        ...(dto.yurtAsal !== undefined ? { yurtAsal: dto.yurtAsal } : {}),
        ...(dto.namaGuruPembimbing !== undefined ? { namaGuruPembimbing: dto.namaGuruPembimbing } : {}),
        ...(dto.noHpGuruPembimbing !== undefined ? { noHpGuruPembimbing: dto.noHpGuruPembimbing } : {}),
        ...(dto.glodemyNo !== undefined ? { glodemyNo: dto.glodemyNo } : {}),
        ...(dto.nik !== undefined ? { nik: dto.nik } : {}),
        ...(dto.namaDepanPaspor !== undefined ? { namaDepanPaspor: dto.namaDepanPaspor } : {}),
        ...(dto.namaBelakangPaspor !== undefined ? { namaBelakangPaspor: dto.namaBelakangPaspor } : {}),
        ...(dto.nomorPaspor !== undefined ? { nomorPaspor: dto.nomorPaspor } : {}),
        ...(dto.tempatLahirPaspor !== undefined ? { tempatLahirPaspor: dto.tempatLahirPaspor } : {}),
        ...(dto.tanggalLahirPaspor !== undefined ? { tanggalLahirPaspor: toDateOrNull(dto.tanggalLahirPaspor) } : {}),
        ...(dto.tanggalTerbitPaspor !== undefined ? { tanggalTerbitPaspor: toDateOrNull(dto.tanggalTerbitPaspor) } : {}),
        ...(dto.tanggalExpiredPaspor !== undefined ? { tanggalExpiredPaspor: toDateOrNull(dto.tanggalExpiredPaspor) } : {}),
        ...(dto.kantorPenerbitPaspor !== undefined ? { kantorPenerbitPaspor: dto.kantorPenerbitPaspor } : {}),
        ...(dto.validasiKursus !== undefined ? { validasiKursus: dto.validasiKursus } : {}),
        ...(dto.validasiMintika !== undefined ? { validasiMintika: dto.validasiMintika } : {}),
        ...(dto.validasiBolge !== undefined ? { validasiBolge: dto.validasiBolge } : {}),
        ...(dto.validasiRikBolge !== undefined ? { validasiRikBolge: dto.validasiRikBolge } : {}),
        ...(dto.levelBahasaTurki !== undefined ? { levelBahasaTurki: dto.levelBahasaTurki } : {}),
        ...(dto.levelBahasaArab !== undefined ? { levelBahasaArab: dto.levelBahasaArab } : {}),
        ...(dto.statusHafalan !== undefined ? { statusHafalan: dto.statusHafalan } : {}),
        ...(dto.penilaianAkhlak !== undefined ? { penilaianAkhlak: dto.penilaianAkhlak } : {}),
        ...(dto.nilaiUjianTulis !== undefined ? { nilaiUjianTulis: dto.nilaiUjianTulis } : {}),
        ...(dto.nilaiUjianLisan !== undefined ? { nilaiUjianLisan: dto.nilaiUjianLisan } : {}),
        ...(dto.nilaiUjianTurki !== undefined ? { nilaiUjianTurki: dto.nilaiUjianTurki } : {}),
        ...(dto.jenisIjazah !== undefined ? { jenisIjazah: dto.jenisIjazah } : {}),
        ...(dto.kelasPenyetaraan !== undefined ? { kelasPenyetaraan: dto.kelasPenyetaraan } : {}),
        ...(dto.tingkatIjazah !== undefined ? { tingkatIjazah: dto.tingkatIjazah } : {}),
        ...(dto.noHpPelajar !== undefined ? { noHpPelajar: dto.noHpPelajar } : {}),
        ...(dto.statusIbu !== undefined ? { statusIbu: dto.statusIbu } : {}),
        ...(dto.namaIbu !== undefined ? { namaIbu: dto.namaIbu } : {}),
        ...(dto.noHpIbu !== undefined ? { noHpIbu: dto.noHpIbu } : {}),
        ...(dto.statusAyah !== undefined ? { statusAyah: dto.statusAyah } : {}),
        ...(dto.namaAyah !== undefined ? { namaAyah: dto.namaAyah } : {}),
        ...(dto.noHpAyah !== undefined ? { noHpAyah: dto.noHpAyah } : {}),
        ...(dto.statusOrangTuaGabungan !== undefined ? { statusOrangTuaGabungan: dto.statusOrangTuaGabungan } : {}),
        ...(dto.alamatJalan !== undefined ? { alamatJalan: dto.alamatJalan } : {}),
        ...(dto.desaKelurahan !== undefined ? { desaKelurahan: dto.desaKelurahan } : {}),
        ...(dto.kecamatan !== undefined ? { kecamatan: dto.kecamatan } : {}),
        ...(dto.kabupatenKota !== undefined ? { kabupatenKota: dto.kabupatenKota } : {}),
        ...(dto.provinsi !== undefined ? { provinsi: dto.provinsi } : {}),
        ...(dto.kodePos !== undefined ? { kodePos: dto.kodePos } : {}),
        ...(dto.statusKebutuhanMuvafakat !== undefined ? { statusKebutuhanMuvafakat: dto.statusKebutuhanMuvafakat } : {}),
        ...(dto.statusKelengkapanMuvafakat !== undefined ? { statusKelengkapanMuvafakat: dto.statusKelengkapanMuvafakat } : {}),
        ...(dto.jenisSuratIzinWali !== undefined ? { jenisSuratIzinWali: dto.jenisSuratIzinWali } : {}),
        ...(dto.hardCopyFotoBiometrik !== undefined ? { hardCopyFotoBiometrik: dto.hardCopyFotoBiometrik } : {}),
        ...(dto.jenisVisa !== undefined ? { jenisVisa: dto.jenisVisa || null } : {}),
        ...(dto.statusAlur !== undefined ? { statusAlur: dto.statusAlur } : {}),
      },
      include: {
        angkatan: { select: { id: true, tahun: true, nama: true } },
        cabang: { select: { id: true, name: true, kode: true } },
        wilayah: { select: { id: true, name: true } },
        berkas: true,
      },
    });

    const diffs = hitungDiffPesertaLengkap(
      existing as unknown as Record<string, unknown>,
      updated as unknown as Record<string, unknown>,
    );
    if (diffs.length > 0) {
      await this.prisma.logPasporTurkiye.create({
        data: buildLogPayload(user, updated, 'UPDATE_DATA', diffs),
      });
    }

    const namaMap = await this.resolveNamaEsantriMap([updated.studentId]);
    return this.perkayaPeserta(updated, namaMap);
  }

  async listLogAktivitas(user: UserKonteksTurkiye, angkatanId?: string) {
    const scopeFilter: Record<string, unknown> = {};
    if (angkatanId) scopeFilter.angkatanId = angkatanId;

    if (user.scope === 'CABANG') {
      if (!user.cabangId) throw new ForbiddenException('Cabang akun tidak ditemukan.');
      scopeFilter.cabangId = user.cabangId;
    } else if (user.scope === 'WILAYAH') {
      if (!user.wilayahId) throw new ForbiddenException('Wilayah akun tidak ditemukan.');
      scopeFilter.wilayahId = user.wilayahId;
      const scopeGender = resolveGenderFilter(user.activeScopes, user.isGlobalScope);
      if (scopeGender) scopeFilter.jenisKelamin = scopeGender;
    } else if (user.scope !== 'GLOBAL' && user.scope !== 'AUDITOR') {
      throw new ForbiddenException('Scope akun tidak diizinkan.');
    }

    const where: Record<string, unknown> =
      Object.keys(scopeFilter).length > 0
        ? { OR: [scopeFilter, { peserta: scopeFilter }] }
        : {};

    return this.prisma.logPasporTurkiye.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        peserta: {
          select: {
            id: true,
            namaDepanPaspor: true,
            namaBelakangPaspor: true,
            cabang: { select: { name: true } },
          },
        },
      },
    });
  }

  async listLogPaspor(user: UserKonteksTurkiye, pesertaId: string) {
    const peserta = await this.prisma.pesertaTurkiye.findUnique({ where: { id: pesertaId } });
    if (!peserta) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, peserta);

    return this.prisma.logPasporTurkiye.findMany({
      where: { pesertaId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateKomparasiPaspor(user: UserAktorTurkiye, id: string, dto: UpdateKomparasiPasporDto) {
    const existing = await this.prisma.pesertaTurkiye.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, existing);

    if (dto.statusKomparasiPaspor === 'COCOK') {
      const cekTerisi = (val: unknown): boolean => {
        if (val === null || val === undefined) return false;
        if (typeof val === 'string') return val.trim().length > 0;
        return true;
      };
      const bidangWajib: ReadonlyArray<readonly [string, unknown]> = [
        ['Nama Depan Paspor (ADI)', existing.namaDepanPaspor],
        ['Nama Belakang Paspor (SOYADI)', existing.namaBelakangPaspor],
        ['Nomor Paspor', existing.nomorPaspor],
        ['Tempat Lahir (Paspor)', existing.tempatLahirPaspor],
        ['Tanggal Lahir (Paspor)', existing.tanggalLahirPaspor],
        ['Tgl Terbit Paspor', existing.tanggalTerbitPaspor],
        ['Tgl Kadaluarsa Paspor', existing.tanggalExpiredPaspor],
        ['Kantor Imigrasi Penerbit', existing.kantorPenerbitPaspor],
      ];
      const kosong = bidangWajib.filter(([, v]) => !cekTerisi(v)).map(([label]) => label);
      if (kosong.length > 0) {
        throw new BadRequestException(
          `Tidak dapat menandai Cocok karena masih ada data paspor yang kosong: ${kosong.join(', ')}.`,
        );
      }
    }

    const namaAktor = resolveNamaAktor(user);
    const catatan = dto.catatanKomparasiPaspor?.trim() || null;

    const [updated] = await this.prisma.$transaction([
      this.prisma.pesertaTurkiye.update({
        where: { id },
        data: {
          statusKomparasiPaspor: dto.statusKomparasiPaspor,
          catatanKomparasiPaspor: catatan,
          dikomparasiOleh: namaAktor,
          dikomparasiAt: new Date(),
        },
        include: {
          angkatan: { select: { id: true, tahun: true, nama: true } },
          cabang: { select: { id: true, name: true, kode: true } },
          wilayah: { select: { id: true, name: true } },
          berkas: true,
        },
      }),
      this.prisma.logPasporTurkiye.create({
        data: buildLogPayload(
          user,
          existing,
          dto.statusKomparasiPaspor === 'COCOK' ? 'KOMPARASI_COCOK' : 'KOMPARASI_REVISI',
          [
            {
              field: 'statusKomparasiPaspor',
              label: 'Komparasi Paspor',
              lama: existing.statusKomparasiPaspor,
              baru: dto.statusKomparasiPaspor,
            },
          ],
          catatan,
        ),
      }),
    ]);

    const namaMap = await this.resolveNamaEsantriMap([updated.studentId]);
    return this.perkayaPeserta(updated, namaMap);
  }

  async updateVisaTiket(user: UserAktorTurkiye, id: string, dto: UpdateVisaTiketTurkiyeDto) {
    const existing = await this.prisma.pesertaTurkiye.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, existing);

    const isAdmin = user.scope === 'GLOBAL';
    const touchesAdminVisaOnly =
      (dto.basvuruDurumu !== undefined && dto.basvuruDurumu !== (existing.basvuruDurumu ?? '')) ||
      (dto.noReferansVisa !== undefined && dto.noReferansVisa !== (existing.noReferansVisa ?? '')) ||
      (dto.noPermohonanVisaVps !== undefined && dto.noPermohonanVisaVps !== (existing.noPermohonanVisaVps ?? '')) ||
      (dto.mulakatSaati !== undefined && dto.mulakatSaati !== (existing.mulakatSaati ?? '')) ||
      (dto.mulakatDurumu !== undefined && dto.mulakatDurumu !== existing.mulakatDurumu) ||
      (dto.statusVisa !== undefined && dto.statusVisa !== existing.statusVisa) ||
      (dto.vizeAlinmaDurumu !== undefined && dto.vizeAlinmaDurumu !== (existing.vizeAlinmaDurumu ?? '')) ||
      (dto.nomorVisa !== undefined && dto.nomorVisa !== (existing.nomorVisa ?? '')) ||
      (dto.teslimAlan !== undefined && dto.teslimAlan !== (existing.teslimAlan ?? ''));

    if (!isAdmin && touchesAdminVisaOnly) {
      throw new ForbiddenException('Pendaftaran/Wawancara Visa dan Hasil/Pengambilan Paspor hanya dapat diubah oleh Admin Pusat.');
    }

    const updated = await this.prisma.pesertaTurkiye.update({
      where: { id },
      data: {
        ...(dto.jenisVisa !== undefined ? { jenisVisa: dto.jenisVisa || null } : {}),
        ...(dto.basvuruDurumu !== undefined ? { basvuruDurumu: dto.basvuruDurumu } : {}),
        ...(dto.noReferansVisa !== undefined ? { noReferansVisa: dto.noReferansVisa } : {}),
        ...(dto.noPermohonanVisaVps !== undefined ? { noPermohonanVisaVps: dto.noPermohonanVisaVps } : {}),
        ...(dto.mulakatTarihi !== undefined ? { mulakatTarihi: toDateOrNull(dto.mulakatTarihi) } : {}),
        ...(dto.mulakatSaati !== undefined ? { mulakatSaati: dto.mulakatSaati } : {}),
        ...(dto.mulakatDurumu !== undefined ? { mulakatDurumu: dto.mulakatDurumu } : {}),
        ...(dto.statusVisa !== undefined ? { statusVisa: dto.statusVisa } : {}),
        ...(dto.vizeAlinmaDurumu !== undefined ? { vizeAlinmaDurumu: dto.vizeAlinmaDurumu } : {}),
        ...(dto.nomorVisa !== undefined ? { nomorVisa: dto.nomorVisa } : {}),
        ...(dto.masaBerlakuVisa !== undefined ? { masaBerlakuVisa: toDateOrNull(dto.masaBerlakuVisa) } : {}),
        ...(dto.pasaportTeslimTarihi !== undefined ? { pasaportTeslimTarihi: toDateOrNull(dto.pasaportTeslimTarihi) } : {}),
        ...(dto.teslimAlan !== undefined ? { teslimAlan: dto.teslimAlan } : {}),
        ...(dto.catatanVisa !== undefined ? { catatanVisa: dto.catatanVisa } : {}),
        ...(dto.dernekAdi !== undefined ? { dernekAdi: dto.dernekAdi } : {}),
        ...(dto.dernekAdres !== undefined ? { dernekAdres: dto.dernekAdres } : {}),
        ...(dto.dernekTelp !== undefined ? { dernekTelp: dto.dernekTelp } : {}),
        ...(dto.dernekEmail !== undefined ? { dernekEmail: dto.dernekEmail } : {}),
        ...(dto.arrivalDate !== undefined ? { arrivalDate: toDateOrNull(dto.arrivalDate) } : {}),
        ...(dto.statusTiket !== undefined ? { statusTiket: dto.statusTiket } : {}),
        ...(dto.maskapai !== undefined ? { maskapai: dto.maskapai } : {}),
        ...(dto.kodePenerbangan !== undefined ? { kodePenerbangan: dto.kodePenerbangan } : {}),
        ...(dto.bandaraBerangkat !== undefined ? { bandaraBerangkat: dto.bandaraBerangkat } : {}),
        ...(dto.tanggalBerangkat !== undefined ? { tanggalBerangkat: toDateOrNull(dto.tanggalBerangkat) } : {}),
        ...(dto.jamBerangkat !== undefined ? { jamBerangkat: dto.jamBerangkat } : {}),
        ...(dto.tanggalTiba !== undefined ? { tanggalTiba: toDateOrNull(dto.tanggalTiba) } : {}),
        ...(dto.jamTiba !== undefined ? { jamTiba: dto.jamTiba } : {}),
        ...(dto.bandaraTujuan !== undefined ? { bandaraTujuan: dto.bandaraTujuan } : {}),
        ...(dto.statusKedatangan !== undefined ? { statusKedatangan: dto.statusKedatangan } : {}),
        ...(dto.kloterKeberangkatan !== undefined ? { kloterKeberangkatan: dto.kloterKeberangkatan } : {}),
        ...(dto.bolgeTujuan !== undefined ? { bolgeTujuan: dto.bolgeTujuan } : {}),
        ...(dto.mintikaTujuan !== undefined ? { mintikaTujuan: dto.mintikaTujuan } : {}),
        ...(dto.yurtTujuan !== undefined ? { yurtTujuan: dto.yurtTujuan } : {}),
        ...(dto.daimiLevelTurki !== undefined ? { daimiLevelTurki: dto.daimiLevelTurki } : {}),
        ...(dto.tanggalMulaiKursusTurki !== undefined ? { tanggalMulaiKursusTurki: toDateOrNull(dto.tanggalMulaiKursusTurki) } : {}),
        ...(dto.statusAlur !== undefined ? { statusAlur: dto.statusAlur } : {}),
      },
      include: {
        angkatan: { select: { id: true, tahun: true, nama: true } },
        cabang: { select: { id: true, name: true, kode: true } },
        wilayah: { select: { id: true, name: true } },
        berkas: true,
      },
    });

    const diffs = hitungDiffPesertaLengkap(
      existing as unknown as Record<string, unknown>,
      updated as unknown as Record<string, unknown>,
    );
    if (diffs.length > 0) {
      await this.prisma.logPasporTurkiye.create({
        data: buildLogPayload(user, updated, 'UPDATE_VISA', diffs),
      });
    }

    const namaMap = await this.resolveNamaEsantriMap([updated.studentId]);
    return this.perkayaPeserta(updated, namaMap);
  }

  async deletePeserta(user: UserAktorTurkiye, id: string) {
    const existing = await this.prisma.pesertaTurkiye.findUnique({
      where: { id },
      include: { berkas: true },
    });
    if (!existing) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, existing);

    const namaLengkap = `${existing.namaDepanPaspor} ${existing.namaBelakangPaspor ?? ''}`.trim();
    await this.prisma.logPasporTurkiye.create({
      data: buildLogPayload(
        user,
        { ...existing, id: null },
        'HAPUS_DATA',
        [{ field: 'peserta', label: 'Hapus Peserta', lama: namaLengkap, baru: null }],
      ),
    });

    for (const b of existing.berkas) {
      await hapusBerkasTurkiye(b.filePath);
    }
    await this.prisma.pesertaTurkiye.delete({ where: { id } });
    return { deleted: true };
  }

  async uploadBerkas(
    user: UserAktorTurkiye & { permissions?: Record<string, { canManageFiles?: boolean; canUpdate?: boolean }> },
    pesertaId: string,
    jenisBerkas: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    if (!KODE_BERKAS_VALID.has(jenisBerkas)) {
      throw new BadRequestException(`Jenis berkas tidak dikenal: ${jenisBerkas}`);
    }
    if (KODE_BERKAS_KHUSUS_VISA.has(jenisBerkas)) {
      if (jenisBerkas === 'SCAN_VISA' && user.scope !== 'GLOBAL') {
        throw new ForbiddenException('Akses ditolak: Scan Visa hanya dapat diunggah oleh Admin Pusat.');
      }
      const visaPerm = user.permissions?.BEASISWA_TURKIYE_VISA;
      if (user.permissions !== undefined && !visaPerm?.canManageFiles && !visaPerm?.canUpdate) {
        throw new ForbiddenException('Akses ditolak: Berkas ini hanya dapat diunggah oleh pengelola Visa (TURKIYE).');
      }
    }

    const peserta = await this.prisma.pesertaTurkiye.findUnique({ where: { id: pesertaId } });
    if (!peserta) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, peserta);

    const lama = await this.prisma.berkasTurkiye.findUnique({
      where: { pesertaId_jenisBerkas: { pesertaId, jenisBerkas } },
    });

    const { relativePath } = await simpanBerkasTurkiye(pesertaId, jenisBerkas, file);
    if (lama) {
      await hapusBerkasTurkiye(lama.filePath);
    }

    const saved = await this.prisma.berkasTurkiye.upsert({
      where: { pesertaId_jenisBerkas: { pesertaId, jenisBerkas } },
      update: {
        fileName: file.originalname,
        filePath: relativePath,
        mimeType: file.mimetype,
        fileSize: file.size,
        statusVerifikasi: 'MENUNGGU',
        catatanRevisi: null,
        verifiedById: null,
        verifiedAt: null,
      },
      create: {
        pesertaId,
        jenisBerkas,
        fileName: file.originalname,
        filePath: relativePath,
        mimeType: file.mimetype,
        fileSize: file.size,
      },
    });

    await this.prisma.logPasporTurkiye.create({
      data: buildLogPayload(user, peserta, 'UPLOAD_BERKAS', [
        {
          field: `berkas.${jenisBerkas}`,
          label: `Berkas ${jenisBerkas}`,
          lama: lama?.fileName ?? null,
          baru: file.originalname,
        },
      ]),
    });

    return saved;
  }

  async downloadBerkas(user: UserKonteksTurkiye, pesertaId: string, jenisBerkas: string) {
    const peserta = await this.prisma.pesertaTurkiye.findUnique({ where: { id: pesertaId } });
    if (!peserta) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, peserta);

    const berkas = await this.prisma.berkasTurkiye.findUnique({
      where: { pesertaId_jenisBerkas: { pesertaId, jenisBerkas } },
    });
    if (!berkas) throw new NotFoundException('Berkas tidak ditemukan.');

    const buffer = await bacaBerkasTurkiye(berkas.filePath);
    return { berkas, buffer };
  }

  async verifikasiBerkas(
    user: UserAktorTurkiye,
    pesertaId: string,
    jenisBerkas: string,
    dto: VerifikasiBerkasTurkiyeDto,
  ) {
    if (user.scope === 'CABANG') {
      throw new ForbiddenException('Hanya tingkat Wilayah atau Pusat yang dapat memverifikasi berkas.');
    }
    const peserta = await this.prisma.pesertaTurkiye.findUnique({ where: { id: pesertaId } });
    if (!peserta) throw new NotFoundException('Peserta tidak ditemukan.');
    assertAksesPeserta(user, peserta);

    const berkas = await this.prisma.berkasTurkiye.findUnique({
      where: { pesertaId_jenisBerkas: { pesertaId, jenisBerkas } },
    });
    if (!berkas) throw new NotFoundException('Berkas belum diunggah.');

    const catatan = dto.statusVerifikasi === 'REVISI' ? dto.catatanRevisi ?? null : null;
    const updated = await this.prisma.berkasTurkiye.update({
      where: { id: berkas.id },
      data: {
        statusVerifikasi: dto.statusVerifikasi,
        catatanRevisi: catatan,
        verifiedById: user.id ?? null,
        verifiedAt: new Date(),
      },
    });

    await this.prisma.logPasporTurkiye.create({
      data: buildLogPayload(
        user,
        peserta,
        'VERIFIKASI_BERKAS',
        [
          {
            field: `verifikasi.${jenisBerkas}`,
            label: `Verifikasi ${jenisBerkas}`,
            lama: berkas.statusVerifikasi,
            baru: dto.statusVerifikasi,
          },
        ],
        catatan,
      ),
    });

    return updated;
  }

  // ===== Master Penempatan Turki (Bölge -> Mıntıka -> Yurt/Cabang) =====
  async listPenempatan() {
    return this.prisma.bolgeTurkiye.findMany({
      orderBy: { nama: 'asc' },
      include: {
        mintika: {
          orderBy: { nama: 'asc' },
          include: {
            yurt: { orderBy: { nama: 'asc' } },
          },
        },
      },
    });
  }

  async createBolge(dto: CreateBolgeDto) {
    const nama = dto.nama.trim();
    const dup = await this.prisma.bolgeTurkiye.findUnique({ where: { nama } });
    if (dup) throw new ConflictException(`Bölge "${nama}" sudah ada.`);
    return this.prisma.bolgeTurkiye.create({ data: { nama } });
  }

  async updateBolge(id: string, dto: UpdateNamaPenempatanDto) {
    return this.prisma.bolgeTurkiye.update({ where: { id }, data: { nama: dto.nama.trim() } });
  }

  async deleteBolge(id: string) {
    return this.prisma.bolgeTurkiye.delete({ where: { id } });
  }

  async createMintika(dto: CreateMintikaDto) {
    const nama = dto.nama.trim();
    const dup = await this.prisma.mintikaTurkiye.findUnique({
      where: { bolgeId_nama: { bolgeId: dto.bolgeId, nama } },
    });
    if (dup) throw new ConflictException(`Mıntıka "${nama}" sudah ada di Bölge ini.`);
    return this.prisma.mintikaTurkiye.create({ data: { bolgeId: dto.bolgeId, nama } });
  }

  async updateMintika(id: string, dto: UpdateNamaPenempatanDto) {
    return this.prisma.mintikaTurkiye.update({ where: { id }, data: { nama: dto.nama.trim() } });
  }

  async deleteMintika(id: string) {
    return this.prisma.mintikaTurkiye.delete({ where: { id } });
  }

  async createYurt(dto: CreateYurtDto) {
    const nama = dto.nama.trim();
    const dup = await this.prisma.yurtTurkiye.findUnique({
      where: { mintikaId_nama: { mintikaId: dto.mintikaId, nama } },
    });
    if (dup) throw new ConflictException(`Cabang/Yurt "${nama}" sudah ada di Mıntıka ini.`);
    return this.prisma.yurtTurkiye.create({ data: { mintikaId: dto.mintikaId, nama } });
  }

  async updateYurt(id: string, dto: UpdateNamaPenempatanDto) {
    return this.prisma.yurtTurkiye.update({ where: { id }, data: { nama: dto.nama.trim() } });
  }

  async deleteYurt(id: string) {
    return this.prisma.yurtTurkiye.delete({ where: { id } });
  }

  // ===== Master Jenis Visa Turki =====
  async listJenisVisa() {
    return this.prisma.jenisVisaTurkiye.findMany({
      orderBy: { nama: 'asc' },
    });
  }

  async createJenisVisa(dto: UpsertJenisVisaDto) {
    const nama = dto.nama.trim();
    if (!nama) throw new BadRequestException('Nama jenis visa wajib diisi.');
    const dup = await this.prisma.jenisVisaTurkiye.findUnique({ where: { nama } });
    if (dup) throw new ConflictException(`Jenis visa "${nama}" sudah ada.`);
    return this.prisma.jenisVisaTurkiye.create({
      data: {
        nama,
        keterangan: dto.keterangan?.trim() || null,
        activeCategories: dto.activeCategories
          ? (dto.activeCategories as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        requiredBerkas: dto.requiredBerkas
          ? (dto.requiredBerkas as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateJenisVisa(id: string, dto: UpsertJenisVisaDto) {
    const nama = dto.nama.trim();
    if (!nama) throw new BadRequestException('Nama jenis visa wajib diisi.');
    const dup = await this.prisma.jenisVisaTurkiye.findFirst({
      where: { nama, NOT: { id } },
    });
    if (dup) throw new ConflictException(`Jenis visa "${nama}" sudah ada.`);
    return this.prisma.jenisVisaTurkiye.update({
      where: { id },
      data: {
        nama,
        ...(dto.keterangan !== undefined ? { keterangan: dto.keterangan?.trim() || null } : {}),
        ...(dto.activeCategories !== undefined
          ? {
              activeCategories: dto.activeCategories
                ? (dto.activeCategories as unknown as Prisma.InputJsonValue)
                : Prisma.DbNull,
            }
          : {}),
        ...(dto.requiredBerkas !== undefined
          ? {
              requiredBerkas: dto.requiredBerkas
                ? (dto.requiredBerkas as unknown as Prisma.InputJsonValue)
                : Prisma.DbNull,
            }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async deleteJenisVisa(id: string) {
    return this.prisma.jenisVisaTurkiye.delete({ where: { id } });
  }
}
