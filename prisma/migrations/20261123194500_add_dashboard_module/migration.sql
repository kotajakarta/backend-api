-- Daftarkan modul DASHBOARD ke core.system_modules agar bisa dikontrol melalui Matriks Hak Akses per Program Scope
INSERT INTO "core"."system_modules" ("id", "code", "name", "group", "description", "is_system", "created_at", "updated_at")
VALUES (
  gen_random_uuid()::text,
  'DASHBOARD',
  'Dashboard Utama (/dashboard)',
  'Utama',
  'Halaman ringkasan statistik, grafik, dan monitoring utama (/dashboard)',
  true,
  NOW(),
  NOW()
)
ON CONFLICT ("code") DO NOTHING;

-- Berikan izin default ke seluruh program scope yang sudah ada agar tidak memutus akses user aktif secara mendadak;
-- Admin dapat menonaktifkan izin DASHBOARD untuk scope tertentu melalui /dashboard/settings/users -> Matriks Hak Akses.
INSERT INTO "core"."program_scope_permissions" (
  "id", "scope_id", "module_id",
  "can_create", "can_read", "can_update", "can_delete", "can_export", "can_manage_files",
  "created_at", "updated_at"
)
SELECT
  gen_random_uuid()::text,
  ps."id",
  sm."id",
  CASE WHEN ps."code" = 'ALL' THEN true ELSE false END,
  true,
  CASE WHEN ps."code" = 'ALL' THEN true ELSE false END,
  CASE WHEN ps."code" = 'ALL' THEN true ELSE false END,
  true,
  CASE WHEN ps."code" = 'ALL' THEN true ELSE false END,
  NOW(),
  NOW()
FROM "core"."program_scopes" ps
JOIN "core"."system_modules" sm ON sm."code" = 'DASHBOARD'
ON CONFLICT ("scope_id", "module_id") DO NOTHING;
