import { Injectable, Optional, Inject, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { MinioService } from '../../../common/minio/minio.service.js';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  Table,
  TableRow,
  TableCell,
  TableLayoutType,
  WidthType,
  BorderStyle,
  AlignmentType,
  VerticalAlign,
  HeadingLevel,
  SectionType,
  Math as DocxMath,
  MathRun,
  MathFraction,
  MathRadical,
  MathSuperScript,
  MathSubScript,
} from 'docx';

@Injectable()
export class DocxExportService {
  private readonly logger = new Logger(DocxExportService.name);

  constructor(
    @Optional() @Inject(MinioService) private readonly minioService?: MinioService,
  ) {}

  /**
   * Mengambil gambar dan mengubahnya menjadi format PNG teroptimasi & berskala proporsional
   */
  private async loadImageBuffer(
    src: string,
    isOption = false,
  ): Promise<{ buffer: Buffer; width: number; height: number } | null> {
    try {
      if (!src) return null;
      let rawBuf: Buffer | null = null;

      if (src.startsWith('data:image/')) {
        const base64Data = src.split(',')[1];
        if (base64Data) {
          rawBuf = Buffer.from(base64Data, 'base64');
        }
      } else if (src.startsWith('http://') || src.startsWith('https://')) {
        try {
          const u = new URL(src);
          const pathname = u.pathname;
          // Cek filesystem lokal terlebih dahulu
          const localPath = path.resolve(
            process.cwd(),
            pathname.startsWith('/') ? pathname.slice(1) : pathname,
          );
          if (fs.existsSync(localPath)) {
            rawBuf = fs.readFileSync(localPath);
          } else if (this.minioService) {
            rawBuf = await this.minioService.getObjectBuffer(pathname);
          }

          if (!rawBuf) {
            const res = await fetch(src);
            if (res.ok) {
              const ab = await res.arrayBuffer();
              rawBuf = Buffer.from(ab);
            }
          }
        } catch (fetchErr: any) {
          this.logger.warn(`Gagal fetch gambar remote: ${src} (${fetchErr?.message})`);
        }
      } else {
        // Path lokal atau key MinIO (e.g. /uploads/bank-soal/...)
        const cleanPath = src.startsWith('/') ? src.slice(1) : src;
        const localPath = path.resolve(process.cwd(), cleanPath);
        if (fs.existsSync(localPath)) {
          rawBuf = fs.readFileSync(localPath);
        } else if (this.minioService) {
          rawBuf = await this.minioService.getObjectBuffer(cleanPath);
        }
      }

      if (!rawBuf) return null;

      // Konversi buffer gambar ke format PNG dengan sharp untuk kompatibilitas penuh Microsoft Word
      const img = sharp(rawBuf);
      const meta = await img.metadata();
      const pngBuf = await img.png().toBuffer();

      let width = meta.width || 200;
      let height = meta.height || 150;
      const maxWidth = isOption ? 140 : 220;
      const maxHeight = 220;

      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      if (height > maxHeight) {
        width = Math.round((width * maxHeight) / height);
        height = maxHeight;
      }

      return {
        buffer: pngBuf,
        width,
        height,
      };
    } catch (err: any) {
      this.logger.warn(`Gagal memuat gambar '${src}': ${err?.message}`);
      return null;
    }
  }

