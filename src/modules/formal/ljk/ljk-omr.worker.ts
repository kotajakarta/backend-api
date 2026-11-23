import { parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import type { OmrExtractionResult } from './ljk-omr.service.js';

/**
 * Runs the pixel-by-pixel OMR extraction off the main thread.
 * This is CPU-bound synchronous work (millions of pixel reads per sheet)
 * that would otherwise block Node's single-threaded event loop — see
 * ljk-omr.service.ts for why this was moved into a worker thread.
 */
async function processLjkImage(
  buffer: Buffer,
  hints?: {
    mapel?: string;
    kelas?: string;
    semester?: string;
    questionBankId?: string;
    answerKey?: Record<string, string>;
    totalSoal?: 25 | 30 | 40 | 50;
  },
): Promise<OmrExtractionResult> {
  const TOTAL_SOAL = (hints?.totalSoal ?? 25) as 25 | 30 | 40 | 50;
  const TARGET_WIDTH = 1000;
  const TARGET_HEIGHT = 1419; // 210/148 * 1000

  // 1. Normalisasi, Deteksi Orientasi, & Grayscale
  let pipeline = sharp(buffer).rotate();
  const meta = await pipeline.metadata();
  // Jika scan lembar A5 dalam posisi horizontal/landscape (lebar > tinggi), rotasikan 90° agar menjadi portrait A5
  if (meta.width && meta.height && meta.width > meta.height) {
    pipeline = pipeline.rotate(90);
  }
  const { data: rawPixels, info } = await pipeline
    .resize(TARGET_WIDTH, TARGET_HEIGHT, { fit: 'fill' })
    .grayscale()
    .normalize()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;

  // 2. Deteksi Corner Markers (7x5mm, center di (9mm, 15mm) dan (139.5mm, 185mm))
  // Menggunakan White-Surround Contrast-Ring Detector:
  // Marker asli selalu berupa kotak hitam solid (~47x34px pada kanvas 1000x1419)
  // yang dikelilingi kertas PUTIH TERANG di keempat sisinya (atas, bawah, kiri, kanan).
  // Ini mencegah tepi meja/latar gelap di luar kertas membajak deteksi 4 sudut.
  const zones = {
    TL: { x0: 0.020, x1: 0.240, y0: 0.020, y1: 0.240 },
    TR: { x0: 0.760, x1: 0.980, y0: 0.020, y1: 0.240 },
    BL: { x0: 0.020, x1: 0.240, y0: 0.720, y1: 0.980 },
    BR: { x0: 0.760, x1: 0.980, y0: 0.720, y1: 0.980 },
  };

  const innerHw = Math.max(10, Math.round(width * 0.017)); // ~17px (34px lebar inti hitam)
  const innerHh = Math.max(8, Math.round(height * 0.0085)); // ~12px (24px tinggi inti hitam)
  const ringOffsetX = Math.round(width * 0.032); // ~32px dari pusat ke ring kertas putih kiri/kanan
  const ringOffsetY = Math.round(height * 0.018); // ~25px dari pusat ke ring kertas putih atas/bawah

  const meanBox = (cx: number, cy: number, hw: number, hh: number, step: number = 3): number => {
    let sum = 0;
    let count = 0;
    const xStart = Math.max(0, cx - hw);
    const xEnd = Math.min(width - 1, cx + hw);
    const yStart = Math.max(0, cy - hh);
    const yEnd = Math.min(height - 1, cy + hh);
    for (let y = yStart; y <= yEnd; y += step) {
      const rowOff = y * width;
      for (let x = xStart; x <= xEnd; x += step) {
        sum += rawPixels[rowOff + x];
        count++;
      }
    }
    return count > 0 ? sum / count : 255;
  };

  const scoreMarkerCandidate = (cx: number, cy: number, step: number = 4) => {
    const inner = meanBox(cx, cy, innerHw, innerHh, step);
    const top = meanBox(cx, cy - ringOffsetY, innerHw, 4, step);
    const bottom = meanBox(cx, cy + ringOffsetY, innerHw, 4, step);
    const left = meanBox(cx - ringOffsetX, cy, 4, innerHh, step);
    const right = meanBox(cx + ringOffsetX, cy, 4, innerHh, step);
    const minSurround = Math.min(top, bottom, left, right);
    const avgSurround = (top + bottom + left + right) / 4;
    const contrast = (minSurround - inner) * 0.7 + (avgSurround - inner) * 0.3;
    return { inner, minSurround, avgSurround, contrast };
  };

  const detectedCorners: Record<string, { x: number; y: number; intensity: number; found: boolean }> = {};
  const padX = ringOffsetX + 6;
  const padY = ringOffsetY + 6;

  for (const [name, z] of Object.entries(zones)) {
    const x0 = Math.max(padX, Math.round(z.x0 * width));
    const x1 = Math.min(width - 1 - padX, Math.round(z.x1 * width));
    const y0 = Math.max(padY, Math.round(z.y0 * height));
    const y1 = Math.min(height - 1 - padY, Math.round(z.y1 * height));

    let bestContrast = -Infinity;
    let bestInner = 255;
    let bestX = Math.round((x0 + x1) / 2);
    let bestY = Math.round((y0 + y1) / 2);

    for (let y = y0; y <= y1; y += 4) {
      for (let x = x0; x <= x1; x += 4) {
        const sc = scoreMarkerCandidate(x, y, 4);
        if (sc.contrast > bestContrast) {
          bestContrast = sc.contrast;
          bestInner = sc.inner;
          bestX = x;
          bestY = y;
        }
      }
    }

    const found = bestContrast >= 45 && bestInner <= 145;
    detectedCorners[name] = { x: bestX, y: bestY, intensity: bestInner, found };
  }

  // Fine-tune deteksi marker sudut di area lokal (+/- 6px) menggunakan contrast-ring
  for (const [name, corner] of Object.entries(detectedCorners)) {
    if (!corner.found) continue;
    let bestContrast = -Infinity;
    let bestInner = corner.intensity;
    let bestX = corner.x;
    let bestY = corner.y;
    for (let dy = -6; dy <= 6; dy += 2) {
      for (let dx = -6; dx <= 6; dx += 2) {
        const x = corner.x + dx;
        const y = corner.y + dy;
        if (x < padX || x >= width - padX || y < padY || y >= height - padY) continue;
        const sc = scoreMarkerCandidate(x, y, 2);
        if (sc.contrast > bestContrast) {
          bestContrast = sc.contrast;
          bestInner = sc.inner;
          bestX = x;
          bestY = y;
        }
      }
    }
    detectedCorners[name].x = bestX;
    detectedCorners[name].y = bestY;
    detectedCorners[name].intensity = bestInner;
  }

  // Parallelogram extrapolation jika 3 dari 4 marker ditemukan
  const foundCount = Object.values(detectedCorners).filter((c) => c.found).length;
  if (foundCount === 3) {
    if (!detectedCorners.TL.found) {
      detectedCorners.TL.x = detectedCorners.TR.x + detectedCorners.BL.x - detectedCorners.BR.x;
      detectedCorners.TL.y = detectedCorners.TR.y + detectedCorners.BL.y - detectedCorners.BR.y;
      detectedCorners.TL.found = true;
    } else if (!detectedCorners.TR.found) {
      detectedCorners.TR.x = detectedCorners.TL.x + detectedCorners.BR.x - detectedCorners.BL.x;
      detectedCorners.TR.y = detectedCorners.TL.y + detectedCorners.BR.y - detectedCorners.BL.y;
      detectedCorners.TR.found = true;
    } else if (!detectedCorners.BL.found) {
      detectedCorners.BL.x = detectedCorners.TL.x + detectedCorners.BR.x - detectedCorners.TR.x;
      detectedCorners.BL.y = detectedCorners.TL.y + detectedCorners.BR.y - detectedCorners.TR.y;
      detectedCorners.BL.found = true;
    } else if (!detectedCorners.BR.found) {
      detectedCorners.BR.x = detectedCorners.TR.x + detectedCorners.BL.x - detectedCorners.TL.x;
      detectedCorners.BR.y = detectedCorners.TR.y + detectedCorners.BL.y - detectedCorners.TL.y;
      detectedCorners.BR.found = true;
    }
  }

  const allMarkersFound =
    detectedCorners.TL.found &&
    detectedCorners.TR.found &&
    detectedCorners.BL.found &&
    detectedCorners.BR.found;

  // 3. Adaptive Paper Brightness & Threshold — dihitung HANYA dari area dalam kertas (di antara 4 marker)
  // Menggunakan persentil ke-75 agar latar meja/tinta cetak tidak menarik kecerahan kertas ke bawah
  const paperX0 = allMarkersFound
    ? Math.max(0, Math.round(Math.min(detectedCorners.TL.x, detectedCorners.BL.x)))
    : Math.round(width * 0.1);
  const paperX1 = allMarkersFound
    ? Math.min(width - 1, Math.round(Math.max(detectedCorners.TR.x, detectedCorners.BR.x)))
    : Math.round(width * 0.9);
  const paperY0 = allMarkersFound
    ? Math.max(0, Math.round(Math.min(detectedCorners.TL.y, detectedCorners.TR.y)))
    : Math.round(height * 0.1);
  const paperY1 = allMarkersFound
    ? Math.min(height - 1, Math.round(Math.max(detectedCorners.BL.y, detectedCorners.BR.y)))
    : Math.round(height * 0.9);

  const hist = new Uint32Array(256);
  let interiorCount = 0;
  for (let y = paperY0; y <= paperY1; y += 6) {
    const rowOff = y * width;
    for (let x = paperX0; x <= paperX1; x += 6) {
      hist[rawPixels[rowOff + x]]++;
      interiorCount++;
    }
  }
  let avgPaperBrightness = 220;
  if (interiorCount > 0) {
    const targetRank = Math.floor(interiorCount * 0.75);
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= targetRank) {
        avgPaperBrightness = v;
        break;
      }
    }
  }
  const darkThreshold = Math.max(55, Math.min(165, avgPaperBrightness - 45));
  const contrastRange = Math.max(80, avgPaperBrightness - 25);

  console.log(
    `[LjkOmrWorker] OMR A5 Corners: ` +
      `TL=(${detectedCorners.TL.x},${detectedCorners.TL.y}) ` +
      `TR=(${detectedCorners.TR.x},${detectedCorners.TR.y}) ` +
      `BL=(${detectedCorners.BL.x},${detectedCorners.BL.y}) ` +
      `BR=(${detectedCorners.BR.x},${detectedCorners.BR.y}) | ` +
      `AllFound=${allMarkersFound} PaperWhite=${avgPaperBrightness} Thresh=${darkThreshold}`,
  );

  // 4. Bilinear Mapping dari milimeter template (mmX, mmY) ke piksel
  // Posisi sudut marker A5 (148.5 x 210 mm):
  // TL=(9.0mm, 15.0mm), TR=(139.5mm, 15.0mm), BL=(9.0mm, 185.0mm), BR=(139.5mm, 185.0mm)
  const MARKER_TL_X = 9.0;
  const MARKER_TL_Y = 15.0;
  const MARKER_DX = 130.5; // 139.5 - 9.0
  const MARKER_DY = 170.0; // 185.0 - 15.0

  const getPointFromMm = (mmX: number, mmY: number): { x: number; y: number } => {
    if (allMarkersFound) {
      const tl = detectedCorners.TL;
      const tr = detectedCorners.TR;
      const bl = detectedCorners.BL;
      const br = detectedCorners.BR;
      const relU = (mmX - MARKER_TL_X) / MARKER_DX;
      const relV = (mmY - MARKER_TL_Y) / MARKER_DY;
      const x = (1 - relU) * (1 - relV) * tl.x + relU * (1 - relV) * tr.x + (1 - relU) * relV * bl.x + relU * relV * br.x;
      const y = (1 - relU) * (1 - relV) * tl.y + relU * (1 - relV) * tr.y + (1 - relU) * relV * bl.y + relU * relV * br.y;
      return { x, y };
    }
    return { x: (mmX / 148.5) * width, y: (mmY / 210.0) * height };
  };

  const measureCircle = (cx: number, cy: number, r: number) => {
    let darkPixels = 0;
    let totalPixels = 0;
    let sumIntensity = 0;

    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) {
          const px = cx + dx;
          const py = cy + dy;
          if (px >= 0 && px < width && py >= 0 && py < height) {
            const val = rawPixels[py * width + px];
            sumIntensity += val;
            if (val < darkThreshold) darkPixels++;
            totalPixels++;
          }
        }
      }
    }

    const fillRatio = totalPixels > 0 ? darkPixels / totalPixels : 0;
    const meanIntensity = totalPixels > 0 ? sumIntensity / totalPixels : 255;
    const darkScore = fillRatio * 3.0 + ((avgPaperBrightness - meanIntensity) / contrastRange) * 1.8;
    return { fillRatio, meanIntensity, darkScore };
  };

  const sampleBubbleMm = (
    mmX: number,
    mmY: number,
    radiusMm: number = 1.8, // 1.8mm radius (3.6mm diameter) untuk bulatan identitas (Cabang, Mapel, NISN, Kelas, Semester)
    maxOffsetX: number = 7,
    maxOffsetY: number = 4,
  ): { fillRatio: number; meanIntensity: number; darkScore: number } => {
    const pt = getPointFromMm(mmX, mmY);
    const nominalCx = Math.round(pt.x);
    const nominalCy = Math.round(pt.y);
    const r = Math.max(4, Math.round((radiusMm / 148.5) * width));

    const nominalRes = measureCircle(nominalCx, nominalCy, r);
    // Fast path: jika nominal sudah jelas pekat/terisi penuh, langsung gunakan
    if (nominalRes.fillRatio >= 0.70) {
      return nominalRes;
    }

    // Adaptive centering: cari titik pusat terbaik dalam toleransi offset
    // untuk mengoreksi pergeseran pencetakan, pemotongan kertas A5, atau distorsi lensa kamera
    let best = nominalRes;
    for (let dy = -maxOffsetY; dy <= maxOffsetY; dy += 2) {
      for (let dx = -maxOffsetX; dx <= maxOffsetX; dx += 2) {
        if (dx === 0 && dy === 0) continue;
        const candidate = measureCircle(nominalCx + dx, nominalCy + dy, r);
        if (candidate.darkScore > best.darkScore) {
          best = candidate;
        }
      }
    }
    return best;
  };

  // 5. Kode Cabang (4 digit x 10 baris)
  // x=[17.0, 22.2, 27.4, 32.6]mm, cy=33.5 + d*3.8mm
  let extractedKodeCabang = '';
  for (let col = 0; col < 4; col++) {
    const mmX = 17.0 + col * 5.2;
    let bestScore = -Infinity;
    let bestDigit = col === 0 ? '1' : '0';
    for (let digit = 0; digit <= 9; digit++) {
      const mmY = 33.5 + digit * 3.8;
      const res = sampleBubbleMm(mmX, mmY);
      if (res.darkScore > bestScore) {
        bestScore = res.darkScore;
        bestDigit = digit.toString();
      }
    }
    extractedKodeCabang += bestDigit;
  }
  if (!extractedKodeCabang.startsWith('1')) {
    extractedKodeCabang = '1' + extractedKodeCabang.slice(1);
  }

  // 6. Kode Mapel (2 digit x 10 baris)
  // x=[40.6, 45.8]mm, cy=33.5 + d*3.8mm
  let extractedKodeMapelNum = '';
  for (let col = 0; col < 2; col++) {
    const mmX = 40.6 + col * 5.2;
    let bestScore = -Infinity;
    let bestDigit = '0';
    for (let digit = 0; digit <= 9; digit++) {
      const mmY = 33.5 + digit * 3.8;
      const res = sampleBubbleMm(mmX, mmY);
      if (res.darkScore > bestScore) {
        bestScore = res.darkScore;
        bestDigit = digit.toString();
      }
    }
    extractedKodeMapelNum += bestDigit;
  }
  if (extractedKodeMapelNum === '00') extractedKodeMapelNum = '';

  // 7. NISN (10 digit x 10 baris)
  // x=54.8 + col*5.2mm, cy=33.5 + d*3.8mm
  let extractedNisn = '';
  for (let col = 0; col < 10; col++) {
    const mmX = 54.8 + col * 5.2;
    let bestScore = -Infinity;
    let bestDigit = (col % 10).toString();
    for (let digit = 0; digit <= 9; digit++) {
      const mmY = 33.5 + digit * 3.8;
      const res = sampleBubbleMm(mmX, mmY);
      if (res.darkScore > bestScore) {
        bestScore = res.darkScore;
        bestDigit = digit.toString();
      }
    }
    extractedNisn += bestDigit;
  }

  // 8. Kelas (7-12, 1 kolom vertikal di x=111.55mm, cy=33.5 + idx*3.8mm)
  const kelasOptions = ['7', '8', '9', '10', '11', '12'];
  const kelasMmX = 111.55;
  let extractedKelas = hints?.kelas ?? '10';
  let maxKelasScore = -Infinity;
  for (let i = 0; i < kelasOptions.length; i++) {
    const mmY = 33.5 + i * 3.8;
    const res = sampleBubbleMm(kelasMmX, mmY);
    if (res.darkScore > maxKelasScore && (res.fillRatio > 0.15 || res.darkScore > 0.5)) {
      maxKelasScore = res.darkScore;
      extractedKelas = kelasOptions[i];
    }
  }

  // 9. Semester (1 kolom vertikal di x=121.8mm, Ganjil di cy=33.5mm, Genap di cy=37.3mm)
  const semMmX = 121.8;
  let extractedSemester = hints?.semester ?? 'GANJIL';
  const semGanjilResult = sampleBubbleMm(semMmX, 33.5);
  const semGenapResult = sampleBubbleMm(semMmX, 37.3);
  if (semGenapResult.darkScore > semGanjilResult.darkScore && (semGenapResult.fillRatio > 0.15 || semGenapResult.darkScore > 0.5)) {
    extractedSemester = 'GENAP';
  } else if (semGanjilResult.fillRatio > 0.15 || semGanjilResult.darkScore > 0.5) {
    extractedSemester = 'GANJIL';
  }

  // 9.5. Jenis Ujian (1 kolom vertikal di x=121.8mm, Try Out di cy=53.0mm, Ujian Asli di cy=56.8mm)
  // Backward compatible: jika LJK cetakan lama (kedua area kosong), bernilai null
  let extractedTipeUjian: 'TRY_OUT' | 'UJIAN_ASLI' | null = null;
  const tryoutBubbleResult = sampleBubbleMm(121.8, 53.0);
  const examBubbleResult = sampleBubbleMm(121.8, 56.8);
  const isTryoutMarked = tryoutBubbleResult.fillRatio > 0.25 || tryoutBubbleResult.darkScore > 0.9;
  const isExamMarked = examBubbleResult.fillRatio > 0.25 || examBubbleResult.darkScore > 0.9;
  if (isTryoutMarked && (!isExamMarked || tryoutBubbleResult.darkScore > examBubbleResult.darkScore)) {
    extractedTipeUjian = 'TRY_OUT';
  } else if (isExamMarked) {
    extractedTipeUjian = 'UJIAN_ASLI';
  }

  const extractedMapel = hints?.mapel ?? '';

  // 10. Jawaban PG (3 Kolom: Col 1 = Q1-10, Col 2 = Q11-20, Col 3 = Q21-30)
  // Col 1 start A: 31.0mm, Col 2 start A: 70.5mm, Col 3 start A: 110.0mm
  // Option horizontal spacing = 5.5mm
  // Row 1 cy = 87.5mm, rowSpacing = 5.2mm
  const colStartsMm = [31.0, 70.5, 110.0];
  const optSpacingMm = 5.5;
  const qStartMm = 87.5;
  const qRowSpacingMm = 5.2;

  const options = ['A', 'B', 'C', 'D'];
  const jawaban: Record<string, string> = {};
  const ambiguities: number[] = [];
  const multiMarkedQuestions: number[] = [];
  let totalConfidenceSum = 0;

  for (let q = 1; q <= TOTAL_SOAL; q++) {
    const colIdx = Math.min(2, Math.floor((q - 1) / 10));
    const rowIdx = (q - 1) % 10;
    const startX = colStartsMm[colIdx];
    const cy = qStartMm + rowIdx * qRowSpacingMm;

    const scoredOptions: { opt: string; ratio: number; intensity: number; darkScore: number }[] = [];

    for (let oIdx = 0; oIdx < options.length; oIdx++) {
      const cx = startX + oIdx * optSpacingMm;
      // Sampling inti dalam bulatan (radius 1.45mm, lebih kecil dari diameter cetak 4.0mm)
      // dengan centering ketat (+/- 4px) agar garis tepi bulatan kosong tidak ikut mendominasi skor
      const res = sampleBubbleMm(cx, cy, 1.45, 4, 4);
      scoredOptions.push({ opt: options[oIdx], ratio: res.fillRatio, intensity: res.meanIntensity, darkScore: res.darkScore });
    }

    scoredOptions.sort((a, b) => b.darkScore - a.darkScore);
    const top = scoredOptions[0];
    const runnerUp = scoredOptions[1];
    const minOption = scoredOptions[scoredOptions.length - 1];
    const margin = top.darkScore - runnerUp.darkScore;

    // Deteksi jawaban ganda menggunakan baseline relatif terhadap bulatan paling terang di baris yang sama
    // agar hasil scan kontras tinggi (CamScanner B&W/Magic Color) tidak salah menganggap lingkaran kosong sebagai terisi
    const markedOptions = scoredOptions.filter(
      (o) =>
        (o.ratio >= 0.62 &&
          o.darkScore >= 2.7 &&
          o.darkScore - minOption.darkScore >= 0.65 &&
          o.ratio - minOption.ratio >= 0.16) ||
        (o.ratio >= 0.72 && o.darkScore >= 3.2),
    );

    // Ambang batas 1 jawaban: terdeteksi tegas oleh markedOptions, atau kontras jelas dibanding pilihan kedua
    const isFilled =
      markedOptions.length === 1 ||
      (top.ratio >= 0.55 && top.darkScore >= 2.0 && margin >= 0.45) ||
      (top.darkScore >= 2.2 && margin >= 0.55);

    if (markedOptions.length >= 2) {
      jawaban[q.toString()] = markedOptions
        .map((o) => o.opt)
        .sort()
        .join(',');
      multiMarkedQuestions.push(q);
      ambiguities.push(q);
      totalConfidenceSum += 0.7;
    } else if (isFilled) {
      jawaban[q.toString()] = top.opt;
      if (margin < 0.35 && runnerUp.ratio >= 0.50) {
        ambiguities.push(q);
        totalConfidenceSum += 0.7;
      } else {
        totalConfidenceSum += Math.min(1.0, 0.85 + Math.min(0.15, margin * 0.2));
      }
    } else {
      jawaban[q.toString()] = '';
      totalConfidenceSum += 0.9;
    }
  }

  const overallConfidence = Number((totalConfidenceSum / TOTAL_SOAL).toFixed(2));

  const detectedCount = Object.values(jawaban).filter(Boolean).length;
  console.log(
    `[LjkOmrWorker] OMR A5 Result: Kode=${extractedKodeCabang} MapelKode=${extractedKodeMapelNum || '-'} ` +
      `NISN=${extractedNisn} Kelas=${extractedKelas} Sem=${extractedSemester} Tipe=${extractedTipeUjian || 'AUTO_FALLBACK'} ` +
      `Jawaban=${detectedCount}/${TOTAL_SOAL} Ganda=${multiMarkedQuestions.length} Conf=${(overallConfidence * 100).toFixed(0)}%`,
  );
  console.log(`[LjkOmrWorker] OMR Jawaban: ${JSON.stringify(jawaban)}`);

  // 13. Hitung Skor (jawaban ganda berisi koma misal 'A,B' selalu dihitung SALAH)
  let jumlahBenar = 0;
  let jumlahSalah = 0;
  let jumlahKosong = 0;
  let skor: number | undefined = undefined;

  if (hints?.answerKey && Object.keys(hints.answerKey).length > 0) {
    for (let q = 1; q <= TOTAL_SOAL; q++) {
      const studentAns = (jawaban[q.toString()] ?? '').toUpperCase().trim();
      const keyAns = (hints.answerKey[q.toString()] ?? '').toUpperCase().trim();
      if (!studentAns) {
        jumlahKosong++;
      } else if (studentAns.includes(',')) {
        jumlahSalah++;
      } else if (keyAns && studentAns === keyAns) {
        jumlahBenar++;
      } else {
        jumlahSalah++;
      }
    }
    skor = Math.round((jumlahBenar / TOTAL_SOAL) * 100);
  }

  return {
    kodeCabang: extractedKodeCabang,
    kodeMapelNum: extractedKodeMapelNum,
    nisn: extractedNisn,
    kelas: extractedKelas,
    semester: extractedSemester,
    tipeUjian: extractedTipeUjian,
    mapel: extractedMapel,
    jawaban,
    confidence: overallConfidence,
    ambiguities,
    multiMarkedQuestions,
    totalSoal: TOTAL_SOAL,
    jumlahBenar: hints?.answerKey ? jumlahBenar : undefined,
    jumlahSalah: hints?.answerKey ? jumlahSalah : undefined,
    jumlahKosong: hints?.answerKey ? jumlahKosong : undefined,
    skor,
    detectedMetrics: {
      avgContrast: avgPaperBrightness,
      dimensions: { width, height },
      ljkBounds: {
        left: detectedCorners.TL.x / width,
        top: detectedCorners.TL.y / height,
        right: detectedCorners.BR.x / width,
        bottom: detectedCorners.BR.y / height,
        detected: allMarkersFound,
      },
      corners: detectedCorners,
      allMarkersFound,
    },
  };
}

const { buffer, hints } = workerData as { buffer: Buffer; hints?: Parameters<typeof processLjkImage>[1] };

processLjkImage(Buffer.from(buffer), hints)
  .then((result) => {
    parentPort?.postMessage({ ok: true, result });
  })
  .catch((err) => {
    parentPort?.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  });
