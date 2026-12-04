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

export function assertModuleEnabled(
  moduleKey: 'portalWalsanEnabled' | 'raporMuadalahEnabled' | 'cctvEnabled',
  customMessage?: string
) {
  if (moduleKey === 'cctvEnabled') {
    assertCctvEnabled(customMessage);
    return;
  }

  const filePath = path.join(process.cwd(), 'uploads', 'module-settings.json');
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const settings = JSON.parse(raw);
      if (settings && settings[moduleKey] === false) {
        const kode: ErrorCode = moduleKey === 'portalWalsanEnabled' ? 'MODUL_PORTAL_WALSAN_NONAKTIF' : 'MODUL_RAPOR_NONAKTIF';
        throw appError(
          ForbiddenException,
          kode,
          customMessage || `Modul ini (${moduleKey}) sedang dinonaktifkan oleh Administrator Pusat.`
        );
      }
    } catch (e: any) {
      if (e instanceof ForbiddenException) {
        throw e;
      }
    }
  }
}

export type LjkActiveMode = 'TRY_OUT' | 'UJIAN_ASLI';

/**
 * Membaca mode aktif scan LJK dari uploads/module-settings.json.
 * Default: 'TRY_OUT' agar tidak salah masuk ke e-Rapor sebelum musim ujian resmi diaktifkan Pusat.
 */
export function getLjkActiveMode(): LjkActiveMode {
  const filePath = path.join(process.cwd(), 'uploads', 'module-settings.json');
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const settings = JSON.parse(raw);
      if (settings?.ljkActiveMode === 'UJIAN_ASLI') {
        return 'UJIAN_ASLI';
      }
      if (settings?.ljkActiveMode === 'TRY_OUT') {
        return 'TRY_OUT';
      }
    } catch {
      // Fallback ke default TRY_OUT
    }
  }
  return 'TRY_OUT';
}

/**
 * Membaca status aktif/nonaktif fitur Upload PDF Masal LJK (OMR) untuk cabang dari uploads/module-settings.json.
 * Default: false (hanya aktif jika diaktifkan oleh Administrator Pusat).
 */
export function isLjkBulkPdfEnabled(): boolean {
  const filePath = path.join(process.cwd(), 'uploads', 'module-settings.json');
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const settings = JSON.parse(raw);
      return settings?.ljkBulkPdfEnabled === true;
    } catch {
      return false;
    }
  }
  return false;
}

