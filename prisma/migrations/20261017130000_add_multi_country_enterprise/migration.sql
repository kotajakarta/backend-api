-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "core"."FormTargetType" AS ENUM ('STUDENT', 'STAFF');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "core"."FormInputType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'SELECT', 'FILE_UPLOAD', 'TEXTAREA');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- CreateTable: countries
CREATE TABLE IF NOT EXISTS "core"."countries" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "phone_code" TEXT,
  "currency" TEXT,
  "currency_symbol" TEXT,
  "timezone" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "countries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "countries_code_key" ON "core"."countries"("code");

-- AlterTable: cabang (add country_id)
ALTER TABLE "core"."cabang" ADD COLUMN IF NOT EXISTS "country_id" TEXT;

DO $$ BEGIN
  ALTER TABLE "core"."cabang" ADD CONSTRAINT "cabang_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- AlterTable: biodata (add country_specific_data)
ALTER TABLE "core"."biodata" ADD COLUMN IF NOT EXISTS "country_specific_data" JSONB DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS "biodata_country_specific_data_idx" ON "core"."biodata" USING gin ("country_specific_data");

-- AlterTable: staff (add country_specific_data)
ALTER TABLE "core"."staff" ADD COLUMN IF NOT EXISTS "country_specific_data" JSONB DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS "staff_country_specific_data_idx" ON "core"."staff" USING gin ("country_specific_data");

-- CreateTable: program_scope_countries
CREATE TABLE IF NOT EXISTS "core"."program_scope_countries" (
  "id" TEXT NOT NULL,
  "scope_id" TEXT NOT NULL,
  "country_id" TEXT NOT NULL,
  CONSTRAINT "program_scope_countries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "program_scope_countries_scope_id_country_id_key" ON "core"."program_scope_countries"("scope_id", "country_id");

DO $$ BEGIN
  ALTER TABLE "core"."program_scope_countries" ADD CONSTRAINT "program_scope_countries_scope_id_fkey" FOREIGN KEY ("scope_id") REFERENCES "core"."program_scopes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "core"."program_scope_countries" ADD CONSTRAINT "program_scope_countries_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- CreateTable: country_field_configs
CREATE TABLE IF NOT EXISTS "core"."country_field_configs" (
  "id" TEXT NOT NULL,
  "country_id" TEXT NOT NULL,
  "target_type" "core"."FormTargetType" NOT NULL,
  "field_key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "description" TEXT,
  "input_type" "core"."FormInputType" NOT NULL DEFAULT 'TEXT',
  "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "placeholder" TEXT,
  "is_required" BOOLEAN NOT NULL DEFAULT false,
  "validation_rule" JSONB,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "country_field_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "country_field_configs_country_id_target_type_field_key_key" ON "core"."country_field_configs"("country_id", "target_type", "field_key");
CREATE INDEX IF NOT EXISTS "country_field_configs_country_id_target_type_is_active_idx" ON "core"."country_field_configs"("country_id", "target_type", "is_active");

DO $$ BEGIN
  ALTER TABLE "core"."country_field_configs" ADD CONSTRAINT "country_field_configs_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
