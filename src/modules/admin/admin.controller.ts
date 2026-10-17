import { Controller, Get, Post, Put, Delete, UseGuards, Inject, Body, Param, Request } from '@nestjs/common';
import { AdminService } from './admin.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { RequireScope, RequirePermission } from '../../common/decorators/access-control.decorator.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';

@Controller('admin')
export class AdminController {
  constructor(@Inject(AdminService) private readonly adminService: AdminService) {}

  @Get('users')
  @UseGuards(AccessControlGuard)
  @RequireScope('CABANG')
  @RequirePermission('PENGATURAN_USERS', 'read')
  getUsersAndWilayah(@Request() req: any) {
    return this.adminService.getUsers(req.user);
  }

  @Post('users')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_USERS', 'create')
  createUser(@Body() dto: CreateUserDto) {
    return this.adminService.createUser(dto);
  }

  @Post('users/import')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_USERS', 'create')
  importUsers(@Body() data: any[]) {
    return this.adminService.importUsers(data);
  }

  @Put('users/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_USERS', 'update')
  updateUser(@Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.adminService.updateUser(id, dto);
  }

  @Delete('users/:id')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_USERS', 'delete')
  deleteUser(@Param('id') id: string) {
    return this.adminService.deleteUser(id);
  }

  @Post('users/:id/reset-2fa')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('PENGATURAN_USERS', 'update')
  reset2FA(@Param('id') id: string) {
    return this.adminService.reset2FA(id);
  }

  @Put('walsan/:id/approve')
  @UseGuards(AccessControlGuard)
  @RequireScope('CABANG')
  @RequirePermission('PORTAL_WALSAN', 'update')
  approveWalsan(@Param('id') id: string, @Request() req: any) {
    return this.adminService.approveWaliUser(id, req.user);
  }

  @Put('walsan/:id/reject')
  @UseGuards(AccessControlGuard)
  @RequireScope('CABANG')
  @RequirePermission('PORTAL_WALSAN', 'update')
  rejectWalsan(@Param('id') id: string, @Request() req: any) {
    return this.adminService.rejectWaliUser(id, req.user);
  }
}
