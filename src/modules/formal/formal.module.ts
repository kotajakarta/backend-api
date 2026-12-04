import { Module } from '@nestjs/common';
import { FormalController } from './formal.controller.js';
import { FormalService } from './formal.service.js';
import { EmisModule } from './emis/emis.module.js';
import { MasterDataModule } from '../core/master/master-data.module.js';
import { LjkModule } from './ljk/ljk.module.js';
import { UjianModule } from './ujian/ujian.module.js';

@Module({
  imports: [EmisModule, MasterDataModule, LjkModule, UjianModule],
  controllers: [FormalController],
  providers: [FormalService],
  exports: [FormalService, LjkModule, UjianModule],
})
export class FormalModule {}
