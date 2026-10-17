-- CreateTable: program_scope_permissions
CREATE TABLE IF NOT EXISTS "core"."program_scope_permissions" (
  "id" TEXT NOT NULL,
  "scope_id" TEXT NOT NULL,
  "module_id" TEXT NOT NULL,
  "can_create" BOOLEAN NOT NULL DEFAULT false,
  "can_read" BOOLEAN NOT NULL DEFAULT false,
  "can_update" BOOLEAN NOT NULL DEFAULT false,
  "can_delete" BOOLEAN NOT NULL DEFAULT false,
  "can_export" BOOLEAN NOT NULL DEFAULT false,
  "can_manage_files" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "program_scope_permissions_pkey" PRIMARY KEY ("id")
);

-- Unique index on (scope_id, module_id)
CREATE UNIQUE INDEX IF NOT EXISTS "program_scope_permissions_scope_id_module_id_key" ON "core"."program_scope_permissions"("scope_id", "module_id");

-- Foreign key constraints
DO $$ BEGIN
  ALTER TABLE "core"."program_scope_permissions" ADD CONSTRAINT "program_scope_permissions_scope_id_fkey" FOREIGN KEY ("scope_id") REFERENCES "core"."program_scopes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "core"."program_scope_permissions" ADD CONSTRAINT "program_scope_permissions_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "core"."system_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
