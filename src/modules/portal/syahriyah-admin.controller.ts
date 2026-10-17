import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request, Inject } from '@nestjs/common';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequireScope, RequirePermission } from '../../common/decorators/access-control.decorator.js';
import { SyahriyahService } from './syahriyah.service.js';

@Controller('syahriyah-admin')
@UseGuards(AccessControlGuard)
@RequireScope('CABANG')
export class SyahriyahAdminController {
  constructor(@Inject(SyahriyahService) private readonly syahriyahService: SyahriyahService) {}

  // 1. STATISTIK & TAGIHAN
  @Get('stats')
  getStats(@Request() req: any, @Query() query: any) {
    return this.syahriyahService.getSyahriyahStats(query, req.user);
  }

  @Get('tagihan')
  getTagihanList(@Request() req: any, @Query() query: any) {
    return this.syahriyahService.getTagihanList(query, req.user);
  }

  @Post('tagihan')
  @RequirePermission('PORTAL_WALSAN', 'create')
  createTagihan(@Request() req: any, @Body() body: any) {
    return this.syahriyahService.createTagihan(body, req.user);
  }

  @Post('tagihan/generate-massal')
  @RequirePermission('PORTAL_WALSAN', 'create')
  generateMassal(@Request() req: any, @Body() body: any) {
    return this.syahriyahService.generateTagihanMassal(body, req.user);
  }

  @Post('tagihan/generate-bulanan')
  @RequirePermission('PORTAL_WALSAN', 'create')
  generateBulanan(@Request() req: any, @Body() body: any) {
    return this.syahriyahService.generateTagihanMassal(body, req.user);
  }

  @Delete('tagihan/massal')
  @RequirePermission('PORTAL_WALSAN', 'delete')
  deleteTagihanMassal(@Request() req: any, @Query() query: any) {
    return this.syahriyahService.deleteTagihanMassal(query, req.user);
  }

  @Delete('tagihan/:id')
  @RequirePermission('PORTAL_WALSAN', 'delete')
  deleteTagihan(@Request() req: any, @Param('id') id: string) {
    return this.syahriyahService.deleteTagihan(id, req.user);
  }

  @Get('santri')
  getSantriList(@Request() req: any, @Query() query: any) {
    return this.syahriyahService.getSantriSyahriyahList(query, req.user);
  }

  @Get('santri/:id/detail')
  getStudentDetail(@Request() req: any, @Param('id') id: string) {
    return this.syahriyahService.getStudentSyahriyahDetail(id, req.user);
  }

  @Get('tagihan/unpaid-bulk-candidates')
  getUnpaidBulkCandidates(@Request() req: any, @Query() query: any) {
    return this.syahriyahService.getUnpaidTagihanForBulk(query, req.user);
  }

  @Post('tagihan/bayar-massal')
  @RequirePermission('PORTAL_WALSAN', 'update')
  bayarMassalKasir(@Request() req: any, @Body() body: any) {
    return this.syahriyahService.bayarMassalKasir(body, req.user);
  }

  @Post('tagihan/:id/bayar-langsung')
  @RequirePermission('PORTAL_WALSAN', 'update')
  bayarLangsung(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.syahriyahService.bayarLangsungKasir(id, body, req.user);
  }

  @Put('pembayaran/:id/verifikasi')
  @RequirePermission('PORTAL_WALSAN', 'update')
  verifikasiPembayaran(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.syahriyahService.verifikasiPembayaran(id, body, req.user);
  }

  // 2. MASTER TARIF BIAYA
  @Get('tarif')
  getTarif(@Request() req: any) {
    return this.syahriyahService.getTarifList(req.user);
  }

  @Post('tarif')
  @RequirePermission('PORTAL_WALSAN', 'create')
  createTarif(@Request() req: any, @Body() body: any) {
    return this.syahriyahService.createTarif(body, req.user);
  }

  @Put('tarif/:id')
  @RequirePermission('PORTAL_WALSAN', 'update')
  updateTarif(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.syahriyahService.updateTarif(id, body, req.user);
  }

  @Delete('tarif/:id')
  @RequirePermission('PORTAL_WALSAN', 'delete')
  deleteTarif(@Request() req: any, @Param('id') id: string) {
    return this.syahriyahService.deleteTarif(id, req.user);
  }

  // 3. MASTER REKENING BANK
  @Get('rekening')
  getRekening(@Request() req: any) {
    return this.syahriyahService.getRekeningList(req.user);
  }

  @Post('rekening')
  @RequirePermission('PORTAL_WALSAN', 'create')
  createRekening(@Request() req: any, @Body() body: any) {
    return this.syahriyahService.createRekening(body, req.user);
  }

  @Put('rekening/:id')
  @RequirePermission('PORTAL_WALSAN', 'update')
  updateRekening(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.syahriyahService.updateRekening(id, body, req.user);
  }

  @Delete('rekening/:id')
  @RequirePermission('PORTAL_WALSAN', 'delete')
  deleteRekening(@Request() req: any, @Param('id') id: string) {
    return this.syahriyahService.deleteRekening(id, req.user);
  }
}
