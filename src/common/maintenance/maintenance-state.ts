export type MaintenanceStatus = 'NONE' | 'SCHEDULED' | 'ACTIVE';

export interface MaintenanceConfigRecord {
  isActive: boolean;
  title: string;
  message: string;
  scheduledStartAt: Date | null;
  scheduledEndAt: Date | null;
  noticeMinutesBefore: number;
  allowSuperadminBypass: boolean;
  updatedAt?: Date;
}

export interface MaintenancePublicState {
  status: MaintenanceStatus;
  isActive: boolean;
  title: string;
  message: string;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  noticeMinutesBefore: number;
  allowSuperadminBypass: boolean;
  serverTime: string;
}

export const DEFAULT_MAINTENANCE_TITLE = 'Sistem Sedang Dalam Pemeliharaan';
export const DEFAULT_MAINTENANCE_MESSAGE =
  'Mohon maaf, sistem sedang dalam pemeliharaan terjadwal untuk pembaruan fitur dan peningkatan performa. Silakan coba kembali beberapa saat lagi.';

export function computeMaintenanceStatus(
  config: MaintenanceConfigRecord,
  now: Date = new Date(),
): MaintenanceStatus {
  if (config.isActive) {
    return 'ACTIVE';
  }

  if (config.scheduledStartAt) {
    const startMs = config.scheduledStartAt.getTime();
    const endMs = config.scheduledEndAt ? config.scheduledEndAt.getTime() : null;
    const nowMs = now.getTime();

    // Otomatis aktif ketika memasuki rentang jadwal mulai .. selesai
    if (nowMs >= startMs && (endMs === null || nowMs < endMs)) {
      return 'ACTIVE';
    }

    // Fase pra-maintenance (banner peringatan)
    const noticeMs = Math.max(0, config.noticeMinutesBefore || 0) * 60_000;
    if (noticeMs > 0 && nowMs >= startMs - noticeMs && nowMs < startMs) {
      return 'SCHEDULED';
    }
  }

  return 'NONE';
}

export function toMaintenancePublicState(
  config: MaintenanceConfigRecord,
  now: Date = new Date(),
): MaintenancePublicState {
  return {
    status: computeMaintenanceStatus(config, now),
    isActive: config.isActive,
    title: config.title || DEFAULT_MAINTENANCE_TITLE,
    message: config.message || DEFAULT_MAINTENANCE_MESSAGE,
    scheduledStartAt: config.scheduledStartAt ? config.scheduledStartAt.toISOString() : null,
    scheduledEndAt: config.scheduledEndAt ? config.scheduledEndAt.toISOString() : null,
    noticeMinutesBefore: config.noticeMinutesBefore ?? 30,
    allowSuperadminBypass: config.allowSuperadminBypass ?? true,
    serverTime: now.toISOString(),
  };
}

// Cache singkat di memori agar MaintenanceGuard tidak query PostgreSQL di setiap request
const CACHE_TTL_MS = 5_000;
let cachedConfig: { value: MaintenanceConfigRecord; expiresAt: number } | null = null;

export function getCachedMaintenanceConfig(): MaintenanceConfigRecord | null {
  if (cachedConfig && Date.now() < cachedConfig.expiresAt) {
    return cachedConfig.value;
  }
  return null;
}

export function setCachedMaintenanceConfig(value: MaintenanceConfigRecord): void {
  cachedConfig = {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };
}

export function invalidateMaintenanceCache(): void {
  cachedConfig = null;
}
