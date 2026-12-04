-- Additive migration: BapUjianHarian & AbsensiUjianHarian
-- Tabel lama formal.bap_ujian dan formal.absensi_ujian tidak disentuh.

CREATE TABLE IF NOT EXISTS "formal"."bap_ujian_harian" (
    "id" TEXT NOT NULL,
    "periode_id" TEXT NOT NULL,
    "cabang_id" TEXT NOT NULL,
    "tanggal" DATE NOT NULL,
    "nama_pengawas" TEXT,
    "catatan_kejadian" TEXT,
    "foto_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "bap_file_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "absensi_file_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMP(3),
    "submitted_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bap_ujian_harian_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "formal"."absensi_ujian_harian" (
    "id" TEXT NOT NULL,
    "bap_harian_id" TEXT NOT NULL,
    "jadwal_ujian_id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'HADIR',
    "keterangan" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "absensi_ujian_harian_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "bap_ujian_harian_periode_id_cabang_id_tanggal_key"
    ON "formal"."bap_ujian_harian"("periode_id", "cabang_id", "tanggal");

CREATE INDEX IF NOT EXISTS "bap_ujian_harian_cabang_id_status_idx"
    ON "formal"."bap_ujian_harian"("cabang_id", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "absensi_ujian_harian_bap_harian_id_jadwal_ujian_id_student_id_key"
    ON "formal"."absensi_ujian_harian"("bap_harian_id", "jadwal_ujian_id", "student_id");

CREATE INDEX IF NOT EXISTS "absensi_ujian_harian_jadwal_ujian_id_idx"
    ON "formal"."absensi_ujian_harian"("jadwal_ujian_id");

CREATE INDEX IF NOT EXISTS "absensi_ujian_harian_student_id_idx"
    ON "formal"."absensi_ujian_harian"("student_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'bap_ujian_harian_periode_id_fkey'
    ) THEN
        ALTER TABLE "formal"."bap_ujian_harian"
            ADD CONSTRAINT "bap_ujian_harian_periode_id_fkey"
            FOREIGN KEY ("periode_id") REFERENCES "formal"."periode_ujian"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'bap_ujian_harian_cabang_id_fkey'
    ) THEN
        ALTER TABLE "formal"."bap_ujian_harian"
            ADD CONSTRAINT "bap_ujian_harian_cabang_id_fkey"
            FOREIGN KEY ("cabang_id") REFERENCES "core"."cabang"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'absensi_ujian_harian_bap_harian_id_fkey'
    ) THEN
        ALTER TABLE "formal"."absensi_ujian_harian"
            ADD CONSTRAINT "absensi_ujian_harian_bap_harian_id_fkey"
            FOREIGN KEY ("bap_harian_id") REFERENCES "formal"."bap_ujian_harian"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'absensi_ujian_harian_jadwal_ujian_id_fkey'
    ) THEN
        ALTER TABLE "formal"."absensi_ujian_harian"
            ADD CONSTRAINT "absensi_ujian_harian_jadwal_ujian_id_fkey"
            FOREIGN KEY ("jadwal_ujian_id") REFERENCES "formal"."jadwal_ujian"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'absensi_ujian_harian_student_id_fkey'
    ) THEN
        ALTER TABLE "formal"."absensi_ujian_harian"
            ADD CONSTRAINT "absensi_ujian_harian_student_id_fkey"
            FOREIGN KEY ("student_id") REFERENCES "core"."students"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
