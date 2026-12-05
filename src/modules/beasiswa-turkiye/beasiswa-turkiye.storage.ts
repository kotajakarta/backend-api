import { BadRequestException, NotFoundException } from '@nestjs/common';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

export const MAX_BERKAS_TURKIYE_BYTES = 10 * 1024 * 1024; // 10 MB

export interface BerkasTurkiyeObjectStorage {
  uploadBuffer(
    objectKey: string,
    buffer: Buffer,
    mimetype?: string,
  ): Promise<{ bucket: string; key: string; url: string }>;
  getObjectBuffer(objectKey: string): Promise<Buffer | null>;
  deleteObject(objectKey: string): Promise<void>;
}

const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const ALLOWED_EXT = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

const STORAGE_ROOT = path.resolve(process.cwd(), 'uploads', 'beasiswa-turkiye');
const LEGACY_STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'beasiswa-turkiye');
const MINIO_PREFIX = 'beasiswa-turkiye';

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

function validasiMagicBytesBerkas(ext: string, buffer: Buffer): void {
  if (!buffer || buffer.length < 4) {
    throw new BadRequestException('Konten berkas tidak valid atau rusak.');
  }
  if (ext === '.pdf') {
    if (!buffer.subarray(0, 16).includes(Buffer.from('%PDF'))) {
      throw new BadRequestException('Konten berkas bukan dokumen PDF yang valid.');
    }
    return;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new BadRequestException('Konten berkas bukan gambar JPEG yang valid.');
    }
    return;
  }
  if (ext === '.png') {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buffer.length < 8 || !buffer.subarray(0, 8).equals(pngSig)) {
      throw new BadRequestException('Konten berkas bukan gambar PNG yang valid.');
    }
    return;
  }
  if (ext === '.webp') {
    const isRiff = buffer.subarray(0, 4).toString('ascii') === 'RIFF';
    const isWebp = buffer.length >= 12 && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!isRiff || !isWebp) {
      throw new BadRequestException('Konten berkas bukan gambar WEBP yang valid.');
    }
  }
}

export function resolveSafeBerkasPath(relativePath: string, root: string = STORAGE_ROOT): string {
  if (!relativePath || relativePath.includes('\0')) {
    throw new BadRequestException('Path berkas tidak valid.');
  }
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new BadRequestException('Path berkas tidak diizinkan.');
  }
  return resolved;
}

function toMinioBerkasKey(relativePath: string): string {
  const safeAbs = resolveSafeBerkasPath(relativePath, STORAGE_ROOT);
  const normalized = path.relative(STORAGE_ROOT, safeAbs).split(path.sep).join('/');
  return `${MINIO_PREFIX}/${normalized}`;
}

export async function simpanBerkasTurkiye(
  pesertaId: string,
  jenisBerkas: string,
  file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  minio?: BerkasTurkiyeObjectStorage,
): Promise<{ relativePath: string; safeName: string }> {
  validasiBerkasTurkiye(file);
  const ext = path.extname(file.originalname).toLowerCase();
  validasiMagicBytesBerkas(ext, file.buffer);

  const safePeserta = pesertaId.replace(/[^A-Za-z0-9_-]/g, '');
  const safeJenis = jenisBerkas.replace(/[^A-Za-z0-9_-]/g, '');
  const safeName = `${safeJenis}_${Date.now()}${ext}`;
  const relativePath = path.posix.join(safePeserta, safeName);
  const target = resolveSafeBerkasPath(relativePath);

  if (minio) {
    try {
      await minio.uploadBuffer(toMinioBerkasKey(relativePath), file.buffer, file.mimetype);
      return { relativePath, safeName };
    } catch (err) {
      console.warn('MinIO upload warning (beasiswa-turkiye), falling back to local uploads:', err);
    }
  }

  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, file.buffer);
  return { relativePath, safeName };
}

export async function bacaBerkasTurkiye(
  relativePath: string,
  minio?: BerkasTurkiyeObjectStorage,
): Promise<Buffer> {
  const target = resolveSafeBerkasPath(relativePath);

  if (minio) {
    const minioBuf = await minio.getObjectBuffer(toMinioBerkasKey(relativePath));
    if (minioBuf) {
      return minioBuf;
    }
  }

  try {
    return await readFile(target);
  } catch {
    // Fallback ke lokasi legacy (storage/beasiswa-turkiye) jika ada berkas lama
  }

  try {
    const legacyTarget = resolveSafeBerkasPath(relativePath, LEGACY_STORAGE_ROOT);
    return await readFile(legacyTarget);
  } catch {
    throw new NotFoundException('File berkas tidak ditemukan di penyimpanan.');
  }
}

export async function hapusBerkasTurkiye(
  relativePath: string,
  minio?: BerkasTurkiyeObjectStorage,
): Promise<void> {
  const target = resolveSafeBerkasPath(relativePath);

  if (minio) {
    await minio.deleteObject(toMinioBerkasKey(relativePath));
  }

  for (const candidate of [target, resolveSafeBerkasPath(relativePath, LEGACY_STORAGE_ROOT)]) {
    try {
      await unlink(candidate);
    } catch {
      // Abaikan jika file sudah tidak ada di disk
    }
  }
}
