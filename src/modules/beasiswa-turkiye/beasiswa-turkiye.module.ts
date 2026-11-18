import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module.js';
import { BeasiswaTurkiyeController } from './beasiswa-turkiye.controller.js';
import { BeasiswaTurkiyeService } from './beasiswa-turkiye.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [BeasiswaTurkiyeController],
  providers: [BeasiswaTurkiyeService],
})
export class BeasiswaTurkiyeModule {}
