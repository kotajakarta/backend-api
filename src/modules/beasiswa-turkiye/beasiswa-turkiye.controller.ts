import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Request,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response as ExpressResponse } from 'express';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequirePermission } from '../../common/decorators/access-control.decorator.js';
import { BeasiswaTurkiyeService } from './beasiswa-turkiye.service.js';
import { MAX_BERKAS_TURKIYE_BYTES } from './beasiswa-turkiye.storage.js';
import {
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

@Controller('beasiswa-turkiye')
@UseGuards(AccessControlGuard)
export class BeasiswaTurkiyeController {
  constructor(@Inject(BeasiswaTurkiyeService) private readonly service: BeasiswaTurkiyeService) {}

  @Get('angkatan')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  listAngkatan() {
    return this.service.listAngkatan();
  }

  @Post('angkatan')
  @RequirePermission('BEASISWA_TURKIYE', 'create')
  createAngkatan(@Request() req: { user: { scope: string } }, @Body() dto: CreateAngkatanDto) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Pusat yang dapat membuat angkatan baru.');
    }
    return this.service.createAngkatan(dto);
  }

  @Put('angkatan/:id')
  @RequirePermission('BEASISWA_TURKIYE', 'update')
  updateAngkatan(
    @Request() req: { user: { scope: string } },
    @Param('id') id: string,
    @Body() dto: UpdateAngkatanDto,
  ) {
    if (req.user.scope !== 'GLOBAL') {
      throw new ForbiddenException('Hanya Admin Pusat yang dapat mengubah angkatan.');
    }
    return this.service.updateAngkatan(id, dto);
  }

  @Get('santri-cabang')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  listSantriCabang(
    @Request() req: { user: any },
    @Query('cabangId') cabangId?: string,
    @Query('search') search?: string,
    @Query('angkatanId') angkatanId?: string,
  ) {
    return this.service.listSantriCabang(req.user, cabangId, search, angkatanId);
  }

  @Get('peserta')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  listPeserta(
    @Request() req: { user: any },
    @Query('angkatanId') angkatanId?: string,
    @Query('statusAlur') statusAlur?: string,
    @Query('jenisKelamin') jenisKelamin?: string,
    @Query('bolgeTujuan') bolgeTujuan?: string,
    @Query('search') search?: string,
  ) {
    return this.service.listPeserta(req.user, { angkatanId, statusAlur, jenisKelamin, bolgeTujuan, search });
  }

  @Get('log-aktivitas')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  listLogAktivitas(@Request() req: { user: any }, @Query('angkatanId') angkatanId?: string) {
    return this.service.listLogAktivitas(req.user, angkatanId);
  }

  @Get('peserta/:id')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  getPeserta(@Request() req: { user: any }, @Param('id') id: string) {
    return this.service.getPeserta(req.user, id);
  }

  @Post('peserta/bulk-tarik')
  @RequirePermission('BEASISWA_TURKIYE', 'create')
  bulkTarikPeserta(@Request() req: { user: any }, @Body() dto: BulkTarikPesertaTurkiyeDto) {
    return this.service.bulkTarikPeserta(req.user, dto);
  }

  @Post('peserta')
  @RequirePermission('BEASISWA_TURKIYE', 'create')
  createPeserta(@Request() req: { user: any }, @Body() dto: UpsertPesertaTurkiyeDto) {
    return this.service.createPeserta(req.user, dto);
  }

  @Put('peserta/:id')
  @RequirePermission('BEASISWA_TURKIYE', 'update')
  updatePeserta(
    @Request() req: { user: any },
    @Param('id') id: string,
    @Body() dto: Partial<UpsertPesertaTurkiyeDto>,
  ) {
    return this.service.updatePeserta(req.user, id, dto);
  }

  @Get('peserta/:id/log-paspor')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  listLogPaspor(@Request() req: { user: any }, @Param('id') id: string) {
    return this.service.listLogPaspor(req.user, id);
  }

  @Put('peserta/:id/komparasi-paspor')
  @RequirePermission('BEASISWA_TURKIYE', 'update')
  updateKomparasiPaspor(
    @Request() req: { user: any },
    @Param('id') id: string,
    @Body() dto: UpdateKomparasiPasporDto,
  ) {
    return this.service.updateKomparasiPaspor(req.user, id, dto);
  }

  @Put('peserta/:id/visa-tiket')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  updateVisaTiket(
    @Request() req: { user: any },
    @Param('id') id: string,
    @Body() dto: UpdateVisaTiketTurkiyeDto,
  ) {
    return this.service.updateVisaTiket(req.user, id, dto);
  }

  @Delete('peserta/:id')
  @RequirePermission('BEASISWA_TURKIYE', 'delete')
  deletePeserta(@Request() req: { user: any }, @Param('id') id: string) {
    return this.service.deletePeserta(req.user, id);
  }

  @Post('peserta/:id/berkas/:jenisBerkas')
  @RequirePermission('BEASISWA_TURKIYE', 'manageFiles')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_BERKAS_TURKIYE_BYTES } }),
  )
  uploadBerkas(
    @Request() req: { user: any },
    @Param('id') id: string,
    @Param('jenisBerkas') jenisBerkas: string,
    @UploadedFile() file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    return this.service.uploadBerkas(req.user, id, jenisBerkas, file);
  }

  @Get('peserta/:id/berkas/:jenisBerkas')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  async downloadBerkas(
    @Request() req: { user: any },
    @Param('id') id: string,
    @Param('jenisBerkas') jenisBerkas: string,
    @Res() res: ExpressResponse,
  ) {
    const { berkas, buffer } = await this.service.downloadBerkas(req.user, id, jenisBerkas);
    const aman = berkas.fileName.replace(/[^A-Za-z0-9._-]+/g, '_');
    res.setHeader('Content-Type', berkas.mimeType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', `inline; filename="${aman}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(buffer);
  }

  @Put('peserta/:id/berkas/:jenisBerkas/verifikasi')
  @RequirePermission('BEASISWA_TURKIYE', 'update')
  verifikasiBerkas(
    @Request() req: { user: any },
    @Param('id') id: string,
    @Param('jenisBerkas') jenisBerkas: string,
    @Body() dto: VerifikasiBerkasTurkiyeDto,
  ) {
    return this.service.verifikasiBerkas(req.user, id, jenisBerkas, dto);
  }

  // ===== Setting Master Penempatan Turki =====
  @Get('penempatan')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  listPenempatan() {
    return this.service.listPenempatan();
  }

  @Post('penempatan/bolge')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  createBolge(@Body() dto: CreateBolgeDto) {
    return this.service.createBolge(dto);
  }

  @Put('penempatan/bolge/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  updateBolge(@Param('id') id: string, @Body() dto: UpdateNamaPenempatanDto) {
    return this.service.updateBolge(id, dto);
  }

  @Delete('penempatan/bolge/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  deleteBolge(@Param('id') id: string) {
    return this.service.deleteBolge(id);
  }

  @Post('penempatan/mintika')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  createMintika(@Body() dto: CreateMintikaDto) {
    return this.service.createMintika(dto);
  }

  @Put('penempatan/mintika/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  updateMintika(@Param('id') id: string, @Body() dto: UpdateNamaPenempatanDto) {
    return this.service.updateMintika(id, dto);
  }

  @Delete('penempatan/mintika/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  deleteMintika(@Param('id') id: string) {
    return this.service.deleteMintika(id);
  }

  @Post('penempatan/yurt')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  createYurt(@Body() dto: CreateYurtDto) {
    return this.service.createYurt(dto);
  }

  @Put('penempatan/yurt/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  updateYurt(@Param('id') id: string, @Body() dto: UpdateNamaPenempatanDto) {
    return this.service.updateYurt(id, dto);
  }

  @Delete('penempatan/yurt/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  deleteYurt(@Param('id') id: string) {
    return this.service.deleteYurt(id);
  }

  // ===== Setting Master Jenis Visa =====
  @Get('jenis-visa')
  @RequirePermission('BEASISWA_TURKIYE', 'read')
  listJenisVisa() {
    return this.service.listJenisVisa();
  }

  @Post('jenis-visa')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  createJenisVisa(@Body() dto: UpsertJenisVisaDto) {
    return this.service.createJenisVisa(dto);
  }

  @Put('jenis-visa/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  updateJenisVisa(@Param('id') id: string, @Body() dto: UpsertJenisVisaDto) {
    return this.service.updateJenisVisa(id, dto);
  }

  @Delete('jenis-visa/:id')
  @RequirePermission('BEASISWA_TURKIYE_VISA', 'update')
  deleteJenisVisa(@Param('id') id: string) {
    return this.service.deleteJenisVisa(id);
  }
}
