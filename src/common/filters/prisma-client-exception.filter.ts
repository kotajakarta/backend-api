import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Prisma Client Exception Filter (Hardened).
 * Converts Prisma database errors into safe, user-friendly HTTP responses
 * WITHOUT leaking internal database structure, query details, or table names.
 * 
 * Standard: OWASP Error Handling — never expose ORM/SQL internals
 */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaClientExceptionFilter implements ExceptionFilter {
  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();
    
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'A database error occurred.';
    // `code`/`params` diterjemahkan frontend (errors.json); `message` tetap untuk klien lama.
    let code = 'DATABASE_ERROR';
    let params: Record<string, unknown> | undefined;

    // Map Prisma error codes to safe user-facing messages
    switch (exception.code) {
      case 'P2002':
        status = HttpStatus.CONFLICT;
        code = 'DATA_DUPLIKAT';
        if (exception.meta && exception.meta.target) {
          const fields = (exception.meta.target as string[]).join(', ');
          params = { fields };
          message = `Data ${fields} yang Anda masukkan sudah terdaftar (duplikat).`;
        } else {
          code = 'DATA_DUPLIKAT_UMUM';
          message = 'A record with this data already exists.';
        }
        break;
      case 'P2025':
        status = HttpStatus.NOT_FOUND;
        code = 'DATA_TIDAK_DITEMUKAN';
        message = 'The requested record was not found.';
        break;
      case 'P2003':
        status = HttpStatus.BAD_REQUEST;
        code = 'DATA_RELASI_TIDAK_VALID';
        message = 'This operation references a record that does not exist.';
        break;
      case 'P2014':
        status = HttpStatus.BAD_REQUEST;
        code = 'DATA_RELASI_TIDAK_VALID';
        message = 'This operation violates a data relationship constraint.';
        break;
      default:
        if (exception.code.startsWith('P2')) {
          status = HttpStatus.BAD_REQUEST;
          const targetField = (exception.meta?.target as string[])?.join(', ') || (exception.meta?.cause as string);
          code = targetField ? 'DATA_TIDAK_VALID' : 'DATA_TIDAK_VALID_UMUM';
          if (targetField) params = { field: targetField };
          message = targetField ? `Data tidak valid pada field: ${targetField}` : 'Gagal memproses data. Mohon periksa kembali data yang dimasukkan.';
        }
        break;
    }

    // Log full error internally for debugging (never exposed to client)
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'DB_ERROR',
      requestId: (request as any).requestId || 'N/A',
      prismaCode: exception.code,
      prismaMessage: exception.message,
      prismaMeta: exception.meta,
    }));

    response.status(status).json({
      statusCode: status,
      message,
      code,
      ...(params ? { params } : {}),
      timestamp: new Date().toISOString(),
    });
  }
}
