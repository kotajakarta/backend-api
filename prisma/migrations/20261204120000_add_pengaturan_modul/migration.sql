CREATE TABLE IF NOT EXISTS "core"."pengaturan_modul" (
    "id" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pengaturan_modul_pkey" PRIMARY KEY ("id")
);
