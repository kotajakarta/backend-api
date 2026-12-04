import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
  Inject,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import path from 'path';
import { AccessControlGuard } from '../../../common/guards/access-control.guard.js';
import { AllowCookieAuth, RequirePermission } from '../../../common/decorators/access-control.decorator.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { UjianService } from './ujian.service.js';
import {
  CreatePeriodeUjianDto,
  UpdatePeriodeUjianDto,
  CreateJadwalUjianDto,
  UpdateJadwalUjianDto,
  UpsertBapUjianDto,
  UpsertBapUjianHarianDto,
  DeleteBapPhotoDto,
  DeleteBapDocumentDto,
} from './dto/ujian.dto.js';

@Controller('formal/ujian')
@UseGuards(AccessControlGuard)
export class UjianController {
  constructor(
    @Inject(UjianService) private readonly ujianService: UjianService,
    @Inject(MinioService) private readonly minioService: MinioService,
  ) {}

  @Get('dashboard')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getDashboard(
    @Req() req: any,
    @Query('periodeId') periodeId?: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('cabangId') cabangId?: string,
    @Query('kelasId') kelasId?: string,
  ) {
    return this.ujianService.getDashboard({ periodeId, wilayahId, cabangId, kelasId }, req.user);
  }

  @Get('kartu-ujian/export-data')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getKartuUjianExportData(
    @Req() req: any,
    @Query('cabangId') cabangId?: string,
    @Query('wilayahId') wilayahId?: string,
  ) {
    return this.ujianService.getKartuUjianExportData({ cabangId, wilayahId }, req.user);
  }

  // ── PERIODE UJIAN ──

  @Get('periode')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getPeriodes() {
    return this.ujianService.getPeriodes();
  }

  @Post('periode')
  @RequirePermission('RAPOR_MUADALAH', 'create')
  async createPeriode(@Body() dto: CreatePeriodeUjianDto, @Req() req: any) {
    return this.ujianService.createPeriode(dto, req.user);
  }

  @Put('periode/:id')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async updatePeriode(
    @Param('id') id: string,
    @Body() dto: UpdatePeriodeUjianDto,
    @Req() req: any,
  ) {
    return this.ujianService.updatePeriode(id, dto, req.user);
  }

  @Delete('periode/:id')
  @RequirePermission('RAPOR_MUADALAH', 'delete')
  async deletePeriode(@Param('id') id: string, @Req() req: any) {
    return this.ujianService.deletePeriode(id, req.user);
  }

  // ── JADWAL UJIAN ──

  @Get('jadwal')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getJadwals(
    @Query('periodeId') periodeId?: string,
    @Query('tingkat') tingkat?: string,
  ) {
    return this.ujianService.getJadwals({ periodeId, tingkat });
  }

  @Post('jadwal')
  @RequirePermission('RAPOR_MUADALAH', 'create')
  async createJadwal(@Body() dto: CreateJadwalUjianDto, @Req() req: any) {
    return this.ujianService.createJadwal(dto, req.user);
  }

  @Put('jadwal/:id')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async updateJadwal(
    @Param('id') id: string,
    @Body() dto: UpdateJadwalUjianDto,
    @Req() req: any,
  ) {
    return this.ujianService.updateJadwal(id, dto, req.user);
  }

  @Delete('jadwal/:id')
  @RequirePermission('RAPOR_MUADALAH', 'delete')
  async deleteJadwal(@Param('id') id: string, @Req() req: any) {
    return this.ujianService.deleteJadwal(id, req.user);
  }

  // ── BAP UJIAN ──

  @Get('bap/photo/:filename')
  @AllowCookieAuth()
  async serveBapPhoto(@Param('filename') filename: string, @Res() res: Response) {
    const safeFilename = path.basename(filename);
    const key = `ujian-bap/${safeFilename}`;

    const stat = await this.minioService.statObject(key);
    if (stat) {
      const stream = await this.minioService.getObjectStream(key);
      const mimeType = this.minioService.getMimeType(safeFilename);
      res.removeHeader('X-Frame-Options');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Content-Type', mimeType);
      return stream.pipe(res);
    }

    throw new BadRequestException('Foto BAP ujian tidak ditemukan.');
  }

  @Get('bap/detail')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getBapDetail(
    @Req() req: any,
    @Query('jadwalUjianId') jadwalUjianId: string,
    @Query('kelasId') kelasId: string,
  ) {
    return this.ujianService.getBapDetail(jadwalUjianId, kelasId, req.user);
  }

  @Get('bap')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getBapSlots(
    @Req() req: any,
    @Query('periodeId') periodeId?: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('cabangId') cabangId?: string,
    @Query('kelasId') kelasId?: string,
    @Query('tingkat') tingkat?: string,
  ) {
    return this.ujianService.getBapSlots(
      { periodeId, wilayahId, cabangId, kelasId, tingkat },
      req.user,
    );
  }

  @Put('bap')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async upsertBap(@Body() dto: UpsertBapUjianDto, @Req() req: any) {
    return this.ujianService.upsertBap(dto, req.user);
  }

