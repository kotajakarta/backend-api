import { Module } from '@nestjs/common';
import { YayasanController } from './yayasan.controller.js';
import { YayasanService } from './yayasan.service.js';
import { PrismaModule } from '../../../common/prisma/prisma.module.js';

@Module({
  imports: [PrismaModule],
  controllers: [YayasanController],
  providers: [YayasanService],
  exports: [YayasanService]
})
export class YayasanModule {}
