CREATE TABLE IF NOT EXISTS "pesantren"."bolge_turkiye" (
    "id" TEXT NOT NULL,
    "nama" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bolge_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "bolge_turkiye_nama_key" ON "pesantren"."bolge_turkiye"("nama");

CREATE TABLE IF NOT EXISTS "pesantren"."mintika_turkiye" (
    "id" TEXT NOT NULL,
    "bolge_id" TEXT NOT NULL,
    "nama" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mintika_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "mintika_turkiye_bolge_id_nama_key" ON "pesantren"."mintika_turkiye"("bolge_id", "nama");

CREATE TABLE IF NOT EXISTS "pesantren"."yurt_turkiye" (
    "id" TEXT NOT NULL,
    "mintika_id" TEXT NOT NULL,
    "nama" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "yurt_turkiye_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "yurt_turkiye_mintika_id_nama_key" ON "pesantren"."yurt_turkiye"("mintika_id", "nama");

ALTER TABLE "pesantren"."mintika_turkiye"
  ADD CONSTRAINT "mintika_turkiye_bolge_id_fkey" FOREIGN KEY ("bolge_id") REFERENCES "pesantren"."bolge_turkiye"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pesantren"."yurt_turkiye"
  ADD CONSTRAINT "yurt_turkiye_mintika_id_fkey" FOREIGN KEY ("mintika_id") REFERENCES "pesantren"."mintika_turkiye"("id") ON DELETE CASCADE ON UPDATE CASCADE;
