import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Res,
  Req,
  UseGuards,
  Inject,
  UseInterceptors,
  UploadedFile,
  ForbiddenException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { AccessControlGuard } from '../../common/guards/access-control.guard.js';
import { AllowCookieAuth, RequirePermission } from '../../common/decorators/access-control.decorator.js';
import { BankSoalService } from './services/bank-soal.service.js';
import { DocxExportService } from './services/docx-export.service.js';
import { CreateQuestionBankDto } from './dto/create-question-bank.dto.js';
import { UpdateQuestionBankDto } from './dto/update-question-bank.dto.js';
import { CreateQuestionItemDto } from './dto/create-question-item.dto.js';
import { UpdateQuestionItemDto } from './dto/update-question-item.dto.js';
import { ReorderQuestionsDto } from './dto/reorder-questions.dto.js';
import { CreateProjectDto, CreateAssignmentItemDto } from './dto/create-project.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import { UpdateAssignmentDto, ReviewAssignmentDto } from './dto/update-assignment.dto.js';
import { DelegateAssignmentDto } from './dto/delegate-assignment.dto.js';
import { LinkQuestionBankDto } from './dto/link-question-bank.dto.js';
import { BatchCreateQuestionsDto } from './dto/batch-create-questions.dto.js';
import { AssignmentStatus } from '@prisma/client';

@Controller('bank-soal')
@UseGuards(AccessControlGuard)
export class BankSoalController {
  constructor(
    @Inject(BankSoalService) private readonly bankService: BankSoalService,
    @Inject(DocxExportService) private readonly docxService: DocxExportService,
  ) {}

  // ================= METADATA & FILTERS (STATIC ROUTES FIRST) =================

  @Get('metadata/formal')
  async getFormalMetadata() {
    return this.bankService.getFormalMetadata();
  }

  @Get('metadata/hierarchy')
  async getBranchesAndTeachers(
    @Req() req: any,
    @Query('wilayahId') wilayahId?: string,
    @Query('cabangId') cabangId?: string,
  ) {
    return this.bankService.getBranchesAndTeachers(req.user, wilayahId, cabangId);
  }

  @Get('filters')
  async getFilterOptions(@Req() req: any) {
    return this.bankService.getFilterOptions(req.user);
  }

  @Post('upload-image')
  @RequirePermission('BANK_SOAL', 'create')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async uploadQuestionImage(@Req() req: any, @UploadedFile() file: any) {
    return this.bankService.uploadQuestionImage(file, req.user);
  }

  // ================= PROYEK & PENUGASAN (STATIC ROUTES FIRST) =================

  @Get('projects/list')
  async getProjects(@Req() req: any) {
    return this.bankService.getProjects(req.user);
  }

  @Get('projects/:id')
  async getProjectDetail(@Req() req: any, @Param('id') id: string) {
    return this.bankService.getProjectDetail(id, req.user);
  }

  @Post('projects')
  @RequirePermission('BANK_SOAL', 'create')
  async createProject(@Req() req: any, @Body() dto: CreateProjectDto) {
    return this.bankService.createProject(dto, req.user);
  }

  @Put('projects/:id')
  @RequirePermission('BANK_SOAL', 'update')
  async updateProject(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.bankService.updateProject(id, dto, req.user);
  }

  @Post('projects/:id/assignments')
  @RequirePermission('BANK_SOAL', 'create')
  async addAssignmentToProject(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: CreateAssignmentItemDto,
  ) {
    return this.bankService.addAssignmentToProject(id, dto, req.user);
  }

  @Delete('projects/:id')
  @RequirePermission('BANK_SOAL', 'delete')
  async deleteProject(@Req() req: any, @Param('id') id: string) {
    return this.bankService.deleteProject(id, req.user);
  }

  @Get('assignments/list')
  async getAssignments(
    @Req() req: any,
    @Query('projectId') projectId?: string,
    @Query('status') status?: AssignmentStatus,
    @Query('onlyMine') onlyMine?: string,
  ) {
    return this.bankService.getAssignments(req.user, {
      projectId,
      status,
      onlyMine: onlyMine === 'true',
    });
  }

  @Put('assignments/:id/delegate')
  @RequirePermission('BANK_SOAL', 'update')
  async delegateAssignment(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: DelegateAssignmentDto,
  ) {
    return this.bankService.delegateAssignment(id, dto, req.user);
  }

  @Get('assignments/:id/link-candidates')
  async getLinkCandidates(@Req() req: any, @Param('id') id: string) {
    return this.bankService.getLinkCandidates(id, req.user);
  }

