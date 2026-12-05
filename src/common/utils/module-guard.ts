import * as fs from 'fs';
import * as path from 'path';
import { ForbiddenException } from '@nestjs/common';
import { appError } from '../errors/app-error.js';
import type { ErrorCode } from '../errors/error-codes.js';

/**
 * Memeriksa apakah fitur CCTV diaktifkan secara global melalui file .env (CCTV=true/false).
 * Mendukung variasi key: CCTV, cctv, ENABLE_CCTV, CCTV_ENABLED.
 */
export function isCctvEnabled(): boolean {
  const raw = process.env.CCTV ?? (process.env as any).cctv ?? process.env.ENABLE_CCTV ?? process.env.CCTV_ENABLED ?? 'true';
  const val = String(raw).trim().replace(/^["']|["']$/g, '').toLowerCase();
  if (val === 'false' || val === '0' || val === 'off' || val === 'no') {
    return false;
  }
  return true;
}

export function assertCctvEnabled(customMessage?: string) {
  if (!isCctvEnabled()) {
    throw appError(
      ForbiddenException,
      'MODUL_CCTV_NONAKTIF',
      customMessage || 'Fitur CCTV sedang dinonaktifkan oleh konfigurasi sistem (.env).'
    );
  }
}

export type LjkActiveMode = 'TRY_OUT' | 'UJIAN_ASLI';

let cachedModuleSettings: Record<string, unknown> | null = null;

/**
 * Menyimpan salinan pengaturan modul dari database ke cache memori
 * agar helper sinkron (guard/service) tidak bergantung pada file lokal container.
 */
export function setCachedModuleSettings(settings: Record<string, unknown>): void {
  cachedModuleSettings = { ...settings };
}

export function clearCachedModuleSettings(): void {
  cachedModuleSettings = null;
}

function readModuleSettingsSync(): Record<string, unknown> {
  if (cachedModuleSettings !== null) {
    return cachedModuleSettings;
  }
  const filePath = path.join(process.cwd(), 'uploads', 'module-settings.json');
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export function assertModuleEnabled(
  moduleKey: 'portalWalsanEnabled' | 'raporMuadalahEnabled' | 'cctvEnabled',
  customMessage?: string
) {
  if (moduleKey === 'cctvEnabled') {
    assertCctvEnabled(customMessage);
    return;
  }

  const settings = readModuleSettingsSync();
  if (settings && settings[moduleKey] === false) {
    const kode: ErrorCode = moduleKey === 'portalWalsanEnabled' ? 'MODUL_PORTAL_WALSAN_NONAKTIF' : 'MODUL_RAPOR_NONAKTIF';
    throw appError(
      ForbiddenException,
      kode,
      customMessage || `Modul ini (${moduleKey}) sedang dinonaktifkan oleh Administrator Pusat.`
    );
  }
}

/**
 * Membaca mode aktif scan LJK dari cache database (fallback ke uploads/module-settings.json).
 * Default: 'TRY_OUT' agar tidak salah masuk ke e-Rapor sebelum musim ujian resmi diaktifkan Pusat.
 */
export function getLjkActiveMode(): LjkActiveMode {
  const settings = readModuleSettingsSync();
  if (settings?.ljkActiveMode === 'UJIAN_ASLI') {
    return 'UJIAN_ASLI';
  }
  if (settings?.ljkActiveMode === 'TRY_OUT') {
    return 'TRY_OUT';
  }
  return 'TRY_OUT';
}

/**
 * Membaca status aktif/nonaktif fitur Upload PDF Masal LJK (OMR) untuk cabang dari cache database.
 * Default: false (hanya aktif jika diaktifkan oleh Administrator Pusat).
 */
export function isLjkBulkPdfEnabled(): boolean {
  const settings = readModuleSettingsSync();
  return settings?.ljkBulkPdfEnabled === true;
}

