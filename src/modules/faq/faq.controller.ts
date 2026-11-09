import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, Inject, ForbiddenException } from '@nestjs/common';
import { FaqService } from './faq.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequireScope, RequirePermission } from '../../common/decorators/access-control.decorator.js';
import { appError } from '../../common/errors/app-error.js';

@Controller('faq')
export class FaqController {
  constructor(@Inject(FaqService) private readonly faqService: FaqService) {}

  @Get()
  @UseGuards(AccessControlGuard)
  async getAll(@Request() req: any) {
    if (req.user?.scope === 'GURU' || req.user?.activeRole?.code === 'GURU') {
      throw appError(ForbiddenException, 'AUTH_GURU_FAQ', 'Akses ditolak: Halaman Bantuan/FAQ tidak tersedia untuk akun Guru');
    }
    return this.faqService.getAll();
  }

  @Post()
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_FAQ', 'create')
  async createFaq(@Body() body: { question: string, answer: string }, @Request() req: any) {
    return this.faqService.createFaq(body, req.user);
  }

  @Put(':id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_FAQ', 'update')
  async updateFaq(@Param('id') id: string, @Body() body: { question?: string, answer?: string }, @Request() req: any) {
    return this.faqService.updateFaq(id, body, req.user);
  }

  @Delete(':id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_FAQ', 'delete')
  async deleteFaq(@Param('id') id: string, @Request() req: any) {
    return this.faqService.deleteFaq(id, req.user);
  }
}
