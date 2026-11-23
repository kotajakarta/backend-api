-- Tambah kolom jenis_visa pada peserta_turkiye dan tabel master jenis_visa_turkiye
ALTER TABLE "pesantren"."peserta_turkiye"
  ADD COLUMN IF NOT EXISTS "jenis_visa" TEXT;

CREATE TABLE IF NOT EXISTS "pesantren"."jenis_visa_turkiye" (
  "id" TEXT NOT NULL,
  "nama" TEXT NOT NULL,
  "keterangan" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "jenis_visa_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "jenis_visa_turkiye_nama_key"
  ON "pesantren"."jenis_visa_turkiye"("nama");
