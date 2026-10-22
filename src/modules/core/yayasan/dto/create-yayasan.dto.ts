import { IsString, IsNotEmpty, IsOptional, IsBoolean } from 'class-validator';

export class CreateYayasanDto {
  @IsString()
  @IsNotEmpty()
  nama!: string;

  @IsString()
  @IsNotEmpty()
  wilayahId!: string;

  @IsString()
  @IsOptional()
  ketua?: string;

  @IsString()
  @IsOptional()
  sekretaris?: string;

  @IsString()
  @IsOptional()
  bendahara?: string;

  @IsString()
  @IsOptional()
  ketuaPembina?: string;

  @IsString()
  @IsOptional()
  anggotaPembina?: string;

  @IsString()
  @IsOptional()
  ketuaPengawas?: string;

  @IsString()
  @IsOptional()
  countryId?: string;

  @IsString()
  @IsOptional()
  alamatNegara?: string;

  @IsString()
  @IsOptional()
  alamatProvId?: string;

  @IsString()
  @IsOptional()
  alamatProvName?: string;

  @IsString()
  @IsOptional()
  alamatKabId?: string;

  @IsString()
  @IsOptional()
  alamatKabName?: string;

  @IsString()
  @IsOptional()
  alamatKecId?: string;

  @IsString()
  @IsOptional()
  alamatKecName?: string;

  @IsString()
  @IsOptional()
  alamatKelId?: string;

  @IsString()
  @IsOptional()
  alamatKelName?: string;

  @IsString()
  @IsOptional()
  alamatJalan?: string;

  @IsString()
  @IsOptional()
  kodePos?: string;

  @IsString()
  @IsOptional()
  noAkteNotaris?: string;

  @IsString()
  @IsOptional()
  namaNotaris?: string;

  @IsOptional()
  tanggalBerdiri?: string | Date;

  @IsString()
  @IsOptional()
  noAkteNotarisPerubahan?: string;

  @IsString()
  @IsOptional()
  namaNotarisPerubahan?: string;

  @IsOptional()
  tanggalAkteNotarisPerubahan?: string | Date;

  @IsString()
  @IsOptional()
  noSkKemenkumhamPendirian?: string;

  @IsString()
  @IsOptional()
  noSkKemenkumhamPerubahan?: string;

  @IsString()
  @IsOptional()
  fileAkteNotarisUrl?: string;

  @IsString()
  @IsOptional()
  fileSkKemenkumhamPendirianUrl?: string;

  @IsString()
  @IsOptional()
  fileAkteNotarisPerubahanUrl?: string;

  @IsString()
  @IsOptional()
  fileSkKemenkumhamPerubahanUrl?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
