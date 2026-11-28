import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Inject } from '@nestjs/common';
import { EnterpriseAdminService } from './enterprise-admin.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequireScope, RequirePermission } from '../../common/decorators/access-control.decorator.js';
import { FormTargetType, FormInputType } from '@prisma/client';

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
  @RequirePermission('PENGATURAN_USERS', 'create')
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
  @RequirePermission('PENGATURAN_USERS', 'update')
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
  @RequirePermission('PENGATURAN_USERS', 'delete')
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
  @RequirePermission('PENGATURAN_USERS', 'create')
  createScope(
    @Body()
    body: {
      code: string;
      name: string;
      description?: string;
      isGlobal?: boolean;
      genderScope?: 'ALL' | 'L' | 'P';
      allowedCountryIds?: string[];
    },
  ) {
    return this.enterpriseService.createScope(body);
  }

  @Put('scopes/:id')
  @RequirePermission('PENGATURAN_USERS', 'update')
  updateScope(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      isGlobal?: boolean;
      genderScope?: 'ALL' | 'L' | 'P';
      isActive?: boolean;
      allowedCountryIds?: string[];
    },
  ) {
    return this.enterpriseService.updateScope(id, body);
  }

  @Delete('scopes/:id')
  @RequirePermission('PENGATURAN_USERS', 'delete')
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
  @RequirePermission('PENGATURAN_USERS', 'update')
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

  @Get('scope-permissions/:scopeId')
  getScopePermissions(@Param('scopeId') scopeId: string) {
    return this.enterpriseService.getScopePermissions(scopeId);
  }

  @Put('scope-permissions/:scopeId')
  @RequirePermission('PENGATURAN_USERS', 'update')
  updateScopePermissions(
    @Param('scopeId') scopeId: string,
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
    return this.enterpriseService.updateScopePermissions(scopeId, body.permissions);
  }

  // ==========================================
  // 4. USER ASSIGNMENTS
  // ==========================================
  @Get('users/:userId/assignments')
  getUserAssignments(@Param('userId') userId: string) {
    return this.enterpriseService.getUserAssignments(userId);
  }

  @Post('users/:userId/assignments')
  @RequirePermission('PENGATURAN_USERS', 'create')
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
  @RequirePermission('PENGATURAN_USERS', 'update')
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
  @RequirePermission('PENGATURAN_USERS', 'delete')
  deleteUserAssignment(@Param('id') id: string) {
    return this.enterpriseService.deleteUserAssignment(id);
  }

  // ==========================================
  // 5. MASTER COUNTRIES (NEGARA)
  // ==========================================
  @Get('countries')
  @RequireScope('CABANG')
  getCountries() {
    return this.enterpriseService.getCountries();
  }

  @Get('countries/:code/detail')
  @RequireScope('CABANG')
  getCountryDetail(@Param('code') code: string) {
    return this.enterpriseService.getCountryDetail(code);
  }

  @Post('countries')
  @RequirePermission('DATA_NEGARA', 'update')
  upsertCountry(
    @Body()
    body: {
      code: string;
      name: string;
      phoneCode?: string;
      currency?: string;
      currencySymbol?: string;
      timezone?: string;
      isActive?: boolean;
    },
  ) {
    return this.enterpriseService.upsertCountry(body);
  }

  // ==========================================
  // 6. DYNAMIC COUNTRY FORM FIELDS
  // ==========================================
  @Get('countries/:code/form-fields')
  getCountryFormFields(
    @Param('code') code: string,
    @Query('target') targetType?: FormTargetType,
  ) {
    return this.enterpriseService.getCountryFormFields(code, targetType);
  }

  @Post('countries/:code/form-fields')
  @RequirePermission('DATA_NEGARA', 'create')
  createCountryFormField(
    @Param('code') code: string,
    @Body()
    body: {
      targetType: FormTargetType;
      fieldKey: string;
      label: string;
      description?: string;
      inputType?: FormInputType;
      options?: string[];
      placeholder?: string;
      isRequired?: boolean;
      validationRule?: any;
      sortOrder?: number;
    },
  ) {
    return this.enterpriseService.createCountryFormField(code, body);
  }

  @Put('form-fields/:id')
  @RequirePermission('DATA_NEGARA', 'update')
  updateCountryFormField(
    @Param('id') id: string,
    @Body()
    body: {
      label?: string;
      description?: string;
      inputType?: FormInputType;
      options?: string[];
      placeholder?: string;
      isRequired?: boolean;
      validationRule?: any;
      sortOrder?: number;
      isActive?: boolean;
    },
  ) {
    return this.enterpriseService.updateCountryFormField(id, body);
  }

  @Delete('form-fields/:id')
  @RequirePermission('DATA_NEGARA', 'delete')
  deleteCountryFormField(@Param('id') id: string) {
    return this.enterpriseService.deleteCountryFormField(id);
  }
}
