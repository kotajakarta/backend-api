import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export const VALID_KENAIKAN_STATUS = [
  'NAIK_KELAS',
  'NAIK_TINGKAT',
  'TINGGAL_KELAS',
  'TINGGAL_TINGKAT',
  'LULUS',
  'PINDAH',
  'DROP_OUT',
] as const;

export type KenaikanStatusAkhir = (typeof VALID_KENAIKAN_STATUS)[number];

export class KenaikanKelasStudentDto {
  @IsString()
  @IsNotEmpty({ message: 'studentId wajib diisi' })
  studentId!: string;

  @IsString()
  @IsIn(VALID_KENAIKAN_STATUS, { message: 'statusAkhir tidak valid' })
  statusAkhir!: KenaikanStatusAkhir;
}

export class ProsesKenaikanKelasMassalDto {
  @IsString()
  @IsNotEmpty({ message: 'kelasAsalId wajib diisi' })
  kelasAsalId!: string;

  @IsString()
  @IsNotEmpty({ message: 'tahunAjaranLama wajib diisi' })
  tahunAjaranLama!: string;

  @IsString()
  @IsNotEmpty({ message: 'semesterLama wajib diisi' })
  semesterLama!: string;

  @IsString()
  @IsNotEmpty({ message: 'tahunAjaranBaru wajib diisi' })
  tahunAjaranBaru!: string;

  @IsString()
  @IsNotEmpty({ message: 'semesterBaru wajib diisi' })
  semesterBaru!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Daftar siswa tidak boleh kosong' })
  @ValidateNested({ each: true })
  @Type(() => KenaikanKelasStudentDto)
  students!: KenaikanKelasStudentDto[];
}

export class ProsesKenaikanBulkDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Daftar kelas asal tidak boleh kosong' })
  @IsString({ each: true })
  kelasAsalIds!: string[];

  @IsString()
  @IsNotEmpty({ message: 'tahunAjaranLama wajib diisi' })
  tahunAjaranLama!: string;

  @IsString()
  @IsNotEmpty({ message: 'semesterLama wajib diisi' })
  semesterLama!: string;

  @IsString()
  @IsNotEmpty({ message: 'tahunAjaranBaru wajib diisi' })
  tahunAjaranBaru!: string;

  @IsString()
  @IsNotEmpty({ message: 'semesterBaru wajib diisi' })
  semesterBaru!: string;
}
