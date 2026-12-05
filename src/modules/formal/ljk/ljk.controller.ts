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
  Inject,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { AccessControlGuard } from '../../../common/guards/access-control.guard.js';
import { AllowCookieAuth, RequirePermission } from '../../../common/decorators/access-control.decorator.js';
import { MinioService } from '../../../common/minio/minio.service.js';
import { LjkService } from './ljk.service.js';
import { ScanLjkDto } from './dto/scan-ljk.dto.js';
import { ConfirmLjkDto } from './dto/confirm-ljk.dto.js';
import { ConfirmBulkLjkDto } from './dto/confirm-bulk-ljk.dto.js';
import { UpdateLjkDto } from './dto/update-ljk.dto.js';
import path from 'path';

@Controller('formal/ljk')
@UseGuards(AccessControlGuard)
export class LjkController {
  constructor(
    @Inject(LjkService) private readonly ljkService: LjkService,
    @Inject(MinioService) private readonly minioService: MinioService,
  ) {}

  /**
   * Endpoint upload scan gambar LJK untuk diproses OMR (Preview)
   */
  @Post('scan')
  @RequirePermission('RAPOR_MUADALAH', 'create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  async scanLjk(
    @UploadedFile() file: any,
    @Body() dto: ScanLjkDto,
    @Req() req: any,
  ) {
    if (!file) throw new BadRequestException('File gambar LJK wajib diunggah.');

    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp'];
    const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowedExtensions.includes(ext) || !allowedMimes.includes(mime)) {
      throw new BadRequestException('Format file harus berupa gambar (.jpg, .jpeg, .png, .webp).');
    }

    return this.ljkService.scanLjkFile(file, dto, req.user);
  }

  /**
   * Endpoint simpan hasil verifikasi / edit formulir LJK ke database
   */
  @Post('confirm')
  @RequirePermission('RAPOR_MUADALAH', 'create')
  async confirmLjk(@Body() dto: ConfirmLjkDto, @Req() req: any) {
    return this.ljkService.confirmLjkResult(dto, req.user);
  }

  /**
   * Endpoint simpan hasil verifikasi LJK secara masal (Bulk Confirm)
   */
  @Post('confirm-bulk')
  @RequirePermission('RAPOR_MUADALAH', 'create')
  async confirmBulkLjk(@Body() dto: ConfirmBulkLjkDto, @Req() req: any) {
    return this.ljkService.confirmBulkLjkResults(dto.items, req.user);
  }

  /**
   * Endpoint ringkasan KPI & opsi filter hasil LJK
   */
  @Get('summary')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getLjkSummary(
    @Req() req: any,
    @Query('kodeCabang') kodeCabang?: string,
    @Query('cabangId') cabangId?: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('mapel') mapel?: string,
    @Query('kelas') kelas?: string,
    @Query('semester') semester?: string,
    @Query('tipeUjian') tipeUjian?: string,
    @Query('questionBankId') questionBankId?: string,
    @Query('search') search?: string,
  ) {
    return this.ljkService.getLjkSummary(
      { kodeCabang, cabangId, wilayahId, mapel, kelas, semester, tipeUjian, questionBankId, search },
      req.user,
    );
  }

  /**
   * Endpoint analitik distribusi skor & butir soal LJK
   */
  @Get('analytics')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getLjkAnalytics(
    @Req() req: any,
    @Query('questionBankId') questionBankId?: string,
    @Query('mataPelajaranId') mataPelajaranId?: string,
    @Query('kelasId') kelasId?: string,
    @Query('kelas') kelas?: string,
    @Query('mapel') mapel?: string,
    @Query('semester') semester?: string,
    @Query('tipeUjian') tipeUjian?: string,
    @Query('cabangId') cabangId?: string,
    @Query('wilayahId') wilayahId?: string,
  ) {
    return this.ljkService.getLjkAnalytics(
      { questionBankId, mataPelajaranId, kelasId, kelas, mapel, semester, tipeUjian, cabangId, wilayahId },
      req.user,
    );
  }

  /**
   * Endpoint export daftar nilai hasil LJK terfilter
   */
  @Get('export')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async exportLjkResults(
    @Req() req: any,
    @Query('kodeCabang') kodeCabang?: string,
    @Query('cabangId') cabangId?: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('mapel') mapel?: string,
    @Query('kelas') kelas?: string,
    @Query('semester') semester?: string,
    @Query('tipeUjian') tipeUjian?: string,
    @Query('search') search?: string,
  ) {
    return this.ljkService.exportLjkResults(
      { kodeCabang, cabangId, wilayahId, mapel, kelas, semester, tipeUjian, search },
      req.user,
    );
  }

  /**
   * Endpoint pencarian siswa formal terdaftar untuk pemilihan manual pada scan LJK
   */
  @Get('students')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async searchStudentsForLjk(
    @Req() req: any,
    @Query('search') search?: string,
    @Query('kodeCabang') kodeCabang?: string,
    @Query('limit') limit?: string,
  ) {
    return this.ljkService.searchStudentsForLjk(
      {
        search,
        kodeCabang,
        limit: limit ? Number(limit) : undefined,
      },
      req.user,
    );
  }

  /**
   * Endpoint riwayat hasil LJK
   */
  @Get()
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getLjkResults(
    @Req() req: any,
    @Query('kodeCabang') kodeCabang?: string,
    @Query('cabangId') cabangId?: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('mapel') mapel?: string,
    @Query('kelas') kelas?: string,
    @Query('semester') semester?: string,
    @Query('tipeUjian') tipeUjian?: string,
    @Query('questionBankId') questionBankId?: string,
    @Query('nisn') nisn?: string,
    @Query('search') search?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.ljkService.getLjkResults(
      {
        kodeCabang,
        cabangId,
        wilayahId,
        mapel,
        kelas,
        semester,
        tipeUjian,
        questionBankId,
        nisn,
        search,
        sortBy,
        sortOrder,
        page,
        limit,
      },
      req.user,
    );
  }

  /**
   * Endpoint serve file foto scan LJK
   */
  @Get('image/:filename')
  @AllowCookieAuth()
  async serveLjkImage(@Param('filename') filename: string, @Res() res: Response) {
    const safeFilename = path.basename(filename);
    const key = `ljk/${safeFilename}`;

    const stat = await this.minioService.statObject(key);
    if (stat) {
      const stream = await this.minioService.getObjectStream(key);
      const mimeType = this.minioService.getMimeType(safeFilename);
      res.removeHeader('X-Frame-Options');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Content-Type', mimeType);
      return stream.pipe(res);
    }

    throw new BadRequestException('Gambar LJK tidak ditemukan.');
  }

  /**
   * Endpoint detail satu lembar LJK beserta kunci jawaban
   */
  @Get(':id')
  @RequirePermission('RAPOR_MUADALAH', 'read')
  async getLjkResultById(@Param('id') id: string, @Req() req: any) {
    return this.ljkService.getLjkResultById(id, req.user);
  }

  /**
   * Update hasil koreksi manual
   */
  @Put(':id')
  @RequirePermission('RAPOR_MUADALAH', 'update')
  async updateLjkResult(
    @Param('id') id: string,
    @Body() dto: UpdateLjkDto,
    @Req() req: any,
  ) {
    return this.ljkService.updateLjkResult(id, dto, req.user);
  }

  /**
   * Hapus riwayat koreksi LJK
   */
  @Delete(':id')
  @RequirePermission('RAPOR_MUADALAH', 'delete')
  async deleteLjkResult(@Param('id') id: string, @Req() req: any) {
    return this.ljkService.deleteLjkResult(id, req.user);
  }
}
