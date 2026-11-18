import { BadRequestException } from '@nestjs/common';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

export const MAX_BERKAS_TURKIYE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const ALLOWED_EXT = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

const STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'beasiswa-turkiye');

export function validasiBerkasTurkiye(file: {
  originalname: string;
  mimetype: string;
  size: number;
}): void {
  if (!file || file.size <= 0) {
    throw new BadRequestException('Berkas kosong atau tidak valid.');
  }
  if (file.size > MAX_BERKAS_TURKIYE_BYTES) {
    throw new BadRequestException('Ukuran berkas maksimal 10 MB.');
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXT.has(ext) || !ALLOWED_MIME.has((file.mimetype || '').toLowerCase())) {
    throw new BadRequestException('Format berkas harus PDF, JPG, JPEG, PNG, atau WEBP.');
  }
}

export function resolveSafeBerkasPath(relativePath: string): string {
  if (!relativePath || relativePath.includes('\0')) {
    throw new BadRequestException('Path berkas tidak valid.');
  }
  const resolved = path.resolve(STORAGE_ROOT, relativePath);
  if (resolved !== STORAGE_ROOT && !resolved.startsWith(STORAGE_ROOT + path.sep)) {
    throw new BadRequestException('Path berkas tidak diizinkan.');
  }
  return resolved;
}

export async function simpanBerkasTurkiye(
  pesertaId: string,
  jenisBerkas: string,
  file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
): Promise<{ relativePath: string; safeName: string }> {
  validasiBerkasTurkiye(file);
  const safePeserta = pesertaId.replace(/[^A-Za-z0-9_-]/g, '');
  const safeJenis = jenisBerkas.replace(/[^A-Za-z0-9_-]/g, '');
  const ext = path.extname(file.originalname).toLowerCase();
  const safeName = `${safeJenis}_${Date.now()}${ext}`;
  const relativePath = path.join(safePeserta, safeName);
  const target = resolveSafeBerkasPath(relativePath);

  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, file.buffer);
  return { relativePath, safeName };
}

export async function bacaBerkasTurkiye(relativePath: string): Promise<Buffer> {
  const target = resolveSafeBerkasPath(relativePath);
  return readFile(target);
}

export async function hapusBerkasTurkiye(relativePath: string): Promise<void> {
  const target = resolveSafeBerkasPath(relativePath);
  try {
    await unlink(target);
  } catch {
    // Abaikan jika file sudah tidak ada di disk
  }
}
