import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request, Inject } from '@nestjs/common';
import { YayasanService } from './yayasan.service.js';
import { CreateYayasanDto } from './dto/create-yayasan.dto.js';
import { UpdateYayasanDto } from './dto/update-yayasan.dto.js';
import { AccessControlGuard } from '../../../common/guards/access-control.guard.js';

@Controller('yayasan')
@UseGuards(AccessControlGuard)
export class YayasanController {
  constructor(@Inject(YayasanService) private readonly yayasanService: YayasanService) {}

  @Get()
  findAll(
    @Request() req: any,
    @Query('wilayahId') wilayahId?: string,
    @Query('search') search?: string,
    @Query('statusDokumen') statusDokumen?: string,
  ) {
    return this.yayasanService.findAll(req.user, { wilayahId, search, statusDokumen });
  }

  @Get(':id')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.yayasanService.findOne(id, req.user);
  }

  @Post()
  create(@Request() req: any, @Body() dto: CreateYayasanDto) {
    return this.yayasanService.create(dto, req.user);
  }

  @Put(':id')
  update(@Request() req: any, @Param('id') id: string, @Body() dto: UpdateYayasanDto) {
    return this.yayasanService.update(id, dto, req.user);
  }

  @Delete(':id')
  delete(@Request() req: any, @Param('id') id: string) {
    return this.yayasanService.delete(id, req.user);
  }
}
