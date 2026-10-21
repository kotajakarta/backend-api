import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request, Inject, UseInterceptors, UploadedFile, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { YayasanService } from './yayasan.service.js';
import { CreateYayasanDto } from './dto/create-yayasan.dto.js';
import { UpdateYayasanDto } from './dto/update-yayasan.dto.js';
import { AccessControlGuard } from '../../../common/guards/access-control.guard.js';
import { RequirePermission } from '../../../common/decorators/access-control.decorator.js';

@Controller('yayasan')
@UseGuards(AccessControlGuard)
export class YayasanController {
  constructor(@Inject(YayasanService) private readonly yayasanService: YayasanService) {}

  @Post('upload')
  @RequirePermission('DATA_YAYASAN', 'update')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  uploadDokumen(@Request() req: any, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('File dokumen wajib diunggah.');
    return this.yayasanService.uploadDokumen(file, req.user);
  }

  @Get()
  @RequirePermission('DATA_YAYASAN', 'read')
  findAll(
    @Request() req: any,
    @Query('wilayahId') wilayahId?: string,
    @Query('search') search?: string,
    @Query('statusDokumen') statusDokumen?: string,
  ) {
    return this.yayasanService.findAll(req.user, { wilayahId, search, statusDokumen });
  }

  @Get(':id')
  @RequirePermission('DATA_YAYASAN', 'read')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.yayasanService.findOne(id, req.user);
  }

  @Post()
  @RequirePermission('DATA_YAYASAN', 'create')
  create(@Request() req: any, @Body() dto: CreateYayasanDto) {
    return this.yayasanService.create(dto, req.user);
  }

  @Put(':id')
  @RequirePermission('DATA_YAYASAN', 'update')
  update(@Request() req: any, @Param('id') id: string, @Body() dto: UpdateYayasanDto) {
    return this.yayasanService.update(id, dto, req.user);
  }

  @Delete(':id')
  @RequirePermission('DATA_YAYASAN', 'delete')
  delete(@Request() req: any, @Param('id') id: string) {
    return this.yayasanService.delete(id, req.user);
  }
}
