import { BadRequestException, Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request, UseInterceptors, UploadedFiles, Res, Inject, ForbiddenException } from '@nestjs/common';
import { FilesInterceptor, AnyFilesInterceptor } from '@nestjs/platform-express';
import { KegiatanService } from './kegiatan.service.js';
import { MinioService } from '../../common/minio/minio.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { AllowCookieAuth, RequireScope, RequirePermission } from '../../common/decorators/access-control.decorator.js';
import { Response, Request as ExpressRequest } from 'express';
import multer from 'multer';
import * as path from 'path';
import * as fs from 'fs';

const uploadDir = path.join(process.cwd(), 'uploads/kegiatan');

const storage = multer.memoryStorage();

const ALLOWED_KEGIATAN_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
]);

const ALLOWED_KEGIATAN_EXTS = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.doc',
  '.docx',
]);

const uploadOptions: any = {
  storage,
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB
    files: 10, // Cap file count so AnyFilesInterceptor endpoints can't buffer unlimited files in memory at once
  },
  fileFilter: (req: ExpressRequest, file: any, cb: any) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (ALLOWED_KEGIATAN_MIMES.has(mime) && ALLOWED_KEGIATAN_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(
        new BadRequestException(
          'Format berkas tidak didukung. Hanya PDF, Dokumen Word (DOC/DOCX), dan Gambar (JPG/PNG/WEBP/GIF) yang diperbolehkan.',
        ),
        false,
      );
    }
  },
};

@Controller('kegiatan')
export class KegiatanController {
  constructor(
    @Inject(KegiatanService) private readonly kegiatanService: KegiatanService,
    @Inject(MinioService) private readonly minioService: MinioService
  ) {}


  // === ENDPOINT JENIS KEGIATAN ===

  @Get('jenis')
  @UseGuards(AccessControlGuard)
  async getJenisAll() {
    return this.kegiatanService.findJenisAll();
  }

