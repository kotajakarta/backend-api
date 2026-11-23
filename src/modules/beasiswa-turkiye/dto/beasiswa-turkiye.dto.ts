import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateAngkatanDto {
  @IsInt()
  @Min(2020)
  tahun!: number;

  @IsString()
  nama!: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  keterangan?: string;
}

export class UpdateAngkatanDto {
  @IsOptional()
  @IsString()
  nama?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  keterangan?: string;
}

export class BulkTarikPesertaTurkiyeDto {
  @IsString()
  @IsNotEmpty({ message: 'angkatanId wajib diisi' })
  angkatanId!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Pilih minimal 1 santri untuk ditarik' })
  @IsString({ each: true })
  studentIds!: string[];
}

export class UpsertPesertaTurkiyeDto {
  @IsString()
  angkatanId!: string;

  @IsOptional()
  @IsString()
  studentId?: string | null;

  @IsOptional()
  @IsString()
  cabangId?: string;

  @IsOptional()
  @IsInt()
  siraNo?: number | null;

  @IsIn(['L', 'P'])
  jenisKelamin!: 'L' | 'P';

  // 2. Info Asrama
  @IsOptional() @IsString() negaraAsal?: string;
  @IsOptional() @IsString() mintikaAsal?: string | null;
  @IsOptional() @IsString() yurtAsal?: string | null;
  @IsOptional() @IsString() namaGuruPembimbing?: string | null;
  @IsOptional() @IsString() noHpGuruPembimbing?: string | null;
  @IsOptional() @IsString() glodemyNo?: string | null;
  @IsOptional() @IsString() nik?: string | null;

  // 3. Info Paspor
  @IsString() namaDepanPaspor!: string;
  @IsOptional() @IsString() namaBelakangPaspor?: string | null;
  @IsOptional() @IsString() nomorPaspor?: string | null;
  @IsOptional() @IsString() tempatLahirPaspor?: string | null;
  @IsOptional() @IsString() tanggalLahirPaspor?: string | null;
  @IsOptional() @IsString() tanggalTerbitPaspor?: string | null;
  @IsOptional() @IsString() tanggalExpiredPaspor?: string | null;
  @IsOptional() @IsString() kantorPenerbitPaspor?: string | null;

  // 4. Validasi Paspor
  @IsOptional() @IsBoolean() validasiKursus?: boolean;
  @IsOptional() @IsBoolean() validasiMintika?: boolean;
  @IsOptional() @IsBoolean() validasiBolge?: boolean;
  @IsOptional() @IsBoolean() validasiRikBolge?: boolean;

  // 7. Pelajaran
  @IsOptional() @IsString() levelBahasaTurki?: string | null;
  @IsOptional() @IsString() levelBahasaArab?: string | null;
  @IsOptional() @IsString() statusHafalan?: string | null;
  @IsOptional() @IsString() penilaianAkhlak?: string | null;
  @IsOptional() @IsNumber() nilaiUjianTulis?: number | null;
  @IsOptional() @IsNumber() nilaiUjianLisan?: number | null;
  @IsOptional() @IsNumber() nilaiUjianTurki?: number | null;

  // 8. Muadele
  @IsOptional() @IsString() jenisIjazah?: string | null;
  @IsOptional() @IsString() kelasPenyetaraan?: string | null;
  @IsOptional() @IsString() tingkatIjazah?: string | null;

  // 10. Keluarga
  @IsOptional() @IsString() noHpPelajar?: string | null;
  @IsOptional() @IsString() statusIbu?: string | null;
  @IsOptional() @IsString() namaIbu?: string | null;
  @IsOptional() @IsString() noHpIbu?: string | null;
  @IsOptional() @IsString() statusAyah?: string | null;
  @IsOptional() @IsString() namaAyah?: string | null;
  @IsOptional() @IsString() noHpAyah?: string | null;
  @IsOptional() @IsString() statusOrangTuaGabungan?: string | null;

  // 11. Alamat
  @IsOptional() @IsString() alamatJalan?: string | null;
  @IsOptional() @IsString() desaKelurahan?: string | null;
  @IsOptional() @IsString() kecamatan?: string | null;
  @IsOptional() @IsString() kabupatenKota?: string | null;
  @IsOptional() @IsString() provinsi?: string | null;
  @IsOptional() @IsString() kodePos?: string | null;

  // 12 & 14. Muvafakatname & Checklist
  @IsOptional() @IsString() statusKebutuhanMuvafakat?: string | null;
  @IsOptional() @IsString() statusKelengkapanMuvafakat?: string | null;
  @IsOptional() @IsString() jenisSuratIzinWali?: string | null;
  @IsOptional() @IsBoolean() hardCopyFotoBiometrik?: boolean;

