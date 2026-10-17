import { Controller, Get, Query, UseGuards, Request, Inject } from '@nestjs/common';
import { AuditLogService } from './audit-log.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequirePermission } from '../../common/decorators/access-control.decorator.js';

@Controller('audit-logs')
export class AuditLogController {
  constructor(@Inject(AuditLogService) private readonly auditLogService: AuditLogService) {}

  @Get()
  @UseGuards(AccessControlGuard)
  @RequirePermission('RIWAYAT_PERUBAHAN', 'read')
  async getLogs(
    @Request() req: any,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = page ? parseInt(page, 10) : 1;
    const l = limit ? parseInt(limit, 10) : 10;
    return this.auditLogService.getLogs(req.user, p, l);
  }
}
