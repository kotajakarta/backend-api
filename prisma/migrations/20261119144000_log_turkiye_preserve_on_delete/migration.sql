ALTER TABLE "pesantren"."log_paspor_turkiye"
  ALTER COLUMN "peserta_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "angkatan_id" TEXT,
  ADD COLUMN IF NOT EXISTS "cabang_id" TEXT,
  ADD COLUMN IF NOT EXISTS "wilayah_id" TEXT,
  ADD COLUMN IF NOT EXISTS "jenis_kelamin" TEXT,
  ADD COLUMN IF NOT EXISTS "nama_peserta" TEXT;

ALTER TABLE "pesantren"."log_paspor_turkiye"
  DROP CONSTRAINT IF EXISTS "log_paspor_turkiye_peserta_id_fkey";

ALTER TABLE "pesantren"."log_paspor_turkiye"
  ADD CONSTRAINT "log_paspor_turkiye_peserta_id_fkey"
  FOREIGN KEY ("peserta_id") REFERENCES "pesantren"."peserta_turkiye"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "log_paspor_turkiye_angkatan_id_created_at_idx"
  ON "pesantren"."log_paspor_turkiye"("angkatan_id", "created_at");
