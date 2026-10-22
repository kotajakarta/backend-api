-- AlterTable: core.yayasan add dewan pembina and dewan pengawas
ALTER TABLE "core"."yayasan" ADD COLUMN IF NOT EXISTS "ketua_pembina" TEXT;
ALTER TABLE "core"."yayasan" ADD COLUMN IF NOT EXISTS "anggota_pembina" TEXT;
ALTER TABLE "core"."yayasan" ADD COLUMN IF NOT EXISTS "ketua_pengawas" TEXT;