  @Post('assignments/:id/link-bank')
  @RequirePermission('BANK_SOAL', 'update')
  async linkQuestionBank(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: LinkQuestionBankDto,
  ) {
    return this.bankService.linkQuestionBank(id, dto.questionBankId, req.user);
  }

  @Put('assignments/:id')
  @RequirePermission('BANK_SOAL', 'update')
  async updateAssignment(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateAssignmentDto,
  ) {
    return this.bankService.updateAssignment(id, dto, req.user);
  }

  @Delete('assignments/:id')
  @RequirePermission('BANK_SOAL', 'delete')
  async deleteAssignment(@Req() req: any, @Param('id') id: string) {
    return this.bankService.deleteAssignment(id, req.user);
  }

  @Post('assignments/:id/review')
  @RequirePermission('BANK_SOAL', 'update')
  async reviewAssignment(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: ReviewAssignmentDto,
  ) {
    return this.bankService.reviewAssignment(id, dto.action, dto.notes, req.user);
  }

  // ================= BANK SOAL (ROOT ROUTES) =================

  @Get()
  async getQuestionBanks(
    @Req() req: any,
    @Query('search') search?: string,
    @Query('subject') subject?: string,
    @Query('gradeLevel') gradeLevel?: string,
    @Query('cabangId') cabangId?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('onlyMine') onlyMine?: string,
    @Query('isOfficial') isOfficial?: string,
    @Query('hasRandomizedPackages') hasRandomizedPackages?: string,
    @Query('packageType') packageType?: 'ALL' | 'TRYOUT' | 'EXAM',
  ) {
    const user = req.user;
    return this.bankService.getQuestionBanks(user, {
      search,
      subject,
      gradeLevel,
      cabangId,
      page,
      limit,
      onlyMine: onlyMine === 'true',
      isOfficial: isOfficial !== undefined ? isOfficial === 'true' : undefined,
      hasRandomizedPackages: hasRandomizedPackages === 'true',
      packageType,
    });
  }

  @Post()
  @RequirePermission('BANK_SOAL', 'create')
  async createQuestionBank(
    @Req() req: any,
    @Body() dto: CreateQuestionBankDto & { assignmentId?: string },
  ) {
    return this.bankService.createQuestionBank(dto, req.user);
  }

  @Post('bulk-randomize')
  @RequirePermission('BANK_SOAL', 'update')
  async bulkRandomizeQuestions(
    @Req() req: any,
    @Body()
    body?: {
      mode?: 'TRYOUT' | 'EXAM' | 'RESET' | 'RESET_TRYOUT' | 'RESET_EXAM';
      count?: number;
    },
  ) {
    const mode = body?.mode || 'TRYOUT';
    const count = body?.count ?? 25;
    return this.bankService.bulkRandomizeQuestions(mode, count, req.user);
  }

  @Post('bulk-release')
  @RequirePermission('BANK_SOAL', 'update')
  async bulkReleaseToCabang(
    @Req() req: any,
    @Body() body?: { packageType?: 'TRYOUT' | 'EXAM' },
  ) {
    const packageType = body?.packageType === 'TRYOUT' ? 'TRYOUT' : 'EXAM';
    return this.bankService.bulkReleaseToCabang(packageType, req.user);
  }

  // ================= DYNAMIC PARAMETER ROUTES (:id) =================

  @Get(':id/export-docx')
  @AllowCookieAuth()
  @RequirePermission('BANK_SOAL', 'export')
  async exportDocx(
    @Req() req: any,
    @Param('id') id: string,
    @Query('includeKey') includeKey: string,
    @Query('packageType') packageType: 'ALL' | 'EXAM' | 'TRYOUT',
    @Query('onlyExam') onlyExam: string,
    @Res() res: Response,
  ) {
    const bank = await this.bankService.getQuestionBankDetail(id, req.user);
    const resolvedPackage = packageType || (onlyExam === 'true' ? 'EXAM' : 'ALL');

    const isGlobalAdmin = req.user.scope === 'GLOBAL' || req.user.activeRole?.code === 'SUPERADMIN';
    if (resolvedPackage === 'EXAM' && !bank.isReleasedToCabang && !isGlobalAdmin) {
      throw new ForbiddenException('Naskah Ujian Asli belum dirilis oleh Administrator Pusat ke cabang.');
    }
    if (resolvedPackage === 'TRYOUT' && !bank.isTryoutReleasedToCabang && !isGlobalAdmin) {
      throw new ForbiddenException('Naskah Simulasi Try Out belum dirilis oleh Administrator Pusat ke cabang.');
    }
    if (resolvedPackage === 'ALL' && !bank.isReleasedToCabang && !bank.isTryoutReleasedToCabang && !isGlobalAdmin) {
      throw new ForbiddenException('Naskah belum dirilis oleh Administrator Pusat ke cabang.');
    }

    const buffer = await this.docxService.generateDocxBuffer(bank, includeKey === 'true', resolvedPackage);

    let prefix = '';
    if (resolvedPackage === 'EXAM') prefix = 'Ujian_Asli_';
    else if (resolvedPackage === 'TRYOUT') prefix = 'Tryout_';

    const cleanTitle = (bank.title || 'Soal_Ujian').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${prefix}${cleanTitle}_${bank.gradeLevel || 'Kelas'}.docx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.end(buffer);
  }