  /**
   * Mengurai formula LaTeX matematika menjadi elemen OMML docx (DocxMath)
   */
  private parseLatexToMathElements(
    input: string,
  ): (MathFraction | MathRadical | MathSuperScript | MathSubScript | MathRun)[] {
    let str = input.trim();
    // Hilangkan pembatas formula jika ada
    str = str
      .replace(/^\\\[|\\\]$/g, '')
      .replace(/^\\\(|\\\)$/g, '')
      .replace(/^\$\$|\$\$$/g, '')
      .replace(/^\$|\$$/g, '')
      .trim();

    // Kamus penggantian simbol-simbol matematika umum ke Unicode / simbol standar
    const symbolMap: [RegExp, string][] = [
      [/\\times/g, '×'],
      [/\\div/g, '÷'],
      [/\\pm/g, '±'],
      [/\\mp/g, '∓'],
      [/\\(?:neq|ne)/g, '≠'],
      [/\\(?:leq|le)/g, '≤'],
      [/\\(?:geq|ge)/g, '≥'],
      [/\\approx/g, '≈'],
      [/\\equiv/g, '≡'],
      [/\\cdot/g, '·'],
      [/\\circ|\^\{\\circ\}/g, '°'],
      [/\\infty/g, '∞'],
      [/\\(?:rightarrow|to)/g, '→'],
      [/\\leftarrow/g, '←'],
      [/\\leftrightarrow/g, '↔'],
      [/\\Rightarrow/g, '⇒'],
      [/\\Leftarrow/g, '⇐'],
      [/\\Leftrightarrow/g, '⇔'],
      [/\\pi/g, 'π'],
      [/\\alpha/g, 'α'],
      [/\\beta/g, 'β'],
      [/\\gamma/g, 'γ'],
      [/\\theta/g, 'θ'],
      [/\\lambda/g, 'λ'],
      [/\\mu/g, 'μ'],
      [/\\sigma/g, 'σ'],
      [/\\Delta/g, 'Δ'],
      [/\\Omega/g, 'Ω'],
      [/\\sum/g, '∑'],
      [/\\int/g, '∫'],
      [/\\partial/g, '∂'],
      [/\\in/g, '∈'],
      [/\\notin/g, '∉'],
      [/\\subset/g, '⊂'],
      [/\\subseteq/g, '⊆'],
      [/\\cup/g, '∪'],
      [/\\cap/g, '∩'],
      [/\\emptyset/g, '∅'],
      [/\\forall/g, '∀'],
      [/\\exists/g, '∃'],
      [/\\quad/g, '  '],
      [/\\qquad/g, '    '],
      [/\\(?:,|;|:| )/g, ' '],
      [/\\\{/g, '{'],
      [/\\\}/g, '}'],
      [/\\(?:text|mathbf|mathrm|mathit)\{([^}]+)\}/g, '$1'],
      [/\\(sin|cos|tan|log|ln|lim)/g, '$1'],
    ];

    for (const [regex, replacement] of symbolMap) {
      str = str.replace(regex, replacement);
    }

    const readBraced = (startIndex: number): { text: string; nextIndex: number } => {
      if (str[startIndex] !== '{') return { text: '', nextIndex: startIndex };
      let depth = 1;
      let j = startIndex + 1;
      while (j < str.length && depth > 0) {
        if (str[j] === '{') depth++;
        else if (str[j] === '}') depth--;
        j++;
      }
      return { text: str.slice(startIndex + 1, j - 1), nextIndex: j };
    };

    const elements: (MathFraction | MathRadical | MathSuperScript | MathSubScript | MathRun)[] = [];
    let i = 0;

