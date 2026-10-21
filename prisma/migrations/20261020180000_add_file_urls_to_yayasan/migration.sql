-- AlterTable: core.yayasan add document file urls
ALTER TABLE "core"."yayasan" ADD COLUMN IF NOT EXISTS "file_akte_notaris_url" TEXT;
ALTER TABLE "core"."yayasan" ADD COLUMN IF NOT EXISTS "file_sk_kemenkumham_pendirian_url" TEXT;
ALTER TABLE "core"."yayasan" ADD COLUMN IF NOT EXISTS "file_akte_notaris_perubahan_url" TEXT;
ALTER TABLE "core"."yayasan" ADD COLUMN IF NOT EXISTS "file_sk_kemenkumham_perubahan_url" TEXT;
