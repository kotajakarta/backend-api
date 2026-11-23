import { Controller, Get, Post, Put, Delete, UseGuards, Request, Inject, Body, Param, UseInterceptors, UploadedFile, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MasterDataService } from './master-data.service.js';
import { AccessControlGuard } from '../../../common/guards/access-control.guard.js';
import { RequireScope, RequirePermission } from '../../../common/decorators/access-control.decorator.js';

@Controller('master-data')
export class MasterDataController {
  constructor(@Inject(MasterDataService) private readonly masterDataService: MasterDataService) {}

  @Get('guru')
  @UseGuards(AccessControlGuard)
  getGuru(@Request() req: any) {
    return this.masterDataService.getGuru(req.user);
  }

  @Get('guru/:id')
  @UseGuards(AccessControlGuard)
  getGuruById(@Request() req: any, @Param('id') id: string) {
    return this.masterDataService.getGuruById(id, req.user);
  }

  @Post('guru/import')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_GURU', 'create')
  importGuru(@Request() req: any) {
    return this.masterDataService.importGuru(req.user, req.body);
  }

  @Get('cabang/permohonan')
  @UseGuards(AccessControlGuard)
  getPermohonanCabang(@Request() req: any) {
    return this.masterDataService.getPermohonanCabang(req.user);
  }

  @Post('cabang/permohonan')
  @UseGuards(AccessControlGuard)
  @RequireScope('WILAYAH')
  @RequirePermission('DATA_CABANG', 'create')
  ajukanCabang(@Request() req: any) {
    return this.masterDataService.ajukanCabang(req.body, req.user);
  }

