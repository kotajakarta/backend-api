ALTER TABLE "pesantren"."peserta_turkiye"
  ADD COLUMN IF NOT EXISTS "status_komparasi_paspor" TEXT NOT NULL DEFAULT 'BELUM',
  ADD COLUMN IF NOT EXISTS "catatan_komparasi_paspor" TEXT,
  ADD COLUMN IF NOT EXISTS "dikomparasi_oleh" TEXT,
  ADD COLUMN IF NOT EXISTS "dikomparasi_at" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "pesantren"."log_paspor_turkiye" (
    "id" TEXT NOT NULL,
    "peserta_id" TEXT NOT NULL,
    "user_id" TEXT,
    "nama_user" TEXT NOT NULL,
    "scope_user" TEXT NOT NULL,
    "aksi" TEXT NOT NULL,
    "perubahan" JSONB,
    "catatan" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "log_paspor_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "log_paspor_turkiye_peserta_id_created_at_idx"
  ON "pesantren"."log_paspor_turkiye"("peserta_id", "created_at");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'log_paspor_turkiye_peserta_id_fkey'
  ) THEN
    ALTER TABLE "pesantren"."log_paspor_turkiye"
      ADD CONSTRAINT "log_paspor_turkiye_peserta_id_fkey"
      FOREIGN KEY ("peserta_id") REFERENCES "pesantren"."peserta_turkiye"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
