import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class UpsertTesIqSesiDto {
  @IsString()
  @IsNotEmpty()
  nama!: string;

  @IsInt()
  @Min(2020)
  @Max(2100)
  tahun!: number;

  @IsOptional()
  @IsString()
  questionBankId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(80)
  jumlahSoal?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isPublishedToCabang?: boolean;

  @IsOptional()
  @IsString()
  keterangan?: string | null;
}

export class UpsertTesIqNormaDto {
  @IsInt()
  @Min(4)
  @Max(99)
  usiaMin!: number;

  @IsInt()
  @Min(4)
  @Max(99)
  usiaMax!: number;

  @IsInt()
  @Min(0)
  @Max(100)
  skorMentahMin!: number;

  @IsInt()
  @Min(0)
  @Max(100)
  skorMentahMax!: number;

  @IsInt()
  @Min(40)
  @Max(200)
  nilaiIq!: number;

  @IsString()
  @IsNotEmpty()
  kategori!: string;

  @IsOptional()
  @IsString()
  keterangan?: string | null;

  @IsOptional()
  @IsInt()
  urutan?: number;
}

export class ConfirmTesIqItemDto {
  @IsString()
  @IsNotEmpty()
  sesiId!: string;

  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsOptional()
  @IsString()
  kodeCabang?: string | null;

  @IsOptional()
  @IsString()
  nisLokal?: string | null;

  @IsObject()
  jawaban!: Record<string, string>;

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(80)
  totalSoal?: number;

  @IsOptional()
  @IsNumber()
  confidence?: number;
}

export class ConfirmTesIqBulkDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConfirmTesIqItemDto)
  items!: ConfirmTesIqItemDto[];
}