  @Post('cabang/permohonan/:id/approve')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'update')
  approveCabang(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.masterDataService.approveCabang(id, body, req.user);
  }

  @Post('cabang/permohonan/:id/reject')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'update')
  rejectCabang(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.masterDataService.rejectCabang(id, body, req.user);
  }

  @Post('cabang/import')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'create')
  importCabang(@Request() req: any) {
    return this.masterDataService.importCabang(req.user, req.body);
  }

  @Post('wilayah/import')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_WILAYAH', 'create')
  importWilayah(@Request() req: any) {
    return this.masterDataService.importWilayah(req.user, req.body);
  }

  @Post('guru')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_GURU', 'create')
  createGuru(@Request() req: any) {
    return this.masterDataService.createGuru(req.body, req.user);
  }

  @Put('guru/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_GURU', 'update')
  updateGuru(@Request() req: any) {
    return this.masterDataService.updateGuru(req.params.id, req.body, req.user);
  }

  @Delete('guru/all')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_GURU', 'delete')
  deleteAllGuru(@Request() req: any) {
    return this.masterDataService.deleteAllGuru(req.user);
  }

  @Delete('guru/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_GURU', 'delete')
  deleteGuru(@Request() req: any) {
    return this.masterDataService.deleteGuru(req.params.id, req.user);
  }

  @Post('guru/:id/create-account')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_GURU', 'create')
  createTeacherAccount(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.masterDataService.createTeacherAccount(id, req.user, body);
  }

  @Post('guru/:id/reset-password')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_GURU', 'update')
  resetTeacherPassword(@Request() req: any, @Param('id') id: string, @Body() body: any) {
    return this.masterDataService.resetTeacherPassword(id, req.user, body);
  }

  @Post('guru/bulk-create-accounts')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_GURU', 'create')
  generateBulkTeacherAccounts(@Request() req: any, @Body() body: any) {
    return this.masterDataService.generateBulkTeacherAccounts(req.user, body);
  }

  @Get('pool-guru')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  getPoolGuru(@Request() req: any) {
    return this.masterDataService.getPoolGuru(req.user);
  }

  @Delete('pool-guru/all')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('POOL_GURU', 'delete')
  deletePoolGuru(@Request() req: any) {
    return this.masterDataService.deletePoolGuru(req.user);
  }

  @Post('pool-guru/tarik-massal')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('POOL_GURU', 'create')
  tarikMassalGuru(@Request() req: any) {
    return this.masterDataService.tarikMassalGuru(req.body.staffIds, req.body.cabangId, req.user);
  }

  @Post('pool-guru/:id/lepas')
  @UseGuards(AccessControlGuard)
  @RequirePermission('POOL_GURU', 'update')
  lepasGuru(@Request() req: any) {
    return this.masterDataService.lepasGuru(req.params.id, req.user);
  }

  @Get('cabang')
  @UseGuards(AccessControlGuard)
  getCabang(@Request() req: any) {
    return this.masterDataService.getCabang(req.user, req.query.includeInactive === 'true');
  }

  @Put('cabang/:id/active')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'update')
  toggleCabangActive(@Request() req: any, @Param('id') id: string, @Body() body: { isActive: boolean }) {
    return this.masterDataService.toggleCabangActive(id, body.isActive, req.user);
  }

  @Post('cabang')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'create')
  createCabang(@Request() req: any) {
    return this.masterDataService.createCabang(req.body, req.user);
  }

  @Put('cabang/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_CABANG', 'update')
  updateCabang(@Request() req: any) {
    return this.masterDataService.updateCabang(req.params.id, req.body, req.user);
  }

  @Get('cabang/:id/profile')
  @UseGuards(AccessControlGuard)
  getCabangProfile(@Request() req: any) {
    return this.masterDataService.getCabangProfile(req.params.id, req.user);
  }

  @Put('cabang/:id/profile')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_CABANG', 'update')
  updateCabangProfile(@Request() req: any) {
    return this.masterDataService.updateCabangProfile(req.params.id, req.body, req.user);
  }

  @Post('cabang/:id/upload-ijop')
  @UseGuards(AccessControlGuard)
  @RequirePermission('DATA_CABANG', 'update')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  uploadCabangIjop(
    @Request() req: any,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('File dokumen IJOP wajib diunggah.');
    return this.masterDataService.uploadCabangIjop(id, file, req.user);
  }

  @Put('cabang/:id/target-kuota')
  @UseGuards(AccessControlGuard)
  @RequireScope('WILAYAH')
  @RequirePermission('DATA_CABANG', 'update')
  updateTargetKuota(@Request() req: any) {
    return this.masterDataService.updateTargetKuota(req.params.id, req.body, req.user);
  }

  @Post('cabang/import-target-kuota')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'update')
  importTargetKuota(@Request() req: any) {
    return this.masterDataService.importTargetKuota(req.body, req.user);
  }

  @Delete('cabang/all')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'delete')
  deleteAllCabang(@Request() req: any) {
    return this.masterDataService.deleteAllCabang(req.user);
  }

  @Delete('cabang/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_CABANG', 'delete')
  deleteCabang(@Request() req: any) {
    return this.masterDataService.deleteCabang(req.params.id, req.user);
  }

  @Get('wilayah')
  @UseGuards(AccessControlGuard)
  getWilayah(@Request() req: any) {
    return this.masterDataService.getWilayah(req.query.includeInactive === 'true');
  }

  @Put('wilayah/:id/active')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_WILAYAH', 'update')
  toggleWilayahActive(@Request() req: any, @Param('id') id: string, @Body() body: { isActive: boolean }) {
    return this.masterDataService.toggleWilayahActive(id, body.isActive, req.user);
  }

  @Post('wilayah')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_WILAYAH', 'create')
  createWilayah(@Request() req: any) {
    return this.masterDataService.createWilayah(req.body, req.user);
  }

  @Put('wilayah/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_WILAYAH', 'update')
  updateWilayah(@Request() req: any) {
    return this.masterDataService.updateWilayah(req.params.id, req.body, req.user);
  }

  @Put('wilayah/:id/profile')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_WILAYAH', 'update')
  updateWilayahProfile(@Request() req: any) {
    return this.masterDataService.updateWilayahProfile(req.params.id, req.body, req.user);
  }

  @Delete('wilayah/all')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_WILAYAH', 'delete')
  deleteAllWilayah(@Request() req: any) {
    return this.masterDataService.deleteAllWilayah(req.user);
  }

  @Delete('wilayah/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('DATA_WILAYAH', 'delete')
  deleteWilayah(@Request() req: any) {
    return this.masterDataService.deleteWilayah(req.params.id, req.user);
  }

  @Get('countries')
  @UseGuards(AccessControlGuard)
  getCountries() {
    return this.masterDataService.getCountries();
  }
}
