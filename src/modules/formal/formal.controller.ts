import { Controller, Get, Post, Put, Patch, Delete, Body, Param, Query, UseGuards, Request, Inject, UseInterceptors, UploadedFile, Res, BadRequestException } from '@nestjs/common';
import { FormalService } from './formal.service.js';
import {
  ProsesKenaikanBulkDto,
  ProsesKenaikanKelasMassalDto,
} from './dto/kenaikan-kelas.dto.js';
import { MinioService } from '../../common/minio/minio.service.js';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import * as path from 'path';
import * as fs from 'fs';
import { RequireDivisi, RequireScope, AllowCookieAuth, RequirePermission } from '../../common/decorators/access-control.decorator.js';

@Controller('formal')
@RequireDivisi('FORMAL')
export class FormalController {
  constructor(
    @Inject(FormalService) private readonly formalService: FormalService,
    @Inject(MinioService) private readonly minioService: MinioService
  ) {}

  @Get('kelas')
  @UseGuards(AccessControlGuard)
  getKelas(@Request() req: any) {
    return this.formalService.getKelas(req.user);
  }

  @Post('kelas/import')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'create')
  importKelas(@Request() req: any, @Body() data: any[]) {
    return this.formalService.importKelas(req.user, data);
  }

  @Get('kelas/permohonan')
  @UseGuards(AccessControlGuard)
  getPermohonanKelas(@Request() req: any) {
    return this.formalService.getPermohonanKelas(req.user);
  }

  @Post('kelas/permohonan')
  @UseGuards(AccessControlGuard)
  @RequireScope('WILAYAH')
  @RequirePermission('ROMBEL_KELAS', 'create')
  ajukanKelas(@Request() req: any, @Body() data: any) {
    return this.formalService.ajukanKelas(data, req.user);
  }

  @Post('kelas/permohonan/:id/approve')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('ROMBEL_KELAS', 'update')
  approveKelas(@Request() req: any, @Param('id') id: string, @Body() body: { kodeKelasResmi: string; catatanAdmin?: string }) {
    return this.formalService.approveKelasWithKode(id, body.kodeKelasResmi, body.catatanAdmin, req.user);
  }

  @Post('kelas/permohonan/:id/reject')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('ROMBEL_KELAS', 'update')
  rejectKelas(@Request() req: any, @Param('id') id: string, @Body() body: { catatanAdmin?: string }) {
    return this.formalService.rejectKelas(id, body.catatanAdmin, req.user);
  }

  @Post('kelas')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('ROMBEL_KELAS', 'create')
  createKelas(@Request() req: any, @Body() data: { 
    name: string, 
    tingkat?: string, 
    isActive?: boolean, 
    cabangId?: string,
    tahunAjaran?: string,
    waliKelasId?: string,
    ruangId?: string,
    kurikulum?: string,
    jurusan?: string,
    jenisRombel?: string,
    kapasitas?: number
  }) {
    if (req.user.scope === 'CABANG') {
      data.cabangId = req.user.cabangId;
    }
    return this.formalService.createKelas(data, req.user);
  }

  @Put('kelas/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'update')
  updateKelas(@Request() req: any, @Param('id') id: string, @Body() data: { 
    name: string, 
    tingkat?: string, 
    cabangId?: string,
    tahunAjaran?: string,
    waliKelasId?: string,
    ruangId?: string,
    kurikulum?: string,
    jurusan?: string,
    jenisRombel?: string,
    kapasitas?: number
  }) {
    if (req.user.scope === 'CABANG') {
      data.cabangId = req.user.cabangId;
    }
    return this.formalService.updateKelas(id, data, req.user);
  }

  @Patch('kelas/:id/status')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'update')
  toggleKelasStatus(@Request() req: any, @Param('id') id: string, @Body() data: { isActive: boolean }) {
    return this.formalService.toggleKelasStatus(id, data.isActive, req.user);
  }

  @Delete('kelas/all')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'delete')
  deleteAllKelas(@Request() req: any) {
    return this.formalService.deleteAllKelas(req.user);
  }

  @Get('kelas/:id')
  @UseGuards(AccessControlGuard)
  getKelasById(@Request() req: any, @Param('id') id: string) {
    return this.formalService.getKelasById(id, req.user);
  }

  @Post('kelas/:id/students')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'update')
  addStudentToKelas(@Request() req: any, @Param('id') id: string, @Body() body: { studentId?: string; studentIds?: string[] }) {
    const studentIds = body.studentIds ?? (body.studentId ? [body.studentId] : []);
    return this.formalService.addStudentsToKelas(id, studentIds, req.user);
  }

  @Delete('kelas/:id/students/:studentId')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'update')
  removeStudentFromKelas(@Request() req: any, @Param('id') id: string, @Param('studentId') studentId: string) {
    return this.formalService.removeStudentFromKelas(id, studentId, req.user);
  }

  @Delete('kelas/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'delete')
  deleteKelas(@Request() req: any, @Param('id') id: string) {
    return this.formalService.deleteKelas(id, req.user);
  }

  @Get('siswa')
  @UseGuards(AccessControlGuard)
  getSiswaFormal(@Request() req: any) {
    return this.formalService.getSiswaFormal(req.user);
  }

  @Put('siswa/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('SANTRI_MUADALAH', 'update')
  updateSiswaFormal(@Request() req: any, @Param('id') id: string, @Body() data: { nis?: string, nisn?: string, kelasId?: string, isVerval?: boolean }) {
    return this.formalService.updateSiswaFormal(id, data, req.user);
  }

  // --- MATA PELAJARAN ---

  @Get('mapel')
  @UseGuards(AccessControlGuard)
  getMapel() {
    return this.formalService.getMapel();
  }

  @Post('mapel')
  @UseGuards(AccessControlGuard)
  @RequirePermission('MATA_PELAJARAN', 'create')
  createMapel(@Request() req: any, @Body() data: { kodeMapel: string, name: string, grupMapel: string, isActive?: boolean }) {
    return this.formalService.createMapel(data, req.user);
  }

  @Put('mapel/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('MATA_PELAJARAN', 'update')
  updateMapel(@Request() req: any, @Param('id') id: string, @Body() data: { kodeMapel?: string, name?: string, grupMapel?: string, isActive?: boolean, aktifPembelajaran?: boolean }) {
    return this.formalService.updateMapel(id, data, req.user);
  }

  @Delete('mapel/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('MATA_PELAJARAN', 'delete')
  deleteMapel(@Request() req: any, @Param('id') id: string) {
    return this.formalService.deleteMapel(id, req.user);
  }

  // --- KEAKTIFAN MAPEL GRUP ---
  
  @Get('mapel-grup')
  @UseGuards(AccessControlGuard)
  getKeaktifanMapelGrup() {
    return this.formalService.getKeaktifanMapelGrup();
  }

  @Post('mapel-grup/toggle')
  @UseGuards(AccessControlGuard)
  @RequirePermission('PENGATURAN_KEAKTIFAN_MAPEL', 'update')
  toggleKeaktifanMapelGrup(@Request() req: any, @Body() data: { mataPelajaranId: string, grupDaimiId?: string, jenisGrupName?: string, isActive: boolean }) {
    return this.formalService.toggleKeaktifanMapelGrup(data, req.user);
  }

  // --- RIWAYAT KELAS FORMAL ---
  
  @Get('riwayat-kelas/student/:studentId')
  @UseGuards(AccessControlGuard)
  getRiwayatKelasByStudent(@Request() req: any, @Param('studentId') studentId: string) {
    return this.formalService.getRiwayatKelasByStudent(studentId, req.user);
  }

  @Post('riwayat-kelas')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'create')
  createRiwayatKelas(@Request() req: any, @Body() data: { studentId: string, kelasId: string, tahunAjaran: string, semester: string, statusAkhir?: string, waliKelasId?: string, catatan?: string }) {
    return this.formalService.createRiwayatKelas(data, req.user);
  }

  @Put('riwayat-kelas/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'update')
  updateRiwayatKelas(@Request() req: any, @Param('id') id: string, @Body() data: { kelasId?: string, tahunAjaran?: string, semester?: string, statusAkhir?: string, waliKelasId?: string, catatan?: string }) {
    return this.formalService.updateRiwayatKelas(id, data, req.user);
  }

  @Delete('riwayat-kelas/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'delete')
  deleteRiwayatKelas(@Request() req: any, @Param('id') id: string) {
    return this.formalService.deleteRiwayatKelas(id, req.user);
  }

  // --- RIWAYAT NILAI FORMAL (RAPOR) ---

  @Get('nilai/student/:studentId')
  @UseGuards(AccessControlGuard)
  getNilaiHistoryByStudent(@Request() req: any, @Param('studentId') studentId: string) {
    return this.formalService.getNilaiHistoryByStudent(studentId, req.user);
  }

  @Post('kelas/naik-kelas-massal')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'update')
  prosesKenaikanKelasMassal(@Request() req: any, @Body() data: ProsesKenaikanKelasMassalDto) {
    return this.formalService.prosesKenaikanKelasMassal(data, req.user);
  }

  @Post('kelas/naik-kelas-bulk')
  @UseGuards(AccessControlGuard)
  @RequirePermission('ROMBEL_KELAS', 'update')
  prosesKenaikanBulk(@Request() req: any, @Body() data: ProsesKenaikanBulkDto) {
    return this.formalService.prosesKenaikanBulk(data, req.user);
  }

  @Get('kelas/:id/students')
  @UseGuards(AccessControlGuard)
  getStudentsByKelas(@Param('id') id: string, @Request() req?: any) {
    return this.formalService.getStudentsByKelas(id, req?.user);
  }

  @Get('guru-mapel-kelas')
  @UseGuards(AccessControlGuard)
  getGuruMapelKelas(@Request() req: any) {
    return this.formalService.getGuruMapelKelas(req.user);
  }

  // Bundles assignments + guru + wilayah + cabang + kelas + mapel in one
  // response for the Penugasan Guru page, which previously fired all 6 as
  // separate requests.
  @Get('guru-mapel-kelas/bundle')
  @UseGuards(AccessControlGuard)
  getGuruMapelKelasBundle(@Request() req: any) {
    return this.formalService.getGuruMapelKelasBundle(req.user);
  }

  @Post('guru-mapel-kelas')
  @UseGuards(AccessControlGuard)
  @RequirePermission('PENUGASAN_GURU', 'create')
  createGuruMapelKelas(@Request() req: any, @Body() data: { staffId: string, mataPelajaranId: string, kelasId: string }) {
    return this.formalService.createGuruMapelKelas(req.user, data);
  }

  @Delete('guru-mapel-kelas/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('PENUGASAN_GURU', 'delete')
  deleteGuruMapelKelas(@Request() req: any, @Param('id') id: string) {
    return this.formalService.deleteGuruMapelKelas(req.user, id);
  }

  @Get('muadalah')
  @UseGuards(AccessControlGuard)
  getLembagaMuadalah(@Request() req: any) {
    return this.formalService.getLembagaMuadalah(req.user, req.query.wilayahId);
  }

  @Get('muadalah/rekap-cabang')
  @UseGuards(AccessControlGuard)
  getRekapSantriMuadalahPerCabang(@Request() req: any) {
    return this.formalService.getRekapSantriMuadalahPerCabang(req.user, req.query.wilayahId);
  }

  @Post('muadalah/upload')
  @UseGuards(AccessControlGuard)
  @RequirePermission('LEMBAGA_MUADALAH', 'manageFiles')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadFile(@UploadedFile() file: any) {
    if (!file) throw new BadRequestException('File is required');
    
    // Size check: Max 5MB
    const MAX_SIZE = 5 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      throw new BadRequestException('File size exceeds the 5MB limit');
    }

    // Extension check
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.pdf'];
    if (!allowedExtensions.includes(ext)) {
      throw new BadRequestException('Only .jpg, .jpeg, .png, and .pdf files are allowed');
    }

    // MIME type check
    const allowedMimeTypes = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!allowedMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException('Invalid file type');
    }

    // Generate a simple unique filename
    const filename = `muadalah_${Date.now()}_${Math.round(Math.random() * 1e9)}${ext}`;
    const objectKey = `muadalah/${filename}`;

    await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);

    return {
      url: `/formal/muadalah/uploads/${filename}`,
      filename: filename
    };
  }

  @Get('muadalah/uploads/:filename')
  @UseGuards(AccessControlGuard)
  @AllowCookieAuth()
  async serveFile(@Param('filename') filename: string, @Res() res: Response) {
    const safeFilename = path.basename(filename);

    // Cek MinIO (muadalah/${safeFilename} atau ${safeFilename})
    const keysToCheck = [`muadalah/${safeFilename}`, safeFilename];
    for (const key of keysToCheck) {
      const stat = await this.minioService.statObject(key);
      if (stat) {
        const stream = await this.minioService.getObjectStream(key);
        const mimeType = this.minioService.getMimeType(safeFilename);
        res.removeHeader('X-Frame-Options');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
        return stream.pipe(res);
      }
    }

    const uploadDir = path.join(process.cwd(), 'uploads');
    const localPathsToCheck = [
      path.join(uploadDir, 'muadalah', safeFilename),
      path.join(uploadDir, safeFilename),
    ];

    for (const localPath of localPathsToCheck) {
      if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
        res.removeHeader('X-Frame-Options');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        return res.sendFile(localPath);
      }
    }

    return res.status(404).send('File not found');
  }

  @Post('muadalah')
  @UseGuards(AccessControlGuard)
  @RequirePermission('LEMBAGA_MUADALAH', 'create')
  createLembagaMuadalah(@Request() req: any, @Body() data: any) {
    return this.formalService.createLembagaMuadalah(data, req.user);
  }

  @Put('muadalah/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('LEMBAGA_MUADALAH', 'update')
  updateLembagaMuadalah(@Request() req: any, @Param('id') id: string, @Body() data: any) {
    return this.formalService.updateLembagaMuadalah(id, data, req.user);
  }

  @Patch('muadalah/:id/status')
  @UseGuards(AccessControlGuard)
  @RequirePermission('LEMBAGA_MUADALAH', 'update')
  toggleLembagaMuadalahStatus(@Request() req: any, @Param('id') id: string, @Body() data: { isActive: boolean }) {
    return this.formalService.toggleLembagaMuadalahStatus(id, data.isActive, req.user);
  }

  @Delete('muadalah/:id')
  @UseGuards(AccessControlGuard)
  @RequirePermission('LEMBAGA_MUADALAH', 'delete')
  deleteLembagaMuadalah(@Request() req: any, @Param('id') id: string) {
    return this.formalService.deleteLembagaMuadalah(id, req.user);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ENDPOINTS e-RAPOR MADRASAH INDONESIA
  // ═══════════════════════════════════════════════════════════════════════════

  @Get('erapor/dashboard-summary')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'read')
  getERaporDashboardSummary(
    @Request() req: any,
    @Query('tahunAjaran') tahunAjaran: string,
    @Query('semester') semester: string,
    @Query('wilayahId') wilayahId?: string,
    @Query('cabangId') cabangId?: string,
    @Query('tingkat') tingkat?: string,
  ) {
    if (!tahunAjaran?.trim() || !semester?.trim()) {
      throw new BadRequestException('Parameter tahunAjaran dan semester wajib diisi');
    }
    return this.formalService.getERaporDashboardSummary(
      {
        tahunAjaran: tahunAjaran.trim(),
        semester: semester.trim(),
        wilayahId: wilayahId?.trim() || undefined,
        cabangId: cabangId?.trim() || undefined,
        tingkat: tingkat?.trim() || undefined,
      },
      req.user,
    );
  }

  @Get('erapor/nilai')
  @UseGuards(AccessControlGuard)
  getERaporNilai(
    @Query('kelasId') kelasId: string,
    @Query('mataPelajaranId') mataPelajaranId: string,
    @Query('tahunAjaran') tahunAjaran: string,
    @Query('semester') semester: string
  ) {
    if (!kelasId || !mataPelajaranId || !tahunAjaran || !semester) {
      throw new BadRequestException('Parameter kelasId, mataPelajaranId, tahunAjaran, dan semester wajib diisi');
    }
    return this.formalService.getERaporNilai(kelasId, mataPelajaranId, tahunAjaran, semester);
  }

  @Post('erapor/nilai/batch')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'update')
  saveERaporNilaiBatch(@Request() req: any, @Body() data: any) {
    return this.formalService.saveERaporNilaiBatch(data, req.user);
  }

  // Input/edit nilai lintas mapel untuk SATU siswa pada satu periode (dipakai untuk
  // backfill nilai riwayat/semester lampau dari tab Riwayat Nilai di profil siswa)
  @Post('erapor/nilai/student-period')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'update')
  saveNilaiForStudentPeriod(@Request() req: any, @Body() data: any) {
    return this.formalService.saveNilaiForStudentPeriod(data, req.user);
  }

  @Post('erapor/nilai/remedial')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'update')
  saveERaporRemedial(@Request() req: any, @Body() data: any) {
    return this.formalService.saveERaporRemedial(data, req.user);
  }

  // Import massal nilai riwayat (backfill lintas banyak siswa sekaligus) dari file Excel
  @Post('erapor/nilai/riwayat-import')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'create')
  importRiwayatNilai(@Request() req: any, @Body() data: any[]) {
    return this.formalService.importRiwayatNilai(data, req.user);
  }

  // Template custom untuk import riwayat nilai (opsional) - admin bisa upload file .xlsx
  // sendiri (sudah diatur dropdown/format kolomnya) untuk menggantikan template otomatis.
  // Disimpan dengan nama file tetap (selalu menimpa versi sebelumnya), tidak perlu tabel DB.
  @Post('erapor/nilai/riwayat-import/template')
  @UseGuards(AccessControlGuard)
  @RequireScope('GLOBAL')
  @RequirePermission('RAPOR_MUADALAH', 'manageFiles')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadRiwayatNilaiTemplate(@UploadedFile() file: any) {
    if (!file) throw new BadRequestException('File is required');

    const MAX_SIZE = 5 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      throw new BadRequestException('File size exceeds the 5MB limit');
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.xlsx' && ext !== '.xls') {
      throw new BadRequestException('Only .xlsx and .xls files are allowed');
    }

    const allowedExcelMimes = new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/octet-stream',
    ]);
    if (!allowedExcelMimes.has((file.mimetype || '').toLowerCase())) {
      throw new BadRequestException('Invalid Excel file type');
    }

    const objectKey = `templates/riwayat_nilai_custom_template${ext}`;
    try {
      await this.minioService.uploadBuffer(objectKey, file.buffer, file.mimetype);
    } catch (err) {
      console.warn('MinIO upload warning (riwayat-import template), falling back to local uploads:', err);
      const uploadDir = path.join(process.cwd(), 'uploads');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      const filePath = path.join(uploadDir, `riwayat_nilai_custom_template${ext}`);
      fs.writeFileSync(filePath, file.buffer);
    }

    return { success: true };
  }

  @Get('erapor/nilai/riwayat-import/template')
  @UseGuards(AccessControlGuard)
  async getRiwayatNilaiTemplate(@Res() res: Response) {
    for (const ext of ['.xlsx', '.xls']) {
      const objectKey = `templates/riwayat_nilai_custom_template${ext}`;
      const stat = await this.minioService.statObject(objectKey);
      if (stat) {
        const stream = await this.minioService.getObjectStream(objectKey);
        const mimeType = this.minioService.getMimeType(objectKey);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Content-Disposition', `attachment; filename="Template_Import_Riwayat_Nilai${ext}"`);
        return stream.pipe(res);
      }
    }

    const uploadDir = path.join(process.cwd(), 'uploads');
    for (const ext of ['.xlsx', '.xls']) {
      const filePath = path.join(uploadDir, `riwayat_nilai_custom_template${ext}`);
      if (fs.existsSync(filePath)) {
        return res.download(filePath, `Template_Import_Riwayat_Nilai${ext}`);
      }
    }
    return res.status(404).send('Template belum diupload');
  }

  @Get('erapor/presensi-catatan')
  @UseGuards(AccessControlGuard)
  getERaporPresensiCatatan(
    @Query('kelasId') kelasId: string,
    @Query('tahunAjaran') tahunAjaran: string,
    @Query('semester') semester: string
  ) {
    if (!kelasId || !tahunAjaran || !semester) {
      throw new BadRequestException('Parameter kelasId, tahunAjaran, dan semester wajib diisi');
    }
    return this.formalService.getERaporPresensiCatatan(kelasId, tahunAjaran, semester);
  }

  @Post('erapor/presensi-catatan/batch')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'update')
  saveERaporPresensiCatatanBatch(@Request() req: any, @Body() data: any) {
    return this.formalService.saveERaporPresensiCatatanBatch(data, req.user);
  }

  @Get('erapor/leger')
  @UseGuards(AccessControlGuard)
  getERaporLeger(
    @Query('kelasId') kelasId: string,
    @Query('tahunAjaran') tahunAjaran: string,
    @Query('semester') semester: string
  ) {
    if (!kelasId || !tahunAjaran || !semester) {
      throw new BadRequestException('Parameter kelasId, tahunAjaran, dan semester wajib diisi');
    }
    return this.formalService.getERaporLeger(kelasId, tahunAjaran, semester);
  }

  @Get('erapor/hafalan/:studentId')
  @UseGuards(AccessControlGuard)
  getHafalanByStudent(
    @Param('studentId') studentId: string,
    @Query('tahunAjaran') tahunAjaran: string,
    @Query('semester') semester: string
  ) {
    if (!tahunAjaran || !semester) {
      throw new BadRequestException('Parameter tahunAjaran dan semester wajib diisi');
    }
    return this.formalService.getHafalanByStudent(studentId, tahunAjaran, semester);
  }

  @Post('erapor/hafalan')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'update')
  saveHafalan(@Request() req: any, @Body() data: any) {
    return this.formalService.saveHafalan(data, req.user);
  }

  @Get('erapor/cetak-list')
  @UseGuards(AccessControlGuard)
  getERaporCetakList(
    @Request() req: any,
    @Query('kelasId') kelasId: string,
    @Query('tahunAjaran') tahunAjaran: string,
    @Query('semester') semester: string,
    @Query('search') search: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string
  ) {
    if (!tahunAjaran || !semester) {
      throw new BadRequestException('Parameter tahunAjaran dan semester wajib diisi');
    }
    return this.formalService.getERaporCetakList({
      kelasId: kelasId || undefined,
      tahunAjaran,
      semester,
      search: search || undefined,
      page: page ? parseInt(page, 10) : 1,
      pageSize: pageSize ? parseInt(pageSize, 10) : 20
    }, req.user);
  }

  @Post('erapor/tandai-cetak')
  @UseGuards(AccessControlGuard)
  @RequirePermission('RAPOR_MUADALAH', 'update')
  toggleSudahCetak(@Request() req: any, @Body() data: any) {
    return this.formalService.toggleSudahCetak(data, req.user);
  }

  // Laporan kelengkapan riwayat belajar & nilai per siswa (deteksi gap lintas semester)
  @Get('erapor/riwayat-continuity')
  @UseGuards(AccessControlGuard)
  getRiwayatContinuity(
    @Request() req: any,
    @Query('kelasId') kelasId: string,
    @Query('search') search: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string
  ) {
    return this.formalService.getRiwayatContinuity({
      kelasId: kelasId || undefined,
      search: search || undefined,
      page: page ? parseInt(page, 10) : 1,
      pageSize: pageSize ? parseInt(pageSize, 10) : 20
    }, req.user);
  }

  @Get('erapor/cetak/:studentId')
  @UseGuards(AccessControlGuard)
  getERaporCetak(
    @Param('studentId') studentId: string,
    @Query('tahunAjaran') tahunAjaran: string,
    @Query('semester') semester: string
  ) {
    if (!tahunAjaran || !semester) {
      throw new BadRequestException('Parameter tahunAjaran dan semester wajib diisi');
    }
    return this.formalService.getERaporCetak(studentId, tahunAjaran, semester);
  }
}

