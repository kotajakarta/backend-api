-- Additive migration: tambah kolom sistem_hafizlik (SISTEM_LAMA / SISTEM_BARU) pada tabel hafalan_al_quran
ALTER TABLE "formal"."hafalan_al_quran"
  ADD COLUMN IF NOT EXISTS "sistem_hafizlik" TEXT NOT NULL DEFAULT 'SISTEM_LAMA';
