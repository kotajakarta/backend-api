-- AlterTable: isolasi paket soal khusus modul Tes IQ agar tidak muncul di Bank Soal biasa
ALTER TABLE "bank_soal"."question_banks"
  ADD COLUMN IF NOT EXISTS "is_tes_iq" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "question_banks_is_tes_iq_idx"
  ON "bank_soal"."question_banks"("is_tes_iq");
