import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsIn,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export const JENIS_UJIAN_VALUES = ['TRY_OUT', 'PTS', 'PAS', 'PAT', 'UJIAN_ASLI'] as const;
export const SEMESTER_VALUES = ['GANJIL', 'GENAP'] as const;
export const BAP_STATUS_VALUES = ['DRAFT', 'SUBMITTED'] as const;
export const ABSENSI_STATUS_VALUES = ['HADIR', 'SAKIT', 'IZIN', 'ALPA'] as const;

export class CreatePeriodeUjianDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  nama!: string;

  @IsString()
  @IsIn(JENIS_UJIAN_VALUES)
  jenisUjian!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  tahunAjaran!: string;

  @IsString()
  @IsIn(SEMESTER_VALUES)
  semester!: string;

  @IsString()
  @IsNotEmpty()
  tanggalMulai!: string;

  @IsString()
  @IsNotEmpty()
  tanggalSelesai!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  keterangan?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePeriodeUjianDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  nama?: string;

  @IsOptional()
  @IsString()
  @IsIn(JENIS_UJIAN_VALUES)
  jenisUjian?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  tahunAjaran?: string;

  @IsOptional()
  @IsString()
  @IsIn(SEMESTER_VALUES)
  semester?: string;

  @IsOptional()
  @IsString()
  tanggalMulai?: string;

  @IsOptional()
  @IsString()
  tanggalSelesai?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  keterangan?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateJadwalUjianDto {
  @IsString()
  @IsNotEmpty()
  periodeId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  tingkat!: string;

  @IsString()
  @IsNotEmpty()
  mataPelajaranId!: string;

  @IsString()
  @IsNotEmpty()
  tanggal!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(10)
  jamMulai!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(10)
  jamSelesai!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  keterangan?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  jenisGrupDaimi?: string[];
}

export class UpdateJadwalUjianDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  tingkat?: string;

  @IsOptional()
  @IsString()
  mataPelajaranId?: string;

  @IsOptional()
  @IsString()
  tanggal?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  jamMulai?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  jamSelesai?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  keterangan?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  jenisGrupDaimi?: string[];
}

export class AbsensiUjianItemDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsString()
  @IsIn(ABSENSI_STATUS_VALUES)
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  keterangan?: string;
}

export class UpsertBapUjianDto {
  @IsString()
  @IsNotEmpty()
  jadwalUjianId!: string;

  @IsString()
  @IsNotEmpty()
  kelasId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  namaPengawas?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  waktuMulaiAktual?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  waktuSelesaiAktual?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  catatanKejadian?: string;

  @IsOptional()
  @IsString()
  @IsIn(BAP_STATUS_VALUES)
  status?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AbsensiUjianItemDto)
  absensi?: AbsensiUjianItemDto[];
}

export class DeleteBapPhotoDto {
  @IsString()
  @IsNotEmpty()
  photoUrl!: string;
}

export class DeleteBapDocumentDto {
  @IsString()
  @IsNotEmpty()
  fileUrl!: string;
}

export class AbsensiUjianHarianItemDto {
  @IsString()
  @IsNotEmpty()
  jadwalUjianId!: string;

  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsString()
  @IsIn(ABSENSI_STATUS_VALUES)
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  keterangan?: string;
}

export class UpsertBapUjianHarianDto {
  @IsString()
  @IsNotEmpty()
  periodeId!: string;

  @IsString()
  @IsNotEmpty()
  cabangId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  tanggal!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  namaPengawas?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  catatanKejadian?: string;

  @IsOptional()
  @IsString()
  @IsIn(BAP_STATUS_VALUES)
  status?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AbsensiUjianHarianItemDto)
  absensi?: AbsensiUjianHarianItemDto[];
}
