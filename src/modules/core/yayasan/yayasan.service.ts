import { Injectable, ForbiddenException, NotFoundException, BadRequestException, Inject } from '@nestjs/common';
import path from 'path';
import fs from 'fs';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { CreateYayasanDto } from './dto/create-yayasan.dto.js';
import { UpdateYayasanDto } from './dto/update-yayasan.dto.js';

@Injectable()
export class YayasanService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MinioService) private readonly minioService: MinioService,
  ) {}

  private getEffectiveLegalDoc(item: {
    tanggalAkteNotarisPerubahan?: Date | string | null;
    tanggalBerdiri?: Date | string | null;
  }) {
    if (item.tanggalAkteNotarisPerubahan) {
      return { date: item.tanggalAkteNotarisPerubahan, source: 'PERUBAHAN' as const };
    }
    if (item.tanggalBerdiri) {
      return { date: item.tanggalBerdiri, source: 'PENDIRIAN' as const };
    }
    return { date: null, source: 'NONE' as const };
  }

  private checkExpired5Years(tanggal?: Date | string | null): boolean {
    if (!tanggal) return false;
    const dateObj = new Date(tanggal);
    if (isNaN(dateObj.getTime())) return false;
    const limitDate = new Date();
    limitDate.setFullYear(limitDate.getFullYear() - 5);
    return dateObj < limitDate;
  }

  private parseDate(val?: string | Date | null): Date | null {
    if (!val) return null;
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }

  async findAll(user: any, query: { wilayahId?: string; search?: string; statusDokumen?: string }) {
    const { scope, wilayahId } = user;
    const where: any = { isActive: true };

    if (scope === 'GLOBAL' || scope === 'AUDITOR') {
      if (query.wilayahId) {
        where.wilayahId = query.wilayahId;
      }
    } else if (scope === 'WILAYAH') {
      where.wilayahId = wilayahId;
    } else if (scope === 'CABANG') {
      if (user.cabangId) {
        const cabang = await this.prisma.cabang.findUnique({
          where: { id: user.cabangId },
          select: { wilayahId: true }
        });
        where.wilayahId = cabang?.wilayahId || wilayahId || '__NO_WILAYAH__';
      } else {
        where.wilayahId = wilayahId || '__NO_WILAYAH__';
      }
    } else {
      throw new ForbiddenException('Akses ditolak: Scope akun tidak memiliki izin melihat data yayasan.');
    }

    if (query.search) {
      const q = query.search.trim();
      where.OR = [
        { nama: { contains: q, mode: 'insensitive' } },
        { ketua: { contains: q, mode: 'insensitive' } },
        { ketuaPembina: { contains: q, mode: 'insensitive' } },
        { anggotaPembina: { contains: q, mode: 'insensitive' } },
        { ketuaPengawas: { contains: q, mode: 'insensitive' } },
        { noSkKemenkumhamPerubahan: { contains: q, mode: 'insensitive' } },
        { noSkKemenkumhamPendirian: { contains: q, mode: 'insensitive' } },
        { noAkteNotaris: { contains: q, mode: 'insensitive' } },
      ];
    }

    const items = await this.prisma.yayasan.findMany({
      where,
      include: {
        wilayah: {
          select: { id: true, name: true }
        },
        country: {
          select: { id: true, name: true, code: true }
        },
        _count: {
          select: { cabangList: true }
        }
      },
      orderBy: { nama: 'asc' }
    });

    const enriched = items.map((item) => {
      const effectiveDoc = this.getEffectiveLegalDoc(item);
      const isExpired5Tahun = this.checkExpired5Years(effectiveDoc.date);
      return {
        ...item,
        isExpired5Tahun,
        legalDocSource: effectiveDoc.source,
        effectiveLegalDocDate: effectiveDoc.date,
        totalCabang: item._count?.cabangList || 0
      };
    });

    if (query.statusDokumen === 'EXPIRED') {
      return enriched.filter((i) => i.isExpired5Tahun);
    }
    if (query.statusDokumen === 'ACTIVE') {
      return enriched.filter((i) => !i.isExpired5Tahun);
    }

    return enriched;
  }

  async findOne(id: string, user: any) {
    const { scope, wilayahId } = user;
    const yayasan = await this.prisma.yayasan.findUnique({
      where: { id },
      include: {
        wilayah: { select: { id: true, name: true } },
        country: { select: { id: true, name: true, code: true } },
        cabangList: {
          select: { id: true, name: true, kode: true, statusIjop: true }
        }
      }
    });

    if (!yayasan) {
      throw new NotFoundException('Data yayasan tidak ditemukan.');
    }

    if (scope === 'WILAYAH' && yayasan.wilayahId !== wilayahId) {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin mengakses yayasan di luar wilayah Anda.');
    }

    if (scope === 'CABANG') {
      const cabang = user.cabangId
        ? await this.prisma.cabang.findUnique({ where: { id: user.cabangId }, select: { wilayahId: true } })
        : null;
      const allowedWilayah = cabang?.wilayahId || wilayahId;
      if (allowedWilayah && yayasan.wilayahId !== allowedWilayah) {
        throw new ForbiddenException('Akses ditolak: Yayasan berada di luar wilayah cabang Anda.');
      }
    }

    const effectiveDoc = this.getEffectiveLegalDoc(yayasan);
    const isExpired5Tahun = this.checkExpired5Years(effectiveDoc.date);

    return {
      ...yayasan,
      isExpired5Tahun,
      legalDocSource: effectiveDoc.source,
      effectiveLegalDocDate: effectiveDoc.date,
      totalCabang: yayasan.cabangList.length
    };
  }

  async create(dto: CreateYayasanDto, user: any) {
    const { scope, wilayahId } = user;
    let targetWilayahId = dto.wilayahId;

    if (scope === 'WILAYAH') {
      targetWilayahId = wilayahId;
    } else if (scope !== 'GLOBAL') {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin membuat data yayasan.');
    }

    if (!targetWilayahId) {
      throw new BadRequestException('Wilayah wajib ditentukan untuk yayasan.');
    }

    const data: any = {
      nama: dto.nama.trim(),
      wilayahId: targetWilayahId,
      ketua: dto.ketua?.trim() || null,
      sekretaris: dto.sekretaris?.trim() || null,
      bendahara: dto.bendahara?.trim() || null,
      ketuaPembina: dto.ketuaPembina?.trim() || null,
      anggotaPembina: dto.anggotaPembina?.trim() || null,
      ketuaPengawas: dto.ketuaPengawas?.trim() || null,
      countryId: dto.countryId || null,
      alamatNegara: dto.alamatNegara?.trim() || 'Indonesia',
      alamatProvId: dto.alamatProvId || null,
      alamatProvName: dto.alamatProvName?.trim() || null,
      alamatKabId: dto.alamatKabId || null,
      alamatKabName: dto.alamatKabName?.trim() || null,
      alamatKecId: dto.alamatKecId || null,
      alamatKecName: dto.alamatKecName?.trim() || null,
      alamatKelId: dto.alamatKelId || null,
      alamatKelName: dto.alamatKelName?.trim() || null,
      alamatJalan: dto.alamatJalan?.trim() || null,
      kodePos: dto.kodePos?.trim() || null,
      noAkteNotaris: dto.noAkteNotaris?.trim() || null,
      namaNotaris: dto.namaNotaris?.trim() || null,
      tanggalBerdiri: this.parseDate(dto.tanggalBerdiri),
      noAkteNotarisPerubahan: dto.noAkteNotarisPerubahan?.trim() || null,
      namaNotarisPerubahan: dto.namaNotarisPerubahan?.trim() || null,
      tanggalAkteNotarisPerubahan: this.parseDate(dto.tanggalAkteNotarisPerubahan),
      noSkKemenkumhamPendirian: dto.noSkKemenkumhamPendirian?.trim() || null,
      noSkKemenkumhamPerubahan: dto.noSkKemenkumhamPerubahan?.trim() || null,
      fileAkteNotarisUrl: dto.fileAkteNotarisUrl?.trim() || null,
      fileSkKemenkumhamPendirianUrl: dto.fileSkKemenkumhamPendirianUrl?.trim() || null,
      fileAkteNotarisPerubahanUrl: dto.fileAkteNotarisPerubahanUrl?.trim() || null,
      fileSkKemenkumhamPerubahanUrl: dto.fileSkKemenkumhamPerubahanUrl?.trim() || null,
      isActive: dto.isActive !== undefined ? dto.isActive : true
    };

    return this.prisma.yayasan.create({
      data,
      include: {
        wilayah: { select: { id: true, name: true } },
        country: { select: { id: true, name: true, code: true } }
      }
    });
  }

  async update(id: string, dto: UpdateYayasanDto, user: any) {
    const existing = await this.findOne(id, user);

    const { scope, wilayahId } = user;
    let targetWilayahId = dto.wilayahId || existing.wilayahId;

    if (scope === 'WILAYAH') {
      targetWilayahId = wilayahId;
    } else if (scope !== 'GLOBAL') {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin mengedit data yayasan.');
    }

    const data: any = {};
    if (dto.nama !== undefined) data.nama = dto.nama.trim();
    if (targetWilayahId !== undefined) data.wilayahId = targetWilayahId;
    if (dto.ketua !== undefined) data.ketua = dto.ketua?.trim() || null;
    if (dto.sekretaris !== undefined) data.sekretaris = dto.sekretaris?.trim() || null;
    if (dto.bendahara !== undefined) data.bendahara = dto.bendahara?.trim() || null;
    if (dto.ketuaPembina !== undefined) data.ketuaPembina = dto.ketuaPembina?.trim() || null;
    if (dto.anggotaPembina !== undefined) data.anggotaPembina = dto.anggotaPembina?.trim() || null;
    if (dto.ketuaPengawas !== undefined) data.ketuaPengawas = dto.ketuaPengawas?.trim() || null;
    if (dto.countryId !== undefined) data.countryId = dto.countryId || null;
    if (dto.alamatNegara !== undefined) data.alamatNegara = dto.alamatNegara?.trim() || 'Indonesia';
    if (dto.alamatProvId !== undefined) data.alamatProvId = dto.alamatProvId || null;
    if (dto.alamatProvName !== undefined) data.alamatProvName = dto.alamatProvName?.trim() || null;
    if (dto.alamatKabId !== undefined) data.alamatKabId = dto.alamatKabId || null;
    if (dto.alamatKabName !== undefined) data.alamatKabName = dto.alamatKabName?.trim() || null;
    if (dto.alamatKecId !== undefined) data.alamatKecId = dto.alamatKecId || null;
    if (dto.alamatKecName !== undefined) data.alamatKecName = dto.alamatKecName?.trim() || null;
    if (dto.alamatKelId !== undefined) data.alamatKelId = dto.alamatKelId || null;
    if (dto.alamatKelName !== undefined) data.alamatKelName = dto.alamatKelName?.trim() || null;
    if (dto.alamatJalan !== undefined) data.alamatJalan = dto.alamatJalan?.trim() || null;
    if (dto.kodePos !== undefined) data.kodePos = dto.kodePos?.trim() || null;
    if (dto.noAkteNotaris !== undefined) data.noAkteNotaris = dto.noAkteNotaris?.trim() || null;
    if (dto.namaNotaris !== undefined) data.namaNotaris = dto.namaNotaris?.trim() || null;
    if (dto.tanggalBerdiri !== undefined) data.tanggalBerdiri = this.parseDate(dto.tanggalBerdiri);
    if (dto.noAkteNotarisPerubahan !== undefined) data.noAkteNotarisPerubahan = dto.noAkteNotarisPerubahan?.trim() || null;
    if (dto.namaNotarisPerubahan !== undefined) data.namaNotarisPerubahan = dto.namaNotarisPerubahan?.trim() || null;
    if (dto.tanggalAkteNotarisPerubahan !== undefined) data.tanggalAkteNotarisPerubahan = this.parseDate(dto.tanggalAkteNotarisPerubahan);
    if (dto.noSkKemenkumhamPendirian !== undefined) data.noSkKemenkumhamPendirian = dto.noSkKemenkumhamPendirian?.trim() || null;
    if (dto.noSkKemenkumhamPerubahan !== undefined) data.noSkKemenkumhamPerubahan = dto.noSkKemenkumhamPerubahan?.trim() || null;
    if (dto.fileAkteNotarisUrl !== undefined) data.fileAkteNotarisUrl = dto.fileAkteNotarisUrl?.trim() || null;
    if (dto.fileSkKemenkumhamPendirianUrl !== undefined) data.fileSkKemenkumhamPendirianUrl = dto.fileSkKemenkumhamPendirianUrl?.trim() || null;
    if (dto.fileAkteNotarisPerubahanUrl !== undefined) data.fileAkteNotarisPerubahanUrl = dto.fileAkteNotarisPerubahanUrl?.trim() || null;
    if (dto.fileSkKemenkumhamPerubahanUrl !== undefined) data.fileSkKemenkumhamPerubahanUrl = dto.fileSkKemenkumhamPerubahanUrl?.trim() || null;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const updated = await this.prisma.yayasan.update({
      where: { id },
      data,
      include: {
        wilayah: { select: { id: true, name: true } },
        country: { select: { id: true, name: true, code: true } }
      }
    });

    // Sinkronkan namaYayasan dan ketuaYayasan pada cabang binaan jika nama / ketua berubah
    if (dto.nama !== undefined || dto.ketua !== undefined) {
      await this.prisma.cabang.updateMany({
        where: { yayasanId: id },
        data: {
          ...(dto.nama !== undefined ? { namaYayasan: updated.nama } : {}),
          ...(dto.ketua !== undefined ? { ketuaYayasan: updated.ketua || '' } : {})
        }
      });
    }

    return updated;
  }

  async delete(id: string, user: any) {
    const existing = await this.findOne(id, user);

    const { scope } = user;
    if (scope !== 'GLOBAL' && scope !== 'WILAYAH') {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin menghapus data yayasan.');
    }

    if (existing.totalCabang > 0) {
      throw new BadRequestException(
        `Tidak dapat menghapus yayasan '${existing.nama}' karena masih menaungi ${existing.totalCabang} cabang pesantren.`
      );
    }

    await this.prisma.yayasan.delete({
      where: { id }
    });

    return { success: true, message: `Yayasan '${existing.nama}' berhasil dihapus.` };
  }

  async uploadDokumen(file: Express.Multer.File, user: any) {
    const { scope } = user;
    if (scope !== 'GLOBAL' && scope !== 'WILAYAH') {
      throw new ForbiddenException('Akses ditolak: Anda tidak memiliki izin mengunggah dokumen yayasan.');
    }

    if (!file) {
      throw new BadRequestException('File berkas dokumen wajib diunggah.');
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const allowed = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
    const allowedMimes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowed.includes(ext) || !allowedMimes.includes(mime)) {
      throw new BadRequestException(`Format berkas tidak didukung (${ext || mime || 'unknown'}). Harap gunakan file PDF atau Gambar (JPG/PNG/WEBP).`);
    }

    const filename = `yayasan_${Date.now()}_${Math.random().toString(36).substring(2, 8)}${ext}`;
    const objectKey = `yayasan/${filename}`;

    try {
      await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);
    } catch (err) {
      console.warn('MinIO upload warning, falling back to local storage:', err);
      const localDir = path.resolve(process.cwd(), 'uploads/yayasan');
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      fs.writeFileSync(path.join(localDir, filename), file.buffer);
    }

    const sizeKb = Math.round(file.size / 1024);
    const ukuranDokumen = sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`;

    return {
      url: `/uploads/yayasan/${filename}`,
      filename: file.originalname,
      ukuranDokumen,
    };
  }
}
