import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsNotEmpty, IsString, ValidateNested } from 'class-validator';
import { ItemSesuaikanDto } from './sesuaikan-cabang.dto.js';

export class SesuaikanCabangSendiriDto {
  @IsString()
  @IsNotEmpty()
  sesiId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ItemSesuaikanDto)
  items!: ItemSesuaikanDto[];
}
