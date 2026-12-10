-- Additive migration: tambah kolom riwayat remedial pada tabel nilai_formal
ALTER TABLE "formal"."nilai_formal"
  ADD COLUMN IF NOT EXISTS "nilai_awal" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "nilai_remedial" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "jumlah_remedial" INTEGER NOT NULL DEFAULT 0;
