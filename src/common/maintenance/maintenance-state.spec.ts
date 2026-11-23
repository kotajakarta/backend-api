/**
 * Run with:
 *   cd backend-api && npx tsx --test src/common/maintenance/maintenance-state.spec.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMaintenanceStatus,
  type MaintenanceConfigRecord,
} from './maintenance-state.js';

const baseConfig = (
  overrides: Partial<MaintenanceConfigRecord> = {},
): MaintenanceConfigRecord => ({
  isActive: false,
  title: 'Maintenance',
  message: 'Sedang update',
  scheduledStartAt: null,
  scheduledEndAt: null,
  noticeMinutesBefore: 30,
  allowSuperadminBypass: true,
  ...overrides,
});

describe('Maintenance State Evaluator', () => {
  it('mengembalikan NONE jika tidak aktif dan tidak ada jadwal', () => {
    const status = computeMaintenanceStatus(baseConfig(), new Date('2026-11-20T10:00:00Z'));
    assert.equal(status, 'NONE');
  });

  it('mengembalikan ACTIVE jika isActive = true (switch manual)', () => {
    const status = computeMaintenanceStatus(
      baseConfig({ isActive: true }),
      new Date('2026-11-20T10:00:00Z'),
    );
    assert.equal(status, 'ACTIVE');
  });

  it('mengembalikan SCHEDULED dalam jendela noticeMinutesBefore sebelum jadwal mulai', () => {
    const cfg = baseConfig({
      scheduledStartAt: new Date('2026-11-20T15:00:00Z'),
      scheduledEndAt: new Date('2026-11-20T16:00:00Z'),
      noticeMinutesBefore: 30,
    });
    // 45 menit sebelum mulai -> NONE
    assert.equal(computeMaintenanceStatus(cfg, new Date('2026-11-20T14:15:00Z')), 'NONE');
    // 20 menit sebelum mulai -> SCHEDULED
    assert.equal(computeMaintenanceStatus(cfg, new Date('2026-11-20T14:40:00Z')), 'SCHEDULED');
  });

  it('otomatis ACTIVE saat memasuki rentang scheduledStartAt..scheduledEndAt dan kembali NONE setelah selesai', () => {
    const cfg = baseConfig({
      scheduledStartAt: new Date('2026-11-20T15:00:00Z'),
      scheduledEndAt: new Date('2026-11-20T16:00:00Z'),
      noticeMinutesBefore: 30,
    });
    assert.equal(computeMaintenanceStatus(cfg, new Date('2026-11-20T15:00:00Z')), 'ACTIVE');
    assert.equal(computeMaintenanceStatus(cfg, new Date('2026-11-20T15:30:00Z')), 'ACTIVE');
    assert.equal(computeMaintenanceStatus(cfg, new Date('2026-11-20T16:00:00Z')), 'NONE');
  });
});
