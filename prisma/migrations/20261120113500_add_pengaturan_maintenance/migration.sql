-- CreateTable
CREATE TABLE IF NOT EXISTS "core"."pengaturan_maintenance" (
    "id" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL DEFAULT 'Sistem Sedang Dalam Pemeliharaan',
    "message" TEXT NOT NULL DEFAULT 'Mohon maaf, sistem sedang dalam pemeliharaan terjadwal untuk pembaruan fitur dan peningkatan performa. Silakan coba kembali beberapa saat lagi.',
    "scheduled_start_at" TIMESTAMP(3),
    "scheduled_end_at" TIMESTAMP(3),
    "notice_minutes_before" INTEGER NOT NULL DEFAULT 30,
    "allow_superadmin_bypass" BOOLEAN NOT NULL DEFAULT true,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pengaturan_maintenance_pkey" PRIMARY KEY ("id")
);
