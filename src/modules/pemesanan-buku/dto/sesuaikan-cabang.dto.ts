import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsInt, IsNotEmpty, IsString, Max, Min, ValidateNested } from 'class-validator';

export class ItemSesuaikanDto {
  @IsInt()
  @Min(7)
  @Max(12)
  tingkat!: number;

  @IsInt()
  @Min(0)
  jumlahSantri!: number;
}

export class SesuaikanCabangDto {
  @IsString()
  @IsNotEmpty()
  sesiId!: string;

  @IsString()
  @IsNotEmpty()
  cabangId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ItemSesuaikanDto)
  items!: ItemSesuaikanDto[];
}
