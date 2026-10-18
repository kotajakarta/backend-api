import { Controller, Get, Post, Put, Delete, UseGuards, Inject, Body, Param, Request } from '@nestjs/common';
import { PesantrenService } from './pesantren.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequireDivisi, RequireScope, RequirePermission } from '../../common/decorators/access-control.decorator.js';

@Controller('pesantren')
@UseGuards(AccessControlGuard)
@RequireDivisi('PESANTREN')
export class PesantrenController {
  constructor(@Inject(PesantrenService) private readonly pesantrenService: PesantrenService) {}

  @Get('grup-daimi')
  @RequirePermission('ROMBEL_KELAS', 'read')
  getGrupDaimi(@Request() req: any) {
    return this.pesantrenService.getGrupDaimi(req.user);
  }

  @Post('grup-daimi')
  @RequirePermission('ROMBEL_KELAS', 'create')
  createGrupDaimi(@Request() req: any, @Body() data: { name: string; jenis?: string; ketuaId?: string; cabangId?: string }) {
    if (req.user.scope === 'CABANG') {
      data.cabangId = req.user.cabangId;
    }
    return this.pesantrenService.createGrupDaimi(data, req.user);
  }

  @Put('grup-daimi/:id')
  @RequirePermission('ROMBEL_KELAS', 'update')
  updateGrupDaimi(@Request() req: any, @Param('id') id: string, @Body() data: { name: string; jenis?: string; ketuaId?: string; cabangId?: string }) {
    if (req.user.scope === 'CABANG') {
      data.cabangId = req.user.cabangId;
    }
    return this.pesantrenService.updateGrupDaimi(id, data, req.user);
  }

  @Delete('grup-daimi/:id')
  @RequirePermission('ROMBEL_KELAS', 'delete')
  deleteGrupDaimi(@Request() req: any, @Param('id') id: string) {
    return this.pesantrenService.deleteGrupDaimi(id, req.user);
  }

  // Student Assignment routes for Daimi Group
  @Get('grup-daimi/:id/students')
  @RequirePermission('ROMBEL_KELAS', 'read')
  getStudentsInGrupDaimi(@Request() req: any, @Param('id') id: string) {
    return this.pesantrenService.getStudentsInGrupDaimi(id, req.user);
  }

  @Post('grup-daimi/:id/students')
  @RequirePermission('ROMBEL_KELAS', 'update')
  addStudentToGrupDaimi(@Request() req: any, @Param('id') id: string, @Body() data: { studentId: string }) {
    return this.pesantrenService.addStudentToGrupDaimi(id, data.studentId, req.user);
  }

  @Delete('grup-daimi/:id/students/:studentId')
  @RequirePermission('ROMBEL_KELAS', 'update')
  removeStudentFromGrupDaimi(@Request() req: any, @Param('id') id: string, @Param('studentId') studentId: string) {
    return this.pesantrenService.removeStudentFromGrupDaimi(id, studentId, req.user);
  }

  // Master data "Jenis Grup Daimi" - daftar terkelola untuk field GrupDaimi.jenis,
  // menggantikan array hardcoded JENIS_DAIMI_OPTIONS supaya nilainya konsisten.
  @Get('jenis-grup-daimi')
  @RequirePermission('ROMBEL_KELAS', 'read')
  getJenisGrupDaimi() {
    return this.pesantrenService.getJenisGrupDaimi();
  }

  @Post('jenis-grup-daimi')
  @RequireScope('GLOBAL')
  @RequirePermission('ROMBEL_KELAS', 'create')
  createJenisGrupDaimi(@Body() data: { name: string }) {
    return this.pesantrenService.createJenisGrupDaimi(data);
  }

  @Put('jenis-grup-daimi/:id')
  @RequireScope('GLOBAL')
  @RequirePermission('ROMBEL_KELAS', 'update')
  updateJenisGrupDaimi(@Param('id') id: string, @Body() data: { name: string }) {
    return this.pesantrenService.updateJenisGrupDaimi(id, data);
  }

  @Delete('jenis-grup-daimi/:id')
  @RequireScope('GLOBAL')
  @RequirePermission('ROMBEL_KELAS', 'delete')
  deleteJenisGrupDaimi(@Param('id') id: string) {
    return this.pesantrenService.deleteJenisGrupDaimi(id);
  }
}
