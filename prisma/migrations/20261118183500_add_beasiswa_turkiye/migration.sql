CREATE TABLE IF NOT EXISTS "pesantren"."angkatan_turkiye" (
    "id" TEXT NOT NULL,
    "tahun" INTEGER NOT NULL,
    "nama" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "keterangan" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "angkatan_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "angkatan_turkiye_tahun_key" ON "pesantren"."angkatan_turkiye"("tahun");

CREATE TABLE IF NOT EXISTS "pesantren"."peserta_turkiye" (
    "id" TEXT NOT NULL,
    "angkatan_id" TEXT NOT NULL,
    "student_id" TEXT,
    "cabang_id" TEXT NOT NULL,
    "wilayah_id" TEXT NOT NULL,
    "sira_no" INTEGER,
    "jenis_kelamin" TEXT NOT NULL,
    "negara_asal" TEXT NOT NULL DEFAULT 'Indonesia',
    "mintika_asal" TEXT,
    "yurt_asal" TEXT,
    "nama_guru_pembimbing" TEXT,
    "no_hp_guru_pembimbing" TEXT,
    "glodemy_no" TEXT,
    "nik" TEXT,
    "nama_depan_paspor" TEXT NOT NULL,
    "nama_belakang_paspor" TEXT,
    "nomor_paspor" TEXT,
    "tempat_lahir_paspor" TEXT,
    "tanggal_lahir_paspor" TIMESTAMP(3),
    "tanggal_terbit_paspor" TIMESTAMP(3),
    "tanggal_expired_paspor" TIMESTAMP(3),
    "kantor_penerbit_paspor" TEXT,
    "validasi_kursus" BOOLEAN NOT NULL DEFAULT false,
    "validasi_mintika" BOOLEAN NOT NULL DEFAULT false,
    "validasi_bolge" BOOLEAN NOT NULL DEFAULT false,
    "validasi_rik_bolge" BOOLEAN NOT NULL DEFAULT false,
    "basvuru_durumu" TEXT,
    "no_referans_visa" TEXT,
    "no_permohonan_visa_vps" TEXT,
    "mulakat_tarihi" TIMESTAMP(3),
    "mulakat_saati" TEXT,
    "mulakat_durumu" BOOLEAN NOT NULL DEFAULT false,
    "status_visa" TEXT NOT NULL DEFAULT 'BELUM',
    "vize_alinma_durumu" TEXT,
    "nomor_visa" TEXT,
    "masa_berlaku_visa" TIMESTAMP(3),
    "pasaport_teslim_tarihi" TIMESTAMP(3),
    "teslim_alan" TEXT,
    "catatan_visa" TEXT,
    "dernek_adi" TEXT,
    "dernek_adres" TEXT,
    "dernek_telp" TEXT,
    "dernek_email" TEXT,
    "arrival_date" TIMESTAMP(3),
    "status_tiket" TEXT,
    "maskapai" TEXT,
    "kode_penerbangan" TEXT,
    "bandara_berangkat" TEXT,
    "tanggal_berangkat" TIMESTAMP(3),
    "jam_berangkat" TEXT,
    "tanggal_tiba" TIMESTAMP(3),
    "jam_tiba" TEXT,
    "bandara_tujuan" TEXT,
    "status_kedatangan" TEXT,
    "kloter_keberangkatan" TEXT,
    "level_bahasa_turki" TEXT,
    "level_bahasa_arab" TEXT,
    "status_hafalan" TEXT,
    "penilaian_akhlak" TEXT,
    "nilai_ujian_tulis" DOUBLE PRECISION,
    "nilai_ujian_lisan" DOUBLE PRECISION,
    "nilai_ujian_turki" DOUBLE PRECISION,
    "jenis_ijazah" TEXT,
    "kelas_penyetaraan" TEXT,
    "tingkat_ijazah" TEXT,
    "bolge_tujuan" TEXT,
    "mintika_tujuan" TEXT,
    "yurt_tujuan" TEXT,
    "daimi_level_turki" TEXT,
    "no_hp_pelajar" TEXT,
    "status_ibu" TEXT,
    "nama_ibu" TEXT,
    "no_hp_ibu" TEXT,
    "status_ayah" TEXT,
    "nama_ayah" TEXT,
    "no_hp_ayah" TEXT,
    "status_orang_tua_gabungan" TEXT,
    "alamat_jalan" TEXT,
    "desa_kelurahan" TEXT,
    "kecamatan" TEXT,
    "kabupaten_kota" TEXT,
    "provinsi" TEXT,
    "kode_pos" TEXT,
    "status_kebutuhan_muvafakat" TEXT,
    "status_kelengkapan_muvafakat" TEXT,
    "jenis_surat_izin_wali" TEXT,
    "hard_copy_foto_biometrik" BOOLEAN NOT NULL DEFAULT false,
    "tanggal_mulai_kursus_turki" TIMESTAMP(3),
    "status_alur" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "peserta_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "peserta_turkiye_angkatan_id_student_id_key" ON "pesantren"."peserta_turkiye"("angkatan_id", "student_id");
CREATE INDEX IF NOT EXISTS "peserta_turkiye_angkatan_id_wilayah_id_jenis_kelamin_idx" ON "pesantren"."peserta_turkiye"("angkatan_id", "wilayah_id", "jenis_kelamin");
CREATE INDEX IF NOT EXISTS "peserta_turkiye_angkatan_id_cabang_id_idx" ON "pesantren"."peserta_turkiye"("angkatan_id", "cabang_id");

CREATE TABLE IF NOT EXISTS "pesantren"."berkas_turkiye" (
    "id" TEXT NOT NULL,
    "peserta_id" TEXT NOT NULL,
    "jenis_berkas" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_path" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "status_verifikasi" TEXT NOT NULL DEFAULT 'MENUNGGU',
    "catatan_revisi" TEXT,
    "verified_by_id" TEXT,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "berkas_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "berkas_turkiye_peserta_id_jenis_berkas_key" ON "pesantren"."berkas_turkiye"("peserta_id", "jenis_berkas");

ALTER TABLE "pesantren"."peserta_turkiye"
  ADD CONSTRAINT "peserta_turkiye_angkatan_id_fkey" FOREIGN KEY ("angkatan_id") REFERENCES "pesantren"."angkatan_turkiye"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pesantren"."peserta_turkiye"
  ADD CONSTRAINT "peserta_turkiye_cabang_id_fkey" FOREIGN KEY ("cabang_id") REFERENCES "core"."cabang"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pesantren"."peserta_turkiye"
  ADD CONSTRAINT "peserta_turkiye_wilayah_id_fkey" FOREIGN KEY ("wilayah_id") REFERENCES "core"."wilayah"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pesantren"."berkas_turkiye"
  ADD CONSTRAINT "berkas_turkiye_peserta_id_fkey" FOREIGN KEY ("peserta_id") REFERENCES "pesantren"."peserta_turkiye"("id") ON DELETE CASCADE ON UPDATE CASCADE;