  @Post('bap/:bapId/photos/batch')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  @UseInterceptors(
    FilesInterceptor('files', 20, {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadBapPhotos(
    @Param('bapId') bapId: string,
    @UploadedFiles() files: any[],
    @Req() req: any,
  ) {
    return this.ujianService.uploadBapPhotos(bapId, files, req.user);
  }

  @Post('bap/:bapId/photos')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadBapPhoto(
    @Param('bapId') bapId: string,
    @UploadedFile() file: any,
    @Req() req: any,
  ) {
    return this.ujianService.uploadBapPhoto(bapId, file, req.user);
  }

  @Delete('bap/:bapId/photos')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async deleteBapPhoto(
    @Param('bapId') bapId: string,
    @Body() dto: DeleteBapPhotoDto,
    @Req() req: any,
  ) {
    return this.ujianService.deleteBapPhoto(bapId, dto.photoUrl, req.user);
  }

  @Post('bap/:bapId/documents/:category')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  @UseInterceptors(
    FilesInterceptor('files', 5, {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async uploadBapDocuments(
    @Param('bapId') bapId: string,
    @Param('category') category: string,
    @UploadedFiles() files: any[],
    @Req() req: any,
  ) {
    return this.ujianService.uploadBapDocuments(bapId, category, files, req.user);
  }

  @Delete('bap/:bapId/documents/:category')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async deleteBapDocument(
    @Param('bapId') bapId: string,
    @Param('category') category: string,
    @Body() dto: DeleteBapDocumentDto,
    @Req() req: any,
  ) {
    return this.ujianService.deleteBapDocument(bapId, category, dto.fileUrl, req.user);
  }

  // ── BAP UJIAN HARIAN (PER HARI × CABANG) ──

  @Get('bap-harian/detail')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getBapHarianDetail(
    @Req() req: any,
    @Query('periodeId') periodeId: string,
    @Query('cabangId') cabangId: string,
    @Query('tanggal') tanggal: string,
  ) {
    return this.ujianService.getBapHarianDetail(periodeId, cabangId, tanggal, req.user);
  }

  @Get('bap-harian')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getBapHarianSlots(
    @Req() req: any,
    @Query('periodeId') periodeId?: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('cabangId') cabangId?: string,
    @Query('kelasId') kelasId?: string,
  ) {
    return this.ujianService.getBapHarianSlots({ periodeId, wilayahId, cabangId, kelasId }, req.user);
  }

  @Put('bap-harian')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async upsertBapHarian(@Body() dto: UpsertBapUjianHarianDto, @Req() req: any) {
    return this.ujianService.upsertBapHarian(dto, req.user);
  }

  @Post('bap-harian/:bapHarianId/documents/:category')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  @UseInterceptors(
    FilesInterceptor('files', 15, {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async uploadBapHarianDocuments(
    @Param('bapHarianId') bapHarianId: string,
    @Param('category') category: string,
    @UploadedFiles() files: any[],
    @Req() req: any,
  ) {
    return this.ujianService.uploadBapHarianDocuments(bapHarianId, category, files, req.user);
  }

  @Delete('bap-harian/:bapHarianId/documents/:category')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async deleteBapHarianDocument(
    @Param('bapHarianId') bapHarianId: string,
    @Param('category') category: string,
    @Body() dto: DeleteBapDocumentDto,
    @Req() req: any,
  ) {
    return this.ujianService.deleteBapHarianDocument(bapHarianId, category, dto.fileUrl, req.user);
  }

  @Post('bap-harian/:bapHarianId/photos/batch')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  @UseInterceptors(
    FilesInterceptor('files', 20, {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadBapHarianPhotos(
    @Param('bapHarianId') bapHarianId: string,
    @UploadedFiles() files: any[],
    @Req() req: any,
  ) {
    return this.ujianService.uploadBapHarianPhotos(bapHarianId, files, req.user);
  }

  @Delete('bap-harian/:bapHarianId/photos')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async deleteBapHarianPhoto(
    @Param('bapHarianId') bapHarianId: string,
    @Body() dto: DeleteBapPhotoDto,
    @Req() req: any,
  ) {
    return this.ujianService.deleteBapHarianPhoto(bapHarianId, dto.photoUrl, req.user);
  }

  // ── LAMPIRAN UJIAN ──

  @Get('lampiran/file/:filename')
  @AllowCookieAuth()
  async serveLampiranFile(@Param('filename') filename: string, @Res() res: Response) {
    const safeFilename = path.basename(filename);
    const key = `ujian-lampiran/${safeFilename}`;

    const stat = await this.minioService.statObject(key);
    if (stat) {
      const stream = await this.minioService.getObjectStream(key);
      const mimeType = this.minioService.getMimeType(safeFilename);
      res.removeHeader('X-Frame-Options');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Content-Type', mimeType);
      return stream.pipe(res);
    }

    throw new BadRequestException('File lampiran ujian tidak ditemukan.');
  }

  @Get('lampiran')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getLampiran(@Query('periodeId') periodeId?: string) {
    return this.ujianService.getLampiran(periodeId);
  }

  @Get('lampiran/absensi-otomatis')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getLampiranAbsensiOtomatis(
    @Req() req: any,
    @Query('periodeId') periodeId: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('cabangId') cabangId?: string,
    @Query('kelasId') kelasId?: string,
  ) {
    return this.ujianService.getLampiranAbsensiOtomatis(
      { periodeId, wilayahId, cabangId, kelasId },
      req.user,
    );
  }

  @Post('lampiran')
  @RequirePermission('RAPOR_MUADALAH', 'create')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 15 * 1024 * 1024 },
    }),
  )
  async uploadLampiran(
    @UploadedFile() file: any,
    @Body() body: { periodeId: string; judul: string; kategori?: string; deskripsi?: string },
    @Req() req: any,
  ) {
    return this.ujianService.uploadLampiran(body, file, req.user);
  }

  @Delete('lampiran/:id')
  @RequirePermission('RAPOR_MUADALAH', 'delete')
  async deleteLampiran(@Param('id') id: string, @Req() req: any) {
    return this.ujianService.deleteLampiran(id, req.user);
  }
}
