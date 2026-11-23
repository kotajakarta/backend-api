-- Modul Tes IQ (Sesi, Norma Konversi Usia+Skor -> IQ, dan Hasil Tes IQ)
CREATE TABLE IF NOT EXISTS "pesantren"."tes_iq_sesi" (
  "id" TEXT NOT NULL,
  "nama" TEXT NOT NULL,
  "tahun" INTEGER NOT NULL,
  "question_bank_id" TEXT,
  "jumlah_soal" INTEGER NOT NULL DEFAULT 60,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "is_published_to_cabang" BOOLEAN NOT NULL DEFAULT false,
  "keterangan" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tes_iq_sesi_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tes_iq_sesi_question_bank_id_fkey"
    FOREIGN KEY ("question_bank_id") REFERENCES "bank_soal"."question_banks"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "tes_iq_sesi_tahun_is_active_idx"
  ON "pesantren"."tes_iq_sesi"("tahun", "is_active");

CREATE TABLE IF NOT EXISTS "pesantren"."tes_iq_norma_konversi" (
  "id" TEXT NOT NULL,
  "usia_min" INTEGER NOT NULL,
  "usia_max" INTEGER NOT NULL,
  "skor_mentah_min" INTEGER NOT NULL,
  "skor_mentah_max" INTEGER NOT NULL,
  "nilai_iq" INTEGER NOT NULL,
  "kategori" TEXT NOT NULL,
  "keterangan" TEXT,
  "urutan" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tes_iq_norma_konversi_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "tes_iq_norma_konversi_range_idx"
  ON "pesantren"."tes_iq_norma_konversi"("usia_min", "usia_max", "skor_mentah_min", "skor_mentah_max");

CREATE TABLE IF NOT EXISTS "pesantren"."tes_iq_hasil" (
  "id" TEXT NOT NULL,
  "sesi_id" TEXT NOT NULL,
  "student_id" TEXT NOT NULL,
  "cabang_id" TEXT NOT NULL,
  "wilayah_id" TEXT,
  "kode_cabang" TEXT,
  "nis_lokal" TEXT,
  "usia_saat_tes" INTEGER,
  "jawaban" JSONB NOT NULL,
  "total_soal" INTEGER NOT NULL DEFAULT 60,
  "jumlah_benar" INTEGER NOT NULL DEFAULT 0,
  "jumlah_salah" INTEGER NOT NULL DEFAULT 0,
  "jumlah_kosong" INTEGER NOT NULL DEFAULT 0,
  "nilai_iq" INTEGER,
  "kategori_iq" TEXT,
  "file_url" TEXT,
  "confidence" DOUBLE PRECISION,
  "submitted_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tes_iq_hasil_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tes_iq_hasil_sesi_id_fkey"
    FOREIGN KEY ("sesi_id") REFERENCES "pesantren"."tes_iq_sesi"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tes_iq_hasil_student_id_fkey"
    FOREIGN KEY ("student_id") REFERENCES "core"."students"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tes_iq_hasil_cabang_id_fkey"
    FOREIGN KEY ("cabang_id") REFERENCES "core"."cabang"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tes_iq_hasil_wilayah_id_fkey"
    FOREIGN KEY ("wilayah_id") REFERENCES "core"."wilayah"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "tes_iq_hasil_sesi_id_student_id_key"
  ON "pesantren"."tes_iq_hasil"("sesi_id", "student_id");

CREATE INDEX IF NOT EXISTS "tes_iq_hasil_sesi_id_cabang_id_idx"
  ON "pesantren"."tes_iq_hasil"("sesi_id", "cabang_id");

CREATE INDEX IF NOT EXISTS "tes_iq_hasil_sesi_id_wilayah_id_idx"
  ON "pesantren"."tes_iq_hasil"("sesi_id", "wilayah_id");

CREATE INDEX IF NOT EXISTS "tes_iq_hasil_sesi_id_kategori_iq_idx"
  ON "pesantren"."tes_iq_hasil"("sesi_id", "kategori_iq");

-- Daftarkan modul TES_IQ ke core.system_modules dan beri akses default ke scope ALL, DAIMI, MUADALAH
INSERT INTO "core"."system_modules" ("id", "code", "name", "group", "description", "is_system", "created_at", "updated_at")
VALUES (
  gen_random_uuid()::text,
  'TES_IQ',
  'Tes IQ Santri (LJK OMR & Skor)',
  'Akademik & Evaluasi',
  'Pengelolaan sesi Tes IQ, cetak LJK A4, upload OMR cabang, dan hasil skor IQ khusus pusat',
  true,
  NOW(),
  NOW()
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "core"."program_scope_permissions" (
  "id", "scope_id", "module_id",
  "can_create", "can_read", "can_update", "can_delete", "can_export", "can_manage_files",
  "created_at", "updated_at"
)
SELECT
  gen_random_uuid()::text,
  ps."id",
  sm."id",
  true,
  true,
  CASE WHEN ps."code" = 'ALL' THEN true ELSE false END,
  CASE WHEN ps."code" = 'ALL' THEN true ELSE false END,
  CASE WHEN ps."code" = 'ALL' THEN true ELSE false END,
  true,
  NOW(),
  NOW()
FROM "core"."program_scopes" ps
JOIN "core"."system_modules" sm ON sm."code" = 'TES_IQ'
WHERE ps."code" IN ('ALL', 'DAIMI', 'MUADALAH', 'KIZ')
ON CONFLICT ("scope_id", "module_id") DO NOTHING;