  @Post(':id/randomize-questions')
  @RequirePermission('BANK_SOAL', 'update')
  async randomizeQuestions(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body?: { mode?: 'EXAM' | 'TRYOUT' | 'BOTH' | 'RESET' | 'RESET_TRYOUT' | 'RESET_EXAM'; count?: number },
  ) {
    const mode = body?.mode || 'BOTH';
    const count = body?.count || 25;
    return this.bankService.randomizeQuestions(id, mode, count, req.user);
  }

  @Post(':id/release-to-cabang')
  @RequirePermission('BANK_SOAL', 'update')
  async releaseToCabang(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body?: { packageType?: 'EXAM' | 'TRYOUT' },
  ) {
    return this.bankService.releaseToCabang(id, req.user, body?.packageType || 'EXAM');
  }

  @Post(':id/duplicate')
  @RequirePermission('BANK_SOAL', 'create')
  async duplicateQuestionBank(@Req() req: any, @Param('id') id: string) {
    return this.bankService.duplicateQuestionBank(id, req.user);
  }

  @Post(':id/reorder')
  @RequirePermission('BANK_SOAL', 'update')
  async reorderQuestions(
    @Req() req: any,
    @Param('id') bankId: string,
    @Body() dto: ReorderQuestionsDto,
  ) {
    return this.bankService.reorderQuestions(bankId, dto, req.user);
  }

  @Post(':id/questions')
  @RequirePermission('BANK_SOAL', 'create')
  async createQuestionItem(
    @Req() req: any,
    @Param('id') bankId: string,
    @Body() dto: CreateQuestionItemDto,
  ) {
    return this.bankService.createQuestionItem(bankId, dto, req.user);
  }

  @Post(':id/questions/batch')
  @RequirePermission('BANK_SOAL', 'create')
  async createBatchQuestions(
    @Req() req: any,
    @Param('id') bankId: string,
    @Body() dto: BatchCreateQuestionsDto,
  ) {
    return this.bankService.createBatchQuestions(bankId, dto, req.user);
  }

  @Put(':id/questions/:qId')
  @RequirePermission('BANK_SOAL', 'update')
  async updateQuestionItem(
    @Req() req: any,
    @Param('id') bankId: string,
    @Param('qId') qId: string,
    @Body() dto: UpdateQuestionItemDto,
  ) {
    return this.bankService.updateQuestionItem(bankId, qId, dto, req.user);
  }

  @Delete(':id/questions/:qId')
  @RequirePermission('BANK_SOAL', 'delete')
  async deleteQuestionItem(
    @Req() req: any,
    @Param('id') bankId: string,
    @Param('qId') qId: string,
  ) {
    return this.bankService.deleteQuestionItem(bankId, qId, req.user);
  }

  @Post(':id/set-official')
  @RequirePermission('BANK_SOAL', 'update')
  async setOfficialQuestionBank(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body?: { isOfficial?: boolean },
  ) {
    const isOfficial = body?.isOfficial !== undefined ? body.isOfficial : true;
    return this.bankService.setOfficialQuestionBank(id, req.user, isOfficial);
  }

  @Post(':id/transfer-project')
  @RequirePermission('BANK_SOAL', 'update')
  async transferBankSoalToProject(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: { targetProjectId: string; targetAssignmentId?: string },
  ) {
    return this.bankService.transferBankSoalToProject(id, dto, req.user);
  }

  @Get(':id')
  async getQuestionBankDetail(@Req() req: any, @Param('id') id: string) {
    return this.bankService.getQuestionBankDetail(id, req.user);
  }

  @Put(':id')
  @RequirePermission('BANK_SOAL', 'update')
  async updateQuestionBank(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateQuestionBankDto,
  ) {
    return this.bankService.updateQuestionBank(id, dto, req.user);
  }

  @Delete(':id')
  @RequirePermission('BANK_SOAL', 'delete')
  async deleteQuestionBank(@Req() req: any, @Param('id') id: string) {
    return this.bankService.deleteQuestionBank(id, req.user);
  }
}
