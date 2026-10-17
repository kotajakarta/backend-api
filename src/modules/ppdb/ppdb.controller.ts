import {
  Controller,
  Get,
  Put,
  Post,
  Body,
  UseGuards,
  Inject,
  Request,
} from '@nestjs/common';
import { PpdbService } from './ppdb.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequireScope, RequirePermission } from '../../common/decorators/access-control.decorator.js';

@Controller('ppdb')
export class PpdbController {
  constructor(@Inject(PpdbService) private readonly ppdbService: PpdbService) {}

  /**
   * Public endpoint to fetch PPDB landing page information.
   * No authentication required.
   */
  @Get('public')
  async getPublicPpdb() {
    const data = await this.ppdbService.getPublicSettings();
    return {
      success: true,
      data,
    };
  }

  /**
   * Admin endpoint to get PPDB configuration.
   * Requires Admin / GLOBAL scope.
   */
  @Get('admin')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_PPDB', 'read')
  async getAdminPpdb(@Request() req: any) {
    const data = await this.ppdbService.getAdminSettings();
    return {
      success: true,
      data,
    };
  }

  /**
   * Admin endpoint to update PPDB configuration.
   */
  @Put('admin')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_PPDB', 'update')
  async updatePpdb(@Body() body: any) {
    const data = await this.ppdbService.updateSettings(body);
    return {
      success: true,
      message: 'Pengaturan PPDB berhasil diperbarui',
      data,
    };
  }

  /**
   * Admin endpoint to reset PPDB configuration to default template.
   */
  @Post('admin/reset')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_PPDB', 'delete')
  async resetPpdb() {
    const data = await this.ppdbService.resetToDefault();
    return {
      success: true,
      message: 'Pengaturan PPDB berhasil direset ke template standar',
      data,
    };
  }
}