  @IsOptional()
  @IsString()
  jenisVisa?: string | null;

  @IsOptional()
  @IsIn(['DRAFT', 'DIAJUKAN', 'TERVERIFIKASI_WILAYAH', 'PROSES_VISA', 'SIAP_BERANGKAT', 'BERANGKAT'])
  statusAlur?: string;
}

export class UpdateVisaTiketTurkiyeDto {
  // 5. Pengurusan Visa
  @IsOptional() @IsString() jenisVisa?: string | null;
  @IsOptional() @IsString() basvuruDurumu?: string | null;
  @IsOptional() @IsString() noReferansVisa?: string | null;
  @IsOptional() @IsString() noPermohonanVisaVps?: string | null;
  @IsOptional() @IsString() mulakatTarihi?: string | null;
  @IsOptional() @IsString() mulakatSaati?: string | null;
  @IsOptional() @IsBoolean() mulakatDurumu?: boolean;
  @IsOptional() @IsString() statusVisa?: string;
  @IsOptional() @IsString() vizeAlinmaDurumu?: string | null;
  @IsOptional() @IsString() nomorVisa?: string | null;
  @IsOptional() @IsString() masaBerlakuVisa?: string | null;
  @IsOptional() @IsString() pasaportTeslimTarihi?: string | null;
  @IsOptional() @IsString() teslimAlan?: string | null;
  @IsOptional() @IsString() catatanVisa?: string | null;

  // Data Sponsor Visa (Dernek)
  @IsOptional() @IsString() dernekAdi?: string | null;
  @IsOptional() @IsString() dernekAdres?: string | null;
  @IsOptional() @IsString() dernekTelp?: string | null;
  @IsOptional() @IsString() dernekEmail?: string | null;

  // 6. Tiket & Kedatangan
  @IsOptional() @IsString() arrivalDate?: string | null;
  @IsOptional() @IsString() statusTiket?: string | null;
  @IsOptional() @IsString() maskapai?: string | null;
  @IsOptional() @IsString() kodePenerbangan?: string | null;
  @IsOptional() @IsString() bandaraBerangkat?: string | null;
  @IsOptional() @IsString() tanggalBerangkat?: string | null;
  @IsOptional() @IsString() jamBerangkat?: string | null;
  @IsOptional() @IsString() tanggalTiba?: string | null;
  @IsOptional() @IsString() jamTiba?: string | null;
  @IsOptional() @IsString() bandaraTujuan?: string | null;
  @IsOptional() @IsString() statusKedatangan?: string | null;
  @IsOptional() @IsString() kloterKeberangkatan?: string | null;

  // 9. Penempatan di Turki
  @IsOptional() @IsString() bolgeTujuan?: string | null;
  @IsOptional() @IsString() mintikaTujuan?: string | null;
  @IsOptional() @IsString() yurtTujuan?: string | null;
  @IsOptional() @IsString() daimiLevelTurki?: string | null;

  // 15. Tanggal Mulai Kursus
  @IsOptional() @IsString() tanggalMulaiKursusTurki?: string | null;

  @IsOptional()
  @IsIn(['DRAFT', 'DIAJUKAN', 'TERVERIFIKASI_WILAYAH', 'PROSES_VISA', 'SIAP_BERANGKAT', 'BERANGKAT'])
  statusAlur?: string;
}

export class VerifikasiBerkasTurkiyeDto {
  @IsIn(['MENUNGGU', 'VALID', 'REVISI'])
  statusVerifikasi!: 'MENUNGGU' | 'VALID' | 'REVISI';

  @IsOptional()
  @IsString()
  catatanRevisi?: string | null;
}

export class CreateBolgeDto {
  @IsString()
  nama!: string;
}

export class CreateMintikaDto {
  @IsString()
  bolgeId!: string;

  @IsString()
  nama!: string;
}

export class CreateYurtDto {
  @IsString()
  mintikaId!: string;

  @IsString()
  nama!: string;
}

export class UpdateNamaPenempatanDto {
  @IsString()
  nama!: string;
}

export class UpdateKomparasiPasporDto {
  @IsIn(['COCOK', 'REVISI'])
  statusKomparasiPaspor!: 'COCOK' | 'REVISI';

  @IsOptional()
  @IsString()
  catatanKomparasiPaspor?: string | null;
}

export class UpsertJenisVisaDto {
  @IsString()
  nama!: string;

  @IsOptional()
  @IsString()
  keterangan?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  activeCategories?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredBerkas?: string[] | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
