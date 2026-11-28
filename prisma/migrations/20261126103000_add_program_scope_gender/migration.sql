-- CreateEnum: ProgramGenderScope
DO $$ BEGIN
  CREATE TYPE "core"."ProgramGenderScope" AS ENUM ('ALL', 'L', 'P');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- AlterTable: program_scopes
ALTER TABLE "core"."program_scopes"
  ADD COLUMN IF NOT EXISTS "gender_scope" "core"."ProgramGenderScope" NOT NULL DEFAULT 'ALL';

-- Backfill existing gender-specific scopes (non-destructive)
UPDATE "core"."program_scopes"
SET "gender_scope" = 'L'
WHERE "code" = 'DAIMI' AND "is_global" = false AND "gender_scope" = 'ALL';

UPDATE "core"."program_scopes"
SET "gender_scope" = 'P'
WHERE "code" = 'KIZ' AND "is_global" = false AND "gender_scope" = 'ALL';
