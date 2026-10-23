-- AlterTable: formal.komparasi_emis add is_emis_mandatory_complete
ALTER TABLE "formal"."komparasi_emis" ADD COLUMN IF NOT EXISTS "is_emis_mandatory_complete" BOOLEAN NOT NULL DEFAULT false;
