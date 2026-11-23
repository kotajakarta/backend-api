-- Tambah kolom konfigurasi syarat dinamis (active_categories & required_berkas) pada jenis_visa_turkiye
ALTER TABLE "pesantren"."jenis_visa_turkiye"
  ADD COLUMN IF NOT EXISTS "active_categories" JSONB,
  ADD COLUMN IF NOT EXISTS "required_berkas" JSONB;

-- Seed 3 profil Jenis Visa standar apabila belum ada di tabel
INSERT INTO "pesantren"."jenis_visa_turkiye" (
  "id", "nama", "keterangan", "active_categories", "required_berkas", "is_active", "created_at", "updated_at"
)
VALUES
(
  gen_random_uuid()::text,
  'Student Visa (Visa Pelajar)',
  'Visa pelajar resmi untuk studi madrasah/universitas di Turki (17 berkas lengkap VIZE ISLEM)',
  '["identitas_paspor","asal_pembimbing","keluarga_kontak","alamat_rumah","pelajaran_nilai","muadele_ijazah","validasi_paspor","muvafakat_fisik","berkas_persyaratan","pengajuan_visa","hasil_visa","sponsor_dernek","tiket_penempatan"]'::jsonb,
  '["SOFTCOPY_FOTO_BIOMETRIK","LOA_KURSUS_BAHASA","SURAT_AKOMODASI_YAYASAN","MUVAFAKATNAME","PASPOR","KTP_PELAJAR","KTP_AYAH","KTP_IBU","RESERVASI_TIKET","KK","IJAZAH","SURAT_SEHAT","RONTGEN","MUTASI_REKENING_ORTU","ENTRY_FORM_TURKI","PAYMENT_INVOICE","QUESTION_FOR_TURKIYE","HISTORY_TRAVEL","TURKISH_LANGUAGE_COURSE_FORM","PASPOR_PENDAMPING","SCAN_VISA"]'::jsonb,
  true,
  NOW(),
  NOW()
),
(
  gen_random_uuid()::text,
  'Visa Kursus Bahasa Turki (TÖMER)',
  'Visa khusus program kursus bahasa Turki (tanpa syarat penyetaraan ijazah/muadele)',
  '["identitas_paspor","asal_pembimbing","keluarga_kontak","alamat_rumah","pelajaran_nilai","validasi_paspor","muvafakat_fisik","berkas_persyaratan","pengajuan_visa","hasil_visa","sponsor_dernek","tiket_penempatan"]'::jsonb,
  '["SOFTCOPY_FOTO_BIOMETRIK","TURKISH_LANGUAGE_COURSE_FORM","LOA_KURSUS_BAHASA","SURAT_AKOMODASI_YAYASAN","MUVAFAKATNAME","PASPOR","KTP_PELAJAR","KTP_AYAH","KTP_IBU","RESERVASI_TIKET","KK","SURAT_SEHAT","MUTASI_REKENING_ORTU","ENTRY_FORM_TURKI","PAYMENT_INVOICE","QUESTION_FOR_TURKIYE","SCAN_VISA"]'::jsonb,
  true,
  NOW(),
  NOW()
),
(
  gen_random_uuid()::text,
  'Short-Term / Istizan Visa',
  'Visa kunjungan singkat / izin khusus Istizan (fokus dokumen identitas, paspor, sponsor & tiket)',
  '["identitas_paspor","asal_pembimbing","keluarga_kontak","alamat_rumah","validasi_paspor","berkas_persyaratan","pengajuan_visa","hasil_visa","sponsor_dernek","tiket_penempatan"]'::jsonb,
  '["SOFTCOPY_FOTO_BIOMETRIK","SURAT_AKOMODASI_YAYASAN","PASPOR","KTP_PELAJAR","RESERVASI_TIKET","KK","MUTASI_REKENING_ORTU","ENTRY_FORM_TURKI","QUESTION_FOR_TURKIYE","HISTORY_TRAVEL","SCAN_VISA"]'::jsonb,
  true,
  NOW(),
  NOW()
)
ON CONFLICT ("nama") DO NOTHING;