  @Post('jenis')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_TEMPLATES', 'create')
  async createJenis(@Request() req: any, @Body() body: any) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin Pusat (GLOBAL) yang bisa mengelola jenis kegiatan.');
    }
    return this.kegiatanService.createJenis(body);
  }

  @Put('jenis/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_TEMPLATES', 'update')
  async updateJenis(@Param('id') id: string, @Request() req: any, @Body() body: any) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin Pusat (GLOBAL) yang bisa mengelola jenis kegiatan.');
    }
    return this.kegiatanService.updateJenis(id, body);
  }

  @Delete('jenis/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_TEMPLATES', 'delete')
  async deleteJenis(@Param('id') id: string, @Request() req: any) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin Pusat (GLOBAL) yang bisa mengelola jenis kegiatan.');
    }
    return this.kegiatanService.removeJenis(id);
  }


  // === ENDPOINT TEMPLATE KEGIATAN (Dengan Multi-Upload File dari Pusat) ===

  @Get('templates')
  @UseGuards(AccessControlGuard)
  async getTemplatesAll() {
    return this.kegiatanService.findTemplateAll();
  }

  @Post('templates')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_TEMPLATES', 'create')
  @UseInterceptors(FilesInterceptor('files', 10, uploadOptions))
  async createTemplate(
    @Request() req: any,
    @Body() body: any,
    @UploadedFiles() files: any[]
  ) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin Pusat (GLOBAL) yang bisa mengelola template kegiatan.');
    }
    return this.kegiatanService.createTemplate(body, files);
  }

  @Put('templates/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_TEMPLATES', 'update')
  @UseInterceptors(FilesInterceptor('files', 10, uploadOptions))
  async updateTemplate(
    @Param('id') id: string,
    @Request() req: any,
    @Body() body: any,
    @UploadedFiles() files: any[]
  ) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin Pusat (GLOBAL) yang bisa mengelola template kegiatan.');
    }
    return this.kegiatanService.updateTemplate(id, body, files);
  }

  @Delete('templates/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_TEMPLATES', 'delete')
  async deleteTemplate(@Param('id') id: string, @Request() req: any) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin Pusat (GLOBAL) yang bisa mengelola template kegiatan.');
    }
    return this.kegiatanService.removeTemplate(id);
  }

  @Delete('templates/dokumen/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_TEMPLATES', 'delete')
  async deleteTemplateDokumen(@Param('id') id: string, @Request() req: any) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya admin Pusat (GLOBAL) yang bisa mengelola template kegiatan.');
    }
    return this.kegiatanService.removeTemplateDokumen(id);
  }


  // === ENDPOINT BAP KEGIATAN CABANG (Dengan Multi-Upload File dari Cabang) ===

  @Post()
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_KEGIATAN', 'create')
  @UseInterceptors(AnyFilesInterceptor(uploadOptions))
  async create(
    @Request() req: any,
    @Body() body: any,
    @UploadedFiles() files: any[]
  ) {
    return this.kegiatanService.create(body, files, req.user);
  }

  @Get()
  @UseGuards(AccessControlGuard)
  async findAll(@Request() req: any) {
    return this.kegiatanService.findAll(req.user);
  }

  @Post('tidak-bisa-bap')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_KEGIATAN', 'create')
  async markTidakBisaBap(@Request() req: any, @Body() body: { templateId: string; alasan: string; cabangId?: string }) {
    return this.kegiatanService.markTidakBisaBap(body, req.user);
  }

  @Post(':id/confirm')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_KEGIATAN', 'update')
  async confirmKegiatan(@Param('id') id: string, @Request() req: any) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Only Pusat (GLOBAL) can confirm Kegiatan BAP receipt');
    }
    return this.kegiatanService.confirmKegiatan(id, req.user.id);
  }

  @Post(':id/unconfirm')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_KEGIATAN', 'update')
  async unconfirmKegiatan(@Param('id') id: string, @Request() req: any) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Pusat (GLOBAL) yang dapat membatalkan konfirmasi BAP.');
    }
    return this.kegiatanService.unconfirmKegiatan(id);
  }

  @Get('stats')
  @UseGuards(AccessControlGuard)
  async getStats(@Query('templateId') templateId: string, @Request() req: any) {
    return this.kegiatanService.getDashboardStats(req.user, templateId);
  }

  @Post('stats/sync')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('BAP_KEGIATAN', 'update')
  async syncStats(@Query('templateId') templateId?: string) {
    return this.kegiatanService.syncRekap(templateId);
  }

  @Get(':id')
  @UseGuards(AccessControlGuard)
  async findOne(@Param('id') id: string, @Request() req: any) {
    return this.kegiatanService.findOne(id, req.user);
  }

  @Put(':id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_KEGIATAN', 'update')
  @UseInterceptors(AnyFilesInterceptor(uploadOptions))
  async update(
    @Param('id') id: string,
    @Request() req: any,
    @Body() body: any,
    @UploadedFiles() files: any[]
  ) {
    return this.kegiatanService.update(id, body, files, req.user);
  }

  @Delete('dokumen/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_KEGIATAN', 'manageFiles')
  async removeDokumen(@Param('id') id: string, @Request() req: any) {
    return this.kegiatanService.removeKegiatanDokumen(id, req.user);
  }

  @Delete(':id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('BAP_KEGIATAN', 'delete')
  async remove(@Param('id') id: string, @Request() req: any) {
    return this.kegiatanService.remove(id, req.user);
  }

  @Get('uploads/:filename')
  @UseGuards(AccessControlGuard)
  @AllowCookieAuth()
  async serveFile(@Param('filename') filename: string, @Res() res: Response) {
    const safeFilename = path.basename(filename);

    // Cek di MinIO (kegiatan/${safeFilename} atau ${safeFilename})
    const keysToCheck = [`kegiatan/${safeFilename}`, safeFilename];
    for (const key of keysToCheck) {
      const stat = await this.minioService.statObject(key);
      if (stat) {
        const stream = await this.minioService.getObjectStream(key);
        const mimeType = this.minioService.getMimeType(safeFilename);
        res.removeHeader('X-Frame-Options');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
        return stream.pipe(res);
      }
    }

    const filePath = path.join(uploadDir, safeFilename);
    if (fs.existsSync(filePath)) {
      res.removeHeader('X-Frame-Options');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.sendFile(filePath);
    }
    return res.status(404).send('File not found');
  }

}
