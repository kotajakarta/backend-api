import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Request,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequirePermission, RequireScope } from '../../common/decorators/access-control.decorator.js';
import { TesIqService, type UserKonteksTesIq } from './tes-iq.service.js';
import {
  ConfirmTesIqBulkDto,
  UpsertTesIqNormaDto,
  UpsertTesIqSesiDto,
} from './dto/tes-iq.dto.js';

@Controller('tes-iq')
@UseGuards(AccessControlGuard)
export class TesIqController {
  constructor(@Inject(TesIqService) private readonly service: TesIqService) {}

  // ===== Sesi Tes IQ =====
  @Get('sesi')
  @RequirePermission('TES_IQ', 'read')
  listSesi(@Request() req: { user: UserKonteksTesIq }) {
    return this.service.listSesi(req.user);
  }

  @Post('sesi')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'create')
  createSesi(@Body() dto: UpsertTesIqSesiDto) {
    return this.service.createSesi(dto);
  }

  @Put('sesi/:id')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'update')
  updateSesi(@Param('id') id: string, @Body() dto: Partial<UpsertTesIqSesiDto>) {
    return this.service.updateSesi(id, dto);
  }

  @Delete('sesi/:id')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'delete')
  deleteSesi(@Param('id') id: string) {
    return this.service.deleteSesi(id);
  }

  // ===== Tabel Norma Konversi IQ (Khusus Admin Pusat) =====
  @Get('norma')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'read')
  listNorma() {
    return this.service.listNorma();
  }

  @Post('norma')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'create')
  createNorma(@Body() dto: UpsertTesIqNormaDto) {
    return this.service.createNorma(dto);
  }

  @Post('norma/seed-default')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'create')
  seedDefaultNorma() {
    return this.service.seedDefaultNorma();
  }

  @Put('norma/:id')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'update')
  updateNorma(@Param('id') id: string, @Body() dto: Partial<UpsertTesIqNormaDto>) {
    return this.service.updateNorma(id, dto);
  }

  @Delete('norma/:id')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'delete')
  deleteNorma(@Param('id') id: string) {
    return this.service.deleteNorma(id);
  }

  // ===== Santri & Status Pengiriman (Blind — Tanpa Skor untuk Cabang) =====
  @Get('sesi/:sesiId/santri')
  @RequirePermission('TES_IQ', 'read')
  listSantri(
    @Request() req: { user: UserKonteksTesIq },
    @Param('sesiId') sesiId: string,
    @Query('cabangId') cabangId?: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('search') search?: string,
  ) {
    return this.service.listSantriUntukSesi(req.user, sesiId, { cabangId, wilayahId, search });
  }

  // ===== Scan OMR LJK A4 Portrait (Blind untuk Non-Admin) =====
  @Post('scan')
  @RequirePermission('TES_IQ', 'create')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: 15 * 1024 * 1024 },
    }),
  )
  scanLjk(
    @Request() req: { user: UserKonteksTesIq },
    @UploadedFile() file: Express.Multer.File,
    @Body('sesiId') sesiId: string,
  ) {
    if (!file?.buffer) {
      throw new BadRequestException('File gambar LJK wajib diunggah.');
    }
    if (!sesiId) {
      throw new BadRequestException('sesiId wajib disertakan.');
    }
    return this.service.scanLjkImage(req.user, sesiId, file.buffer);
  }

  // ===== Simpan Jawaban Masal (Skor dihitung server, tidak ditampilkan ke Cabang) =====
  @Post('confirm-bulk')
  @RequirePermission('TES_IQ', 'create')
  confirmBulk(@Request() req: { user: UserKonteksTesIq }, @Body() dto: ConfirmTesIqBulkDto) {
    return this.service.confirmBulk(req.user, dto.items);
  }

  // ===== Hasil & Skor IQ (Khusus Admin Pusat / Auditor) =====
  @Get('sesi/:sesiId/hasil')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'read')
  listHasilAdmin(
    @Param('sesiId') sesiId: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('cabangId') cabangId?: string,
    @Query('kategoriIq') kategoriIq?: string,
    @Query('search') search?: string,
  ) {
    return this.service.listHasilAdmin(sesiId, { wilayahId, cabangId, kategoriIq, search });
  }

  @Post('sesi/:sesiId/recalculate')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'update')
  recalculateSesi(@Param('sesiId') sesiId: string) {
    return this.service.recalculateSesi(sesiId);
  }

  @Delete('hasil/:id')
  @RequireScope('GLOBAL')
  @RequirePermission('TES_IQ', 'delete')
  deleteHasil(@Param('id') id: string) {
    return this.service.deleteHasil(id);
  }
}
