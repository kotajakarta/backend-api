-- AlterTable: jadwal_ujian (non-destructive, idempotent)
-- Tabel jadwal_ujian dibuat via `prisma db push`, jadi pakai IF EXISTS agar aman di DB yang belum memilikinya.
ALTER TABLE IF EXISTS "formal"."jadwal_ujian"
  ADD COLUMN IF NOT EXISTS "jenis_grup_daimi" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
