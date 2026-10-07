import type { HttpException } from '@nestjs/common';
import type { ErrorCode } from './error-codes.js';

/**
 * Exception Nest standar yang body-nya membawa `code` (+ `params`) untuk diterjemahkan frontend.
 * `message` tetap teks Indonesia agar klien lama dan test yang membandingkan teks tidak berubah.
 */
export function appError<T extends HttpException>(
  Exc: new (body: object) => T,
  code: ErrorCode,
  message: string,
  params?: Record<string, unknown>,
): T {
  return new Exc(params ? { message, code, params } : { message, code });
}
