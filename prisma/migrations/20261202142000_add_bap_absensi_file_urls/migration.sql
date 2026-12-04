-- Additive migration: tambah kolom berkas BAP bertanda tangan & Absensi bertanda tangan siswa
ALTER TABLE "formal"."bap_ujian"
  ADD COLUMN IF NOT EXISTS "bap_file_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "absensi_file_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
