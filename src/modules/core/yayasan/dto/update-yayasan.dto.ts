import { PartialType } from '@nestjs/swagger';
import { CreateYayasanDto } from './create-yayasan.dto.js';

export class UpdateYayasanDto extends PartialType(CreateYayasanDto) {}
