import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module.js';
import { BankSoalModule } from '../bank-soal/bank-soal.module.js';
import { TesIqController } from './tes-iq.controller.js';
import { TesIqService } from './tes-iq.service.js';
import { TesIqOmrService } from './tes-iq-omr.service.js';

@Module({
  imports: [PrismaModule, BankSoalModule],
  controllers: [TesIqController],
  providers: [TesIqService, TesIqOmrService],
  exports: [TesIqService],
})
export class TesIqModule {}
