import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, UseInterceptors, UploadedFile, Res, Inject, BadRequestException, Request } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import * as path from 'path';
import * as fs from 'fs';
import { PengaturanService } from './pengaturan.service.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { AccessControlGuard } from '../../../common/guards/access-control.guard.js';
import { RequireScope, RequirePermission } from '../../../common/decorators/access-control.decorator.js';

@Controller('pengaturan')
export class PengaturanController {
  constructor(
    @Inject(PengaturanService) private readonly pengaturanService: PengaturanService,
    @Inject(MinioService) private readonly minioService: MinioService
  ) {}


  // --- MAINTENANCE MODE ---
  @Get('maintenance')
  getMaintenanceSettings() {
    return this.pengaturanService.getMaintenanceSettings();
  }

  @Put('maintenance')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_MODUL', 'update')
  updateMaintenanceSettings(
    @Request() req: any,
    @Body()
    data: {
      isActive?: boolean;
      title?: string;
      message?: string;
      scheduledStartAt?: string | null;
      scheduledEndAt?: string | null;
      noticeMinutesBefore?: number;
      allowSuperadminBypass?: boolean;
    },
  ) {
    return this.pengaturanService.updateMaintenanceSettings(data, req.user);
  }

  // --- MODUL SYSTEM (FEATURE TOGGLES & CCTV PROTECTION) ---
  @Get('modules')
  getModuleSettings() {
    return this.pengaturanService.getPublicModuleSettings();
  }

  @Put('modules')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_MODUL', 'update')
  updateModuleSettings(
    @Body()
    data: {
      portalWalsanEnabled?: boolean;
      raporMuadalahEnabled?: boolean;
      bankSoalEnabled?: boolean;
      beasiswaTurkiyeEnabled?: boolean;
      ljkActiveMode?: 'TRY_OUT' | 'UJIAN_ASLI';
      ljkBulkPdfEnabled?: boolean;
      cctvProtectionEnabled?: boolean;
      cctvPin?: string;
      walsanCctvEnabled?: boolean;
      walsanRaporEnabled?: boolean;
      walsanKehadiranEnabled?: boolean;
      walsanIzinEnabled?: boolean;
      walsanPengumumanEnabled?: boolean;
      walsanEditBiodataEnabled?: boolean;
      cabangCctvEnabled?: boolean;
      cabangIzinEnabled?: boolean;
      cabangWalsanListEnabled?: boolean;
      cabangEditBiodataMap?: Record<string, boolean>;
    },
  ) {
    return this.pengaturanService.updateModuleSettings(data);
  }

  @Put('modules/cabang-edit-biodata')
  @UseGuards(AccessControlGuard)
  @RequireScope('CABANG')
  @RequirePermission('PENGATURAN_MODUL', 'update')
  updateCabangEditBiodata(
    @Request() req: any,
    @Body() body: { cabangId?: string; isEnabled: boolean },
  ) {
    const targetCabangId = req.user.scope === 'CABANG' ? req.user.cabangId : body.cabangId;
    if (!targetCabangId) {
      throw new BadRequestException('ID Cabang tidak valid');
    }
    return this.pengaturanService.updateCabangEditBiodata(targetCabangId, body.isEnabled);
  }

  @Post('cctv/verify-pin')
  verifyCctvPin(@Body() body: { pin: string }) {
    return this.pengaturanService.verifyCctvPin(body.pin);
  }

  // --- AKADEMIK ---
  @Get('akademik')
  @UseGuards(AccessControlGuard)
  getPengaturanAkademik() {
    return this.pengaturanService.getPengaturanAkademik();
  }

  @Put('akademik')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_AKADEMIK', 'update')
  updatePengaturanAkademik(@Body() data: { semesterAktif: string, tahunAjaran: string, kodeDaftarUlang?: string }) {
    return this.pengaturanService.updatePengaturanAkademik(data);
  }

  // --- PENGUMUMAN ---
  @Get('pengumuman')
  @UseGuards(AccessControlGuard)
  getPengumuman() {
    return this.pengaturanService.getPengumuman();
  }

  @Post('pengumuman')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_PENGUMUMAN', 'create')
  createPengumuman(@Body() data: { title: string, content: string, links?: any[], isActive?: boolean, showPopup?: boolean }) {
    return this.pengaturanService.createPengumuman(data);
  }

  @Put('pengumuman/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_PENGUMUMAN', 'update')
  updatePengumuman(@Param('id') id: string, @Body() data: { title?: string, content?: string, links?: any[], isActive?: boolean, showPopup?: boolean }) {
    return this.pengaturanService.updatePengumuman(id, data);
  }

  @Delete('pengumuman/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_PENGUMUMAN', 'delete')
  deletePengumuman(@Param('id') id: string) {
    return this.pengaturanService.deletePengumuman(id);
  }

  // --- KALENDER ---
  @Get('kalender')
  @UseGuards(AccessControlGuard)
  getKalender() {
    return this.pengaturanService.getKalender();
  }

  @Post('kalender')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_KALENDER', 'create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  uploadKalender(@UploadedFile() file: any, @Body('title') title: string) {
    if (!file) throw new BadRequestException('File is required');

    // Size check: Max 25MB
    const MAX_SIZE = 25 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      throw new BadRequestException('Ukuran file melebihi batas 25MB');
    }

    // Extension & MIME check
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.pdf', '.webp'];
    const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf', 'image/webp'];
    if (!allowedExtensions.includes(ext) || !allowedMimes.includes(mime)) {
      throw new BadRequestException('Hanya berkas format .pdf, .jpg, .jpeg, .png, dan .webp yang diperbolehkan');
    }

    return this.pengaturanService.uploadKalender(file, title);
  }

  @Get('uploads/:filename')
  @UseGuards(AccessControlGuard)
  async serveFile(@Param('filename') filename: string, @Res() res: Response) {
    const safeFilename = path.basename(filename);

    // Cek di MinIO (coba direct key atau prefix kalender/)
    const keysToCheck = [`kalender/${safeFilename}`, safeFilename];
    for (const key of keysToCheck) {
      const stat = await this.minioService.statObject(key);
      if (stat) {
        const stream = await this.minioService.getObjectStream(key);
        const mimeType = this.minioService.getMimeType(safeFilename);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
        return stream.pipe(res);
      }
    }

    // Fallback: local disk
    const uploadDir = path.join(process.cwd(), 'uploads');
    const filePath = path.join(uploadDir, safeFilename);

    if (fs.existsSync(filePath)) {
      const ext = path.extname(safeFilename).toLowerCase();
      const fileBuffer = fs.readFileSync(filePath);

      res.setHeader('Cache-Control', 'public, max-age=3600');

      if (ext === '.pdf') {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline; filename="' + safeFilename + '"');
        return res.send(fileBuffer);
      } else if (ext === '.png') {
        res.setHeader('Content-Type', 'image/png');
        return res.send(fileBuffer);
      } else if (ext === '.jpg' || ext === '.jpeg') {
        res.setHeader('Content-Type', 'image/jpeg');
        return res.send(fileBuffer);
      }
      return res.sendFile(filePath);
    }
    return res.status(404).send('File not found');
  }


  @Delete('kalender/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_KALENDER', 'delete')
  deleteKalender(@Param('id') id: string) {
    return this.pengaturanService.deleteKalender(id);
  }
}
