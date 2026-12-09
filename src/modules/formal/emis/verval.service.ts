import { Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common';

export interface VervalStudentItem {
  pesertaDidikId: string;
  nik: string;
  nisn: string;
  nama: string;
  tempatLahir: string;
  tanggalLahir: string;
  namaIbuKandung: string;
  jenisKelamin: string;
  tingkatPendidikan?: string;
  isResidu?: boolean;
  residuDetail?: Record<string, string>;
  _source_lembaga?: string;
}

const VERVAL_QC_MAP: Record<string, string> = {
  qc_1: 'nisn_ganda',
  qc_2: 'nisn',
  qc_3: 'nama',
  qc_4: 'tempat_lahir',
  qc_5: 'tanggal_lahir',
  qc_6: 'ibu_kandung',
  qc_7: 'jenis_kelamin',
  qc_8: 'nik_dukcapil',
  qc_9: 'status_aktif',
  qc_10: 'ibu_kandung_dukcapil',
  qc_11: 'nik_ganda',
  qc_12: 'nisn_unik',
};

@Injectable()
export class VervalService {
  private readonly logger = new Logger(VervalService.name);

  private cleanCell(v: unknown): string {
    if (typeof v !== 'string') return String(v || '');
    const titleMatch = v.match(/title="([^"]*)"/);
    let val = titleMatch ? titleMatch[1] : v;
    val = val.replace(/<[^>]*>?/gm, '').trim();
    if (!val || ['""', '"""', '""""', '"'].includes(val)) {
      return 'Cek Kembali';
    }
    return val;
  }

  private cleanQuotes(str: unknown): string {
    return String(str || '').replace(/^['"]|['"]$/g, '').trim();
  }

  /**
   * Memastikan respons dari VervalPD benar-benar JSON valid dan bukan halaman HTML login
   * (portal CodeIgniter VervalPD sering membalas HTTP 200 HTML saat ci_session kedaluwarsa).
   */
  parseJsonResponseOrThrow(rawText: string, contentType?: string | null): Record<string, any> {
    const trimmed = (rawText || '').trim();
    const ct = (contentType || '').toLowerCase();
    const looksLikeHtml =
      ct.includes('text/html') ||
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<script');

    if (looksLikeHtml) {
      throw new HttpException(
        'Sesi cookie VervalPD telah kedaluwarsa atau diarahkan ke halaman login. Silakan perbarui cookie VervalPD.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Struktur JSON kosong');
      }
      return parsed as Record<string, any>;
    } catch {
      throw new HttpException(
        'Respons VervalPD bukan JSON yang valid (kemungkinan sesi cookie kedaluwarsa). Silakan perbarui cookie VervalPD.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  /**
   * Mengekstrak hanya kolom qc_* yang benar-benar bermasalah (mengabaikan kolom Valid / icon centang hijau).
   */
  extractResiduDetail(row: Record<string, unknown>): Record<string, string> {
    const residuDetail: Record<string, string> = {};
    for (const [qcKey, label] of Object.entries(VERVAL_QC_MAP)) {
      const rawVal = row[qcKey];
      if (!rawVal) continue;

      const rawStr = String(rawVal);
      const rawLower = rawStr.toLowerCase();
      const cleaned = this.cleanCell(rawVal).replace(/%%/g, '%');
      const cleanedLower = cleaned.toLowerCase();

      // Lewati kolom yang secara eksplisit berstatus valid / centang hijau
      const hasDangerMarker =
        rawLower.includes('text-danger') ||
        rawLower.includes('fa-remove') ||
        rawLower.includes('fa-times');
      const isExplicitlyValid =
        !hasDangerMarker &&
        (cleanedLower === 'valid' ||
          cleanedLower === 'ok' ||
          cleanedLower === 'sesuai' ||
          cleanedLower === 'padan' ||
          cleanedLower === 'unik' ||
          cleanedLower === 'nik ditemukan' ||
          cleanedLower === '-' ||
          rawLower.includes('text-success') ||
          rawLower.includes('fa-check'));

      if (isExplicitlyValid) continue;

      residuDetail[label] = cleaned;
    }
    return residuDetail;
  }

  private mapRawRow(r: Record<string, any>, isResidu: boolean): VervalStudentItem {
    let pdId = r.peserta_didik_id || '';
    const idMatch = typeof pdId === 'string' ? pdId.match(/id=([A-Z0-9-]+)/i) : null;
    if (idMatch) pdId = idMatch[1];

    const item: VervalStudentItem = {
      pesertaDidikId: String(pdId || '').trim(),
      nik: this.cleanQuotes(r.nik),
      nisn: this.cleanQuotes(r.nisn),
      nama: String(r.nama || '').trim(),
      tempatLahir: String(r.tempat_lahir || '').trim(),
      tanggalLahir: String(r.tanggal_lahir || '').trim(),
      namaIbuKandung: String(r.nama_ibu_kandung || '').trim(),
      jenisKelamin: String(r.jenis_kelamin || '').trim(),
      tingkatPendidikan: String(r.tingkat_pendidikan || '').trim(),
      isResidu,
    };

    if (isResidu) {
      item.residuDetail = this.extractResiduDetail(r);
    }
    return item;
  }

  private async fetchPaginatedVerval(
    cookie: string,
    endpointPath: string,
    refererPath: string,
    pageLimit: number,
    isResidu: boolean,
  ): Promise<VervalStudentItem[]> {
    if (!cookie || cookie.trim() === '') {
      throw new HttpException('Cookie sesi VervalPD tidak boleh kosong', HttpStatus.BAD_REQUEST);
    }

    const cleanCookie = cookie.trim();
    const collected: VervalStudentItem[] = [];
    let offset = 0;
    const maxPages = 50;

    for (let page = 0; page < maxPages; page++) {
      const url = `https://vervalpd.data.kemendikdasmen.go.id/index.php/Csekolah/${endpointPath}?sekolah_id=&search=&sort=&order=&offset=${offset}&limit=${pageLimit}`;

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Cookie': cleanCookie,
          'Referer': `https://vervalpd.data.kemendikdasmen.go.id/index.php/Csekolah/${refererPath}`,
          'X-Requested-With': 'XMLHttpRequest',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/javascript, */*; q=0.01',
        },
        signal: AbortSignal.timeout(30000),
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new HttpException(
            'Sesi cookie VervalPD telah kedaluwarsa atau tidak valid. Silakan perbarui cookie.',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        throw new HttpException(`HTTP ${response.status} dari VervalPD`, HttpStatus.UNPROCESSABLE_ENTITY);
      }

      const rawText = await response.text();
      const data = this.parseJsonResponseOrThrow(rawText, response.headers.get('content-type'));
      const rawRows: Record<string, any>[] = Array.isArray(data.rows) ? data.rows : [];
      const total = typeof data.total === 'number' ? data.total : Number(data.total || 0);

      for (const r of rawRows) {
        collected.push(this.mapRawRow(r, isResidu));
      }

      if (rawRows.length === 0) {
        break;
      }
      if (total > 0 && collected.length >= total) {
        break;
      }
      if (total <= 0 && rawRows.length < pageLimit) {
        break;
      }
      offset += rawRows.length;
    }

    return collected;
  }

  /**
   * Mengambil data siswa dari VervalPD menggunakan Cookie sesi browser (mendukung pagination otomatis)
   */
  async fetchDaftarSiswa(cookie: string, limit = 8000): Promise<VervalStudentItem[]> {
    try {
      this.logger.log('Mengambil daftar siswa dari API VervalPD Kemendikbud...');
      return await this.fetchPaginatedVerval(cookie, 'json_data_siswa', 'data_siswa', limit, false);
    } catch (err: any) {
      this.logger.error(`Gagal fetch VervalPD: ${err.message}`);
      if (err instanceof HttpException) throw err;
      throw new HttpException(`Gagal menghubungi VervalPD: ${err.message}`, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  /**
   * Mengambil data residu siswa dari VervalPD (mendukung pagination otomatis, 100 baris/halaman sesuai limit server VervalPD)
   */
  async fetchResiduSiswa(cookie: string, limit = 100): Promise<VervalStudentItem[]> {
    try {
      this.logger.log('Mengambil daftar residu siswa dari API VervalPD Kemendikbud...');
      return await this.fetchPaginatedVerval(cookie, 'json_residu', 'data_residu', limit, true);
    } catch (err: any) {
      this.logger.error(`Gagal fetch residu VervalPD: ${err.message}`);
      if (err instanceof HttpException) throw err;
      throw new HttpException(`Gagal menghubungi VervalPD: ${err.message}`, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }
}
