import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module.js';
import { TesIqController } from './tes-iq.controller.js';
import { TesIqService } from './tes-iq.service.js';
import { TesIqOmrService } from './tes-iq-omr.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [TesIqController],
  providers: [TesIqService, TesIqOmrService],
  exports: [TesIqService],
})
export class TesIqModule {}
