import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Inject } from '@nestjs/common';
import { EnterpriseAdminService } from './enterprise-admin.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequireScope } from '../../common/decorators/access-control.decorator.js';

@Controller('admin/enterprise')
@UseGuards(AccessControlGuard)
@RequireScope('GLOBAL')
export class EnterpriseAdminController {
  constructor(@Inject(EnterpriseAdminService) private readonly enterpriseService: EnterpriseAdminService) {}

  // ==========================================
  // 1. ROLES
  // ==========================================
  @Get('roles')
  getRoles() {
    return this.enterpriseService.getRoles();
  }

  @Post('roles')
  createRole(
    @Body()
    body: {
      code: string;
      name: string;
      description?: string;
      level: number;
      parentId?: string | null;
    },
  ) {
    return this.enterpriseService.createRole(body);
  }

  @Put('roles/:id')
  updateRole(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      level?: number;
      parentId?: string | null;
    },
  ) {
    return this.enterpriseService.updateRole(id, body);
  }

  @Delete('roles/:id')
  deleteRole(@Param('id') id: string) {
    return this.enterpriseService.deleteRole(id);
  }

  // ==========================================
  // 2. PROGRAM SCOPES
  // ==========================================
  @Get('scopes')
  getScopes() {
    return this.enterpriseService.getScopes();
  }

  @Post('scopes')
  createScope(
    @Body()
    body: {
      code: string;
      name: string;
      description?: string;
      isGlobal?: boolean;
    },
  ) {
    return this.enterpriseService.createScope(body);
  }

  @Put('scopes/:id')
  updateScope(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      isGlobal?: boolean;
      isActive?: boolean;
    },
  ) {
    return this.enterpriseService.updateScope(id, body);
  }

  @Delete('scopes/:id')
  deleteScope(@Param('id') id: string) {
    return this.enterpriseService.deleteScope(id);
  }

  // ==========================================
  // 3. SYSTEM MODULES & PERMISSIONS
  // ==========================================
  @Get('modules')
  getModules() {
    return this.enterpriseService.getModules();
  }

  @Get('permissions/:roleId')
  getRolePermissions(@Param('roleId') roleId: string) {
    return this.enterpriseService.getRolePermissions(roleId);
  }

  @Put('permissions/:roleId')
  updateRolePermissions(
    @Param('roleId') roleId: string,
    @Body()
    body: {
      permissions: Array<{
        moduleId: string;
        canCreate: boolean;
        canRead: boolean;
        canUpdate: boolean;
        canDelete: boolean;
        canExport: boolean;
        canManageFiles: boolean;
      }>;
    },
  ) {
    return this.enterpriseService.updateRolePermissions(roleId, body.permissions);
  }

  // ==========================================
  // 4. USER ASSIGNMENTS
  // ==========================================
  @Get('users/:userId/assignments')
  getUserAssignments(@Param('userId') userId: string) {
    return this.enterpriseService.getUserAssignments(userId);
  }

  @Post('users/:userId/assignments')
  createUserAssignment(
    @Param('userId') userId: string,
    @Body()
    body: {
      roleId: string;
      wilayahId?: string | null;
      cabangId?: string | null;
      programScopeIds: string[];
      isDefault?: boolean;
    },
  ) {
    return this.enterpriseService.createUserAssignment(userId, body);
  }

  @Put('assignments/:id')
  updateUserAssignment(
    @Param('id') id: string,
    @Body()
    body: {
      roleId?: string;
      wilayahId?: string | null;
      cabangId?: string | null;
      programScopeIds?: string[];
      isDefault?: boolean;
    },
  ) {
    return this.enterpriseService.updateUserAssignment(id, body);
  }

  @Delete('assignments/:id')
  deleteUserAssignment(@Param('id') id: string) {
    return this.enterpriseService.deleteUserAssignment(id);
  }
}
