-- AlterTable: formal.komparasi_emis add nama_emis and nama_verval
ALTER TABLE "formal"."komparasi_emis" ADD COLUMN IF NOT EXISTS "nama_emis" TEXT;
ALTER TABLE "formal"."komparasi_emis" ADD COLUMN IF NOT EXISTS "nama_verval" TEXT;