    while (i < str.length) {
      if (str.startsWith('\\frac', i)) {
        i += 5;
        while (i < str.length && str[i] === ' ') i++;
        const numRes = readBraced(i);
        i = numRes.nextIndex;
        while (i < str.length && str[i] === ' ') i++;
        const denRes = readBraced(i);
        i = denRes.nextIndex;
        elements.push(
          new MathFraction({
            numerator: this.parseLatexToMathElements(numRes.text),
            denominator: this.parseLatexToMathElements(denRes.text),
          }),
        );
      } else if (str.startsWith('\\sqrt', i)) {
        i += 5;
        while (i < str.length && str[i] === ' ') i++;
        const radRes = readBraced(i);
        i = radRes.nextIndex;
        elements.push(
          new MathRadical({
            children: this.parseLatexToMathElements(radRes.text),
          }),
        );
      } else if (str[i] === '^') {
        i++;
        let supText = '';
        if (str[i] === '{') {
          const res = readBraced(i);
          supText = res.text;
          i = res.nextIndex;
        } else {
          supText = str[i] || '';
          i++;
        }
        const lastEl = elements.pop();
        const baseChildren = lastEl ? [lastEl] : [new MathRun(' ')];
        elements.push(
          new MathSuperScript({
            children: baseChildren,
            superScript: this.parseLatexToMathElements(supText),
          }),
        );
      } else if (str[i] === '_') {
        i++;
        let subText = '';
        if (str[i] === '{') {
          const res = readBraced(i);
          subText = res.text;
          i = res.nextIndex;
        } else {
          subText = str[i] || '';
          i++;
        }
        const lastEl = elements.pop();
        const baseChildren = lastEl ? [lastEl] : [new MathRun(' ')];
        elements.push(
          new MathSubScript({
            children: baseChildren,
            subScript: this.parseLatexToMathElements(subText),
          }),
        );
      } else {
        let textRun = '';
        while (i < str.length && !['\\', '^', '_', '{', '}'].includes(str[i])) {
          textRun += str[i];
          i++;
        }
        if (textRun) {
          elements.push(new MathRun(textRun));
        } else if (str[i] === '{' || str[i] === '}') {
          i++;
        } else if (str[i] === '\\') {
          let cmd = '\\';
          i++;
          while (i < str.length && /[a-zA-Z]/.test(str[i])) {
            cmd += str[i];
            i++;
          }
          elements.push(new MathRun(cmd));
        }
      }
    }
    return elements;
  }

  /**
   * Mengurai blok HTML menjadi runs yang mendukung TextRun, DocxMath, dan ImageRun
   */
  private async parseHtmlBlockToRuns(
    html: string,
    font: string,
    size: number,
    isOption = false,
  ): Promise<(TextRun | DocxMath | ImageRun)[]> {
    // Decode entitas HTML umum
    const cleanHtml = html
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

    // Tokenizer regex:
    // 1. Rumus display: $$...$$
    // 2. Rumus inline: $...$
    // 3. Tag gambar: <img ...>
    // 4. Tag formatting: <b>, <strong>, <i>, <em>, <u>, <code>, <span>
    // CATATAN: Jangan gunakan capturing group bersarang di dalam tokenRegex agar string.split()
    // tidak menghasilkan token ekstra (misal src file path) yang tercetak sebagai teks.
    const tokenRegex =
      /(\$\$[\s\S]*?\$\$|\$[^\$]+?\$|<img\b[^>]*>|<\/?(?:b|strong|i|em|u|code|span)[^>]*>)/gi;
    const parts = cleanHtml.split(tokenRegex);

    const runs: (TextRun | DocxMath | ImageRun)[] = [];
    let isBold = false;
    let isItalic = false;
    let isUnderline = false;
    let isCode = false;

    for (const part of parts) {
      if (!part) continue;

      // 1. Cek Formula Matematika KaTeX $$...$$
      if (part.startsWith('$$') && part.endsWith('$$')) {
        const latex = part.slice(2, -2).trim();
        if (latex) {
          const mathElements = this.parseLatexToMathElements(latex);
          if (mathElements.length > 0) {
            runs.push(new DocxMath({ children: mathElements }));
          }
        }
        continue;
      }

      // 2. Cek Formula Matematika KaTeX $...$
      if (part.startsWith('$') && part.endsWith('$')) {
        const latex = part.slice(1, -1).trim();
        if (latex) {
          const mathElements = this.parseLatexToMathElements(latex);
          if (mathElements.length > 0) {
            runs.push(new DocxMath({ children: mathElements }));
          }
        }
        continue;
      }

      // 3. Cek Tag Gambar <img>
      if (/^<img\b/i.test(part)) {
        const srcMatch = part.match(/src=["']?([^"'\s>]+)["']?/i);
        if (srcMatch && srcMatch[1]) {
          const src = srcMatch[1];
          const imgData = await this.loadImageBuffer(src, isOption);
          if (imgData) {
            runs.push(
              new ImageRun({
                type: 'png',
                data: imgData.buffer,
                transformation: {
                  width: imgData.width,
                  height: imgData.height,
                },
              }),
            );
          }
        }
        continue;
      }

      // 4. Tag Formatting HTML
      const lower = part.toLowerCase();
      if (lower.startsWith('<b') || lower.startsWith('<strong')) {
        isBold = true;
      } else if (lower.startsWith('</b') || lower.startsWith('</strong')) {
        isBold = false;
      } else if (lower.startsWith('<i') || lower.startsWith('<em')) {
        isItalic = true;
      } else if (lower.startsWith('</i') || lower.startsWith('</em')) {
        isItalic = false;
      } else if (lower.startsWith('<u')) {
        isUnderline = true;
      } else if (lower.startsWith('</u')) {
        isUnderline = false;
      } else if (lower.startsWith('<code')) {
        isCode = true;
      } else if (lower.startsWith('</code')) {
        isCode = false;
      } else if (part.startsWith('<') && part.endsWith('>')) {
        // Tag HTML lainnya dilewati
        continue;
      } else {
        // 5. Teks Biasa
        const text = part.replace(/<[^>]+>/g, '');
        if (text) {
          runs.push(
            new TextRun({
              text,
              bold: isBold,
              italics: isItalic || isCode,
              underline: isUnderline ? {} : undefined,
              font: isCode ? 'Courier New' : font,
              size,
            }),
          );
        }
      }
    }

    return runs;
  }

  /**
   * Mengubah konten HTML lengkap (soal atau opsi) menjadi array Paragraph docx
   */
  private async renderContentToParagraphs(
    html: string,
    prefixRuns: (TextRun | DocxMath)[],
    isOption = false,
    font = 'Times New Roman',
    size = 21,
  ): Promise<Paragraph[]> {
    if (!html) {
      return [
        new Paragraph({
          children: prefixRuns,
          indent: isOption ? { left: 400, hanging: 240 } : { left: 320, hanging: 320 },
          spacing: isOption ? { before: 15, after: 20 } : { before: 100, after: 30 },
        }),
      ];
    }

    // Split berdasarkan paragraf <p>...</p> atau line break <br>
    const normalized = html.replace(/<br\s*[\/]?>/gi, '\n');
    const blocks = normalized
      .split(/(?:<\/p>|\n)+/gi)
      .map((b) => b.replace(/<p[^>]*>/gi, '').trim())
      .filter((b) => b.length > 0);

    if (blocks.length === 0) {
      blocks.push(html.replace(/<[^>]+>/g, '').trim());
    }

    const paragraphs: Paragraph[] = [];

    for (let idx = 0; idx < blocks.length; idx++) {
      const block = blocks[idx];
      const runs = await this.parseHtmlBlockToRuns(block, font, size, isOption);

      if (idx === 0) {
        paragraphs.push(
          new Paragraph({
            children: [...prefixRuns, ...runs],
            indent: isOption ? { left: 400, hanging: 240 } : { left: 320, hanging: 320 },
            spacing: isOption ? { before: 15, after: 20 } : { before: 100, after: 30 },
          }),
        );
      } else {
        paragraphs.push(
          new Paragraph({
            children: runs,
            indent: isOption ? { left: 400 } : { left: 320 },
            spacing: { before: 20, after: 25 },
          }),
        );
      }
    }

    return paragraphs;
  }

  /**
   * Menghasilkan dokumen DOCX lengkap dengan Kop Resmi, Meta Identitas, Layout 2 Kolom, Gambar, dan Rumus Matematika
   */
  async generateDocxBuffer(
    bank: any,
    includeKey = false,
    packageType: 'ALL' | 'EXAM' | 'TRYOUT' = 'ALL',
  ): Promise<Buffer> {
    const font = 'Times New Roman';

    let allQuestions = bank.questions || [];
    if (packageType === 'EXAM') {
      allQuestions = allQuestions.filter((q: any) => q.isExam);
    } else if (packageType === 'TRYOUT') {
      allQuestions = allQuestions.filter((q: any) => q.isTryout);
    }

    // Tentukan teks kop sesuai data bank soal
    const institutionText = (bank.institution || 'SATUAN PENDIDIKAN MUADALAH').toUpperCase();

    let semesterText = 'GENAP';
    if (bank.semester) {
      semesterText = bank.semester.toUpperCase();
    } else if (bank.title && bank.title.toUpperCase().includes('GANJIL')) {
      semesterText = 'GANJIL';
    }

    const examKindText = packageType === 'TRYOUT' ? 'TRY OUT' : 'UJIAN';
    const examTitleText = `SOAL ${examKindText} SEMESTER ${semesterText}`;
    const academicYearText = `TAHUN PELAJARAN ${bank.academicYear || '2025/2026'}`;

    // Memuat berkas logo Sulaimaniyah untuk kop kiri
    let logoRun: ImageRun | null = null;
    try {
      const logoPath = path.resolve(process.cwd(), 'assets/logo-sulaimaniyah.png');
      if (fs.existsSync(logoPath)) {
        const logoBuffer = fs.readFileSync(logoPath);
        logoRun = new ImageRun({
          type: 'png',
          data: logoBuffer,
          transformation: {
            width: 65,
            height: 70,
          },
        });
      }
    } catch (err: any) {
      this.logger.warn(`Logo kop tidak dapat dimuat: ${err?.message}`);
    }

    // ─────────────────────────────────────────────────────────────
    // SECTION 1 (1 Kolom): KOP, Tabel Identitas, Petunjuk Umum
    // ─────────────────────────────────────────────────────────────
    const section1Children: (Paragraph | Table)[] = [];
    // Lebar konten A4 (11906 twips) dikurangi margin kiri/kanan (1000 + 1000) = 9906 twips
    const contentWidthTwips = 9906;
    const noCellBorders = {
      top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' },
      left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
      right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
    };
    const noTableBorders = {
      ...noCellBorders,
      insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'auto' },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: 'auto' },
    };

    // 1. Kop Tabel 3 Kolom Simetris (Logo kiri, Teks Kop tepat di tengah halaman, Spacer kanan)
    const kopTable = new Table({
      layout: TableLayoutType.FIXED,
      width: { size: contentWidthTwips, type: WidthType.DXA },
      columnWidths: [1400, 7106, 1400],
      borders: noTableBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 1400, type: WidthType.DXA },
              borders: noCellBorders,
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 0, bottom: 0, left: 0, right: 80 },
              children: [
                logoRun
                  ? new Paragraph({
                      alignment: AlignmentType.CENTER,
                      spacing: { before: 0, after: 0 },
                      children: [logoRun],
                    })
                  : new Paragraph({ spacing: { before: 0, after: 0 }, children: [] }),
              ],
            }),
            new TableCell({
              width: { size: 7106, type: WidthType.DXA },
              borders: noCellBorders,
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 0, bottom: 0, left: 40, right: 40 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 20, line: 260 },
                  children: [
                    new TextRun({
                      text: institutionText,
                      bold: true,
                      size: 26, // 13pt
                      font,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 20, line: 260 },
                  children: [
                    new TextRun({
                      text: examTitleText,
                      bold: true,
                      size: 24, // 12pt
                      font,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0, line: 240 },
                  children: [
                    new TextRun({
                      text: academicYearText,
                      bold: true,
                      size: 22, // 11pt
                      font,
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 1400, type: WidthType.DXA },
              borders: noCellBorders,
              verticalAlign: VerticalAlign.CENTER,
              children: [new Paragraph({ spacing: { before: 0, after: 0 }, children: [] })],
            }),
          ],
        }),
      ],
    });

    section1Children.push(kopTable);

    // Garis ganda pemisah Kop (penuh selebar area cetak)
    section1Children.push(
      new Paragraph({
        spacing: { before: 40, after: 60, line: 20 },
        border: {
          bottom: { style: BorderStyle.DOUBLE, size: 6, space: 1, color: '000000' },
        },
        children: [new TextRun({ text: '', size: 4 })],
      }),
    );

    // 2. Tabel Identitas Soal (6 kolom presisi tanpa tab agar titik dua sejajar rapi)
    const createMetaCell = (
      text: string,
      widthTwips: number,
      bold = false,
      rightPad = 40,
    ) =>
      new TableCell({
        width: { size: widthTwips, type: WidthType.DXA },
        borders: noCellBorders,
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 25, bottom: 25, left: 0, right: rightPad },
        children: [
          new Paragraph({
            spacing: { before: 0, after: 0, line: 240 },
            children: [new TextRun({ text, bold, font, size: 21 })],
          }),
        ],
      });

    const metaTable = new Table({
      layout: TableLayoutType.FIXED,
      width: { size: contentWidthTwips, type: WidthType.DXA },
      columnWidths: [1700, 220, 3186, 1400, 220, 3180],
      borders: noTableBorders,
      rows: [
        new TableRow({
          children: [
            createMetaCell('Mata Pelajaran', 1700),
            createMetaCell(':', 220),
            createMetaCell(bank.subject || '-', 3186),
            createMetaCell('Waktu', 1400),
            createMetaCell(':', 220),
            createMetaCell(bank.timeLimit ? `${bank.timeLimit} Menit` : '90 Menit', 3180, false, 0),
          ],
        }),
        new TableRow({
          children: [
            createMetaCell(/^kelas\s*\d/i.test(bank.gradeLevel || '') ? 'Kelas' : 'Grup Daimi', 1700),
            createMetaCell(':', 220),
            createMetaCell(bank.gradeLevel || '-', 3186),
            createMetaCell('Hari/tanggal', 1400),
            createMetaCell(':', 220),
            createMetaCell('............................................', 3180, false, 0),
          ],
        }),
      ],
    });

    section1Children.push(metaTable);

    // Garis bawah identitas soal (penuh selebar area cetak)
    section1Children.push(
      new Paragraph({
        spacing: { before: 40, after: 80, line: 20 },
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 12, space: 1, color: '000000' },
        },
        children: [new TextRun({ text: '', size: 4 })],
      }),
    );

    // 3. Petunjuk Umum
    const instructionsText =
      bank.instructions || 'Berilah tanda silang (X) huruf a, b, c, atau d pada jawaban yang benar!';

    section1Children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: instructionsText,
            bold: true,
            font,
            size: 20,
          }),
        ],
        spacing: { before: 120, after: 120 },
      }),
    );

    // ─────────────────────────────────────────────────────────────
    // SECTION 2 (2 Kolom): Pilihan Ganda & Soal Ujian (Continuous)
    // ─────────────────────────────────────────────────────────────
    const section2Children: (Paragraph | Table)[] = [];

    const mcqQuestions = allQuestions.filter(
      (q: any) =>
        q.type === 'MCQ_4' ||
        q.type === 'MCQ_5' ||
        q.type === 'COMPLEX_MC' ||
        q.type === 'TRUE_FALSE',
    );
    const essayQuestions = allQuestions.filter((q: any) => q.type === 'ESSAY');

    // Render Butir Soal Pilihan Ganda
    for (let idx = 0; idx < mcqQuestions.length; idx++) {
      const q = mcqQuestions[idx];
      const qNumText = `${idx + 1}. `;

      // Render paragraf / wacana bersama sebelum soal pertama pada grup yang sama
      if (
        q.groupId &&
        q.group?.stimulusHtml &&
        (idx === 0 || mcqQuestions[idx - 1]?.groupId !== q.groupId)
      ) {
        let endIdx = idx;
        while (
          endIdx + 1 < mcqQuestions.length &&
          mcqQuestions[endIdx + 1]?.groupId === q.groupId
        ) {
          endIdx++;
        }
        const startNo = idx + 1;
        const endNo = endIdx + 1;
        const rangeLabel =
          startNo === endNo
            ? `Bacalah teks/paragraf berikut untuk menjawab soal nomor ${startNo}!`
            : `Bacalah teks/paragraf berikut untuk menjawab soal nomor ${startNo}–${endNo}!`;

        section2Children.push(
          new Paragraph({
            spacing: { before: 140, after: 60 },
            children: [
              new TextRun({
                text: rangeLabel,
                bold: true,
                italics: true,
                font,
                size: 20,
              }),
            ],
          }),
        );

        const stimulusParagraphs = await this.renderContentToParagraphs(
          q.group.stimulusHtml,
          [],
          false,
          font,
          20,
        );
        section2Children.push(...stimulusParagraphs);
      }

      const questionParagraphs = await this.renderContentToParagraphs(
        q.contentHtml,
        [new TextRun({ text: qNumText, bold: true, font, size: 21 })],
        false,
        font,
        21,
      );

      section2Children.push(...questionParagraphs);

      // Render Opsi Jawaban (a, b, c, d, e)
      const options = q.options || [];
      for (let optIdx = 0; optIdx < options.length; optIdx++) {
        const opt = options[optIdx];
        const isCorrectKey = includeKey && opt.isCorrect;

        // Label opsi dalam huruf kecil sesuai naskah asli (a., b., c., d.)
        const rawLabel = opt.label ? opt.label.trim().toLowerCase() : String.fromCharCode(97 + optIdx);
        const optLabel = `${rawLabel}. `;

        const optPrefixRuns: (TextRun | DocxMath)[] = [
          new TextRun({ text: optLabel, bold: false, font, size: 20 }),
        ];

        const optParagraphs = await this.renderContentToParagraphs(
          opt.contentHtml,
          optPrefixRuns,
          true,
          font,
          20,
        );

        if (isCorrectKey && optParagraphs.length > 0) {
          const lastPara = optParagraphs[optParagraphs.length - 1];
          (lastPara as any).root = (lastPara as any).root || [];
          lastPara.addChildElement(
            new TextRun({
              text: '  [KUNCI]',
              bold: true,
              color: '1E7E34',
              font,
              size: 19,
            }),
          );
        }

        section2Children.push(...optParagraphs);
      }
    }

    // ─────────────────────────────────────────────────────────────
    // Bagian Soal Uraian / Esai (jika ada)
    // ─────────────────────────────────────────────────────────────
    if (essayQuestions.length > 0) {
      const sectionLetter = mcqQuestions.length > 0 ? 'B' : 'A';
      section2Children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          children: [
            new TextRun({
              text: `${sectionLetter}. SOAL URAIAN / ESAI`,
              bold: true,
              size: 22,
              font,
            }),
          ],
          spacing: { before: 240, after: 120 },
        }),
      );

      for (let idx = 0; idx < essayQuestions.length; idx++) {
        const q = essayQuestions[idx];
        const qNumText = `${idx + 1}. `;

        const essayParagraphs = await this.renderContentToParagraphs(
          q.contentHtml,
          [new TextRun({ text: qNumText, bold: true, font, size: 21 })],
          false,
          font,
          21,
        );

        section2Children.push(...essayParagraphs);

        if (includeKey && q.answerKey) {
          const keyParagraphs = await this.renderContentToParagraphs(
            q.answerKey,
            [
              new TextRun({
                text: 'Pedoman Penskoran / Kunci: ',
                bold: true,
                italics: true,
                color: '1565C0',
                font,
                size: 20,
              }),
            ],
            true,
            font,
            20,
          );
          section2Children.push(...keyParagraphs);
        } else {
          // Garis titik-titik lembar jawaban
          section2Children.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: '.....................................................................................................................',
                  color: 'B0BEC5',
                  font,
                  size: 18,
                }),
              ],
              spacing: { after: 40 },
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: '.....................................................................................................................',
                  color: 'B0BEC5',
                  font,
                  size: 18,
                }),
              ],
              spacing: { after: 100 },
            }),
          );
        }
      }
    }

    // ─────────────────────────────────────────────────────────────
    // SECTION 3 (1 Kolom): Ringkasan Kunci Jawaban (halaman terpisah jika includeKey)
    // ─────────────────────────────────────────────────────────────
    const sections: any[] = [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 720, bottom: 720, left: 1000, right: 1000 },
          },
        },
        children: section1Children,
      },
      {
        properties: {
          type: SectionType.CONTINUOUS,
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 720, bottom: 720, left: 1000, right: 1000 },
          },
          column: {
            count: 2,
            space: 720, // 0.5 inci jarak antar kolom
          },
        },
        children: section2Children,
      },
    ];

    if (includeKey && mcqQuestions.length > 0) {
      const keyRows: TableRow[] = [];
      const itemsPerRow = 5;

      for (let i = 0; i < mcqQuestions.length; i += itemsPerRow) {
        const chunk = mcqQuestions.slice(i, i + itemsPerRow);
        const cells = chunk.map((q: any, chunkIdx: number) => {
          const num = i + chunkIdx + 1;
          const correctOpt = (q.options || []).find((o: any) => o.isCorrect);
          const keyText = correctOpt
            ? (correctOpt.label || '').trim().toLowerCase()
            : '-';
          return new TableCell({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: `${num}. `, font, size: 21 }),
                  new TextRun({
                    text: keyText,
                    bold: true,
                    color: '1E7E34',
                    font,
                    size: 22,
                  }),
                ],
              }),
            ],
          });
        });

        while (cells.length < itemsPerRow) {
          cells.push(new TableCell({ children: [new Paragraph({ children: [] })] }));
        }

        keyRows.push(new TableRow({ children: cells }));
      }

      const keyTable = new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: keyRows,
      });

      sections.push({
        properties: {
          type: SectionType.NEXT_PAGE,
          page: {
            margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 },
          },
        },
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({
                text: 'LEMBAR KUNCI JAWABAN PILIHAN GANDA',
                bold: true,
                size: 24,
                font,
              }),
            ],
            spacing: { before: 100, after: 200 },
          }),
          keyTable,
        ],
      });
    }

    const doc = new Document({ sections });
    return await Packer.toBuffer(doc);
  }
}
