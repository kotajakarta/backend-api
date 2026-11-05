-- Bank soal kini PG-only: editor soal tidak menyediakan tipe ESSAY, sehingga target esai
-- tidak dapat dipenuhi guru. Default kolom diubah ke 0 dan sisa nilai lama (default 5) dinolkan.
ALTER TABLE "bank_soal"."bank_soal_assignments" ALTER COLUMN "target_essay_count" SET DEFAULT 0;
UPDATE "bank_soal"."bank_soal_assignments" SET "target_essay_count" = 0 WHERE "target_essay_count" <> 0;
