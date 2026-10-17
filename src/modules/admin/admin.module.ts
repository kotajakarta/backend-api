import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { EnterpriseAdminController } from './enterprise-admin.controller.js';
import { EnterpriseAdminService } from './enterprise-admin.service.js';

@Module({
  controllers: [AdminController, EnterpriseAdminController],
  providers: [AdminService, EnterpriseAdminService],
  exports: [AdminService, EnterpriseAdminService],
})
export class AdminModule {}
