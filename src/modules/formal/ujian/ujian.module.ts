import { Module } from '@nestjs/common';
import { UjianController } from './ujian.controller.js';
import { UjianService } from './ujian.service.js';

@Module({
  controllers: [UjianController],
  providers: [UjianService],
  exports: [UjianService],
})
export class UjianModule {}
