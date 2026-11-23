-- CreateTable
CREATE TABLE IF NOT EXISTS "bank_soal"."question_groups" (
    "id" TEXT NOT NULL,
    "question_bank_id" TEXT NOT NULL,
    "title" TEXT,
    "stimulus_html" TEXT NOT NULL,
    "order_index" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_groups_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "bank_soal"."question_items"
    ADD COLUMN IF NOT EXISTS "group_id" TEXT,
    ADD COLUMN IF NOT EXISTS "group_order_index" INTEGER;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "question_groups_question_bank_id_idx" ON "bank_soal"."question_groups"("question_bank_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "question_items_group_id_idx" ON "bank_soal"."question_items"("group_id");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'question_groups_question_bank_id_fkey'
    ) THEN
        ALTER TABLE "bank_soal"."question_groups"
            ADD CONSTRAINT "question_groups_question_bank_id_fkey"
            FOREIGN KEY ("question_bank_id")
            REFERENCES "bank_soal"."question_banks"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'question_items_group_id_fkey'
    ) THEN
        ALTER TABLE "bank_soal"."question_items"
            ADD CONSTRAINT "question_items_group_id_fkey"
            FOREIGN KEY ("group_id")
            REFERENCES "bank_soal"."question_groups"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
