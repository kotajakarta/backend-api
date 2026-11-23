import { parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import type { TesIqOmrResult } from './tes-iq-omr.service.js';

/**
 * Worker OMR khusus LJK Tes IQ ukuran A4 Portrait (210mm x 297mm), opsi A-D, default 60 soal (custom 10-80 soal).
 * Menggunakan White-Surround Contrast-Ring Marker Detector + Inner-Core Bubble Sampling + Row-Relative Multi-Mark Detection.
 */
async function processTesIqImage(
  buffer: Buffer,
  hints?: { totalSoal?: number },
): Promise<TesIqOmrResult> {
  const TOTAL_SOAL = Math.min(80, Math.max(10, Number(hints?.totalSoal) || 60));
  const TARGET_WIDTH = 1050; // 5 px/mm (210mm * 5)
  const TARGET_HEIGHT = 1485; // 5 px/mm (297mm * 5)

  let pipeline = sharp(buffer).rotate();
  const meta = await pipeline.metadata();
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

  // 1. Deteksi 4 Corner Markers A4 Portrait (8mm x 6mm)
  // TL=(12mm, 14mm), TR=(198mm, 14mm), BL=(12mm, 283mm), BR=(198mm, 283mm)
  const zones = {
    TL: { x0: 0.015, x1: 0.22, y0: 0.015, y1: 0.20 },
    TR: { x0: 0.78, x1: 0.985, y0: 0.015, y1: 0.20 },
    BL: { x0: 0.015, x1: 0.22, y0: 0.78, y1: 0.985 },
    BR: { x0: 0.78, x1: 0.985, y0: 0.78, y1: 0.985 },
  };

  const innerHw = Math.max(10, Math.round(width * 0.016));
  const innerHh = Math.max(8, Math.round(height * 0.008));
  const ringOffsetX = Math.round(width * 0.030);
  const ringOffsetY = Math.round(height * 0.017);

  const meanBox = (cx: number, cy: number, hw: number, hh: number, step = 3): number => {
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

  const scoreMarkerCandidate = (cx: number, cy: number, step = 4) => {
    const inner = meanBox(cx, cy, innerHw, innerHh, step);
    const top = meanBox(cx, cy - ringOffsetY, innerHw, 4, step);
    const bottom = meanBox(cx, cy + ringOffsetY, innerHw, 4, step);
    const left = meanBox(cx - ringOffsetX, cy, 4, innerHh, step);
    const right = meanBox(cx + ringOffsetX, cy, 4, innerHh, step);
    const minSurround = Math.min(top, bottom, left, right);
    const avgSurround = (top + bottom + left + right) / 4;
    const contrast = avgSurround - inner;
    const minContrast = minSurround - inner;
    const score = minContrast >= 30 && inner < 145 ? contrast + minContrast * 0.8 : -1;
    return { inner, score };
  };

  const findCornerMarker = (zone: { x0: number; x1: number; y0: number; y1: number }) => {
    const xMin = Math.max(ringOffsetX + 4, Math.floor(width * zone.x0));
    const xMax = Math.min(width - ringOffsetX - 5, Math.floor(width * zone.x1));
    const yMin = Math.max(ringOffsetY + 4, Math.floor(height * zone.y0));
    const yMax = Math.min(height - ringOffsetY - 5, Math.floor(height * zone.y1));

    let bestScore = -1;
    let bestInner = 255;
    let bestX = Math.floor((xMin + xMax) / 2);
    let bestY = Math.floor((yMin + yMax) / 2);

    for (let y = yMin; y <= yMax; y += 6) {
      for (let x = xMin; x <= xMax; x += 6) {
        const res = scoreMarkerCandidate(x, y, 4);
        if (res.score > bestScore) {
          bestScore = res.score;
          bestInner = res.inner;
          bestX = x;
          bestY = y;
        }
      }
    }

    if (bestScore > 0) {
      const refXMin = Math.max(ringOffsetX + 4, bestX - 10);
      const refXMax = Math.min(width - ringOffsetX - 5, bestX + 10);
      const refYMin = Math.max(ringOffsetY + 4, bestY - 10);
      const refYMax = Math.min(height - ringOffsetY - 5, bestY + 10);
      for (let y = refYMin; y <= refYMax; y += 2) {
        for (let x = refXMin; x <= refXMax; x += 2) {
          const res = scoreMarkerCandidate(x, y, 2);
          if (res.score > bestScore) {
            bestScore = res.score;
            bestInner = res.inner;
            bestX = x;
            bestY = y;
          }
        }
      }
      return { x: bestX, y: bestY, intensity: bestInner, found: true };
    }

    return { x: bestX, y: bestY, intensity: 255, found: false };
  };

  const detectedCorners = {
    TL: findCornerMarker(zones.TL),
    TR: findCornerMarker(zones.TR),
    BL: findCornerMarker(zones.BL),
    BR: findCornerMarker(zones.BR),
  };

  const allMarkersFound =
    detectedCorners.TL.found &&
    detectedCorners.TR.found &&
    detectedCorners.BL.found &&
    detectedCorners.BR.found;

  // 2. Interior Paper White Percentile (persentil 85 area dalam kertas)
  const interiorSamples: number[] = [];
  const sampleX0 = Math.round(width * 0.14);
  const sampleX1 = Math.round(width * 0.86);
  const sampleY0 = Math.round(height * 0.16);
  const sampleY1 = Math.round(height * 0.84);
  for (let y = sampleY0; y < sampleY1; y += 8) {
    const rowOff = y * width;
    for (let x = sampleX0; x < sampleX1; x += 8) {
      interiorSamples.push(rawPixels[rowOff + x]);
    }
  }
  interiorSamples.sort((a, b) => a - b);
  const avgPaperBrightness =
    interiorSamples.length > 0
      ? interiorSamples[Math.floor(interiorSamples.length * 0.85)]
      : 245;
  const darkThreshold = Math.max(85, Math.min(185, Math.round(avgPaperBrightness * 0.68)));
  const contrastRange = Math.max(80, avgPaperBrightness);

  // 3. Bilinear Mapping mm -> piksel
  const MARKER_TL_X = 12.0;
  const MARKER_TL_Y = 14.0;
  const MARKER_DX = 186.0; // 198.0 - 12.0
  const MARKER_DY = 269.0; // 283.0 - 14.0

  const getPointFromMm = (mmX: number, mmY: number): { x: number; y: number } => {
    if (allMarkersFound) {
      const { TL: tl, TR: tr, BL: bl, BR: br } = detectedCorners;
      const u = (mmX - MARKER_TL_X) / MARKER_DX;
      const v = (mmY - MARKER_TL_Y) / MARKER_DY;
      return {
        x: (1 - u) * (1 - v) * tl.x + u * (1 - v) * tr.x + (1 - u) * v * bl.x + u * v * br.x,
        y: (1 - u) * (1 - v) * tl.y + u * (1 - v) * tr.y + (1 - u) * v * bl.y + u * v * br.y,
      };
    }
    return { x: (mmX / 210.0) * width, y: (mmY / 297.0) * height };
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
    radiusMm = 1.5,
    maxOffsetX = 4,
    maxOffsetY = 4,
  ) => {
    const pt = getPointFromMm(mmX, mmY);
    const ncx = Math.round(pt.x);
    const ncy = Math.round(pt.y);
    const r = Math.max(4, Math.round((radiusMm / 210.0) * width));
    let best = measureCircle(ncx, ncy, r);
    if (best.fillRatio >= 0.72) return best;

    for (let dy = -maxOffsetY; dy <= maxOffsetY; dy += 2) {
      for (let dx = -maxOffsetX; dx <= maxOffsetX; dx += 2) {
        if (dx === 0 && dy === 0) continue;
        const c = measureCircle(ncx + dx, ncy + dy, r);
        if (c.darkScore > best.darkScore) best = c;
      }
    }
    return best;
  };

  // 4. Kode Cabang (4 digit x 10 baris: x = 22.0 + col*5.8, y = 39.0 + d*4.2)
  let kodeCabang = '';
  for (let col = 0; col < 4; col++) {
    const mmX = 22.0 + col * 5.8;
    let bestScore = -Infinity;
    let bestDigit = col === 0 ? '1' : '0';
    for (let digit = 0; digit <= 9; digit++) {
      const mmY = 39.0 + digit * 4.2;
      const res = sampleBubbleMm(mmX, mmY, 1.4, 5, 4);
      if (res.darkScore > bestScore) {
        bestScore = res.darkScore;
        bestDigit = String(digit);
      }
    }
    kodeCabang += bestDigit;
  }

  // 5. ID / NIS Santri (10 digit x 10 baris: x = 52.0 + col*5.8, y = 39.0 + d*4.2)
  let nisLokal = '';
  for (let col = 0; col < 10; col++) {
    const mmX = 52.0 + col * 5.8;
    let bestScore = -Infinity;
    let bestDigit = '0';
    for (let digit = 0; digit <= 9; digit++) {
      const mmY = 39.0 + digit * 4.2;
      const res = sampleBubbleMm(mmX, mmY, 1.4, 5, 4);
      if (res.darkScore > bestScore) {
        bestScore = res.darkScore;
        bestDigit = String(digit);
      }
    }
    nisLokal += bestDigit;
  }

  // 6. Jawaban PG (4 Kolom, Opsi A-D)
  const colStartsMm = [26.0, 71.0, 116.0, 161.0];
  const optSpacingMm = 6.2;
  const rowsPerCol = Math.ceil(TOTAL_SOAL / 4);
  const qStartMm = 102.0;
  const qRowSpacingMm = rowsPerCol <= 15 ? 8.2 : Math.min(8.2, 150 / Math.max(1, rowsPerCol - 1));
  const options = ['A', 'B', 'C', 'D'] as const;

  const jawaban: Record<string, string> = {};
  const ambiguities: number[] = [];
  const multiMarkedQuestions: number[] = [];
  let totalConfidenceSum = 0;

  for (let q = 1; q <= TOTAL_SOAL; q++) {
    const colIdx = Math.min(3, Math.floor((q - 1) / rowsPerCol));
    const rowIdx = (q - 1) % rowsPerCol;
    const startX = colStartsMm[colIdx];
    const cy = qStartMm + rowIdx * qRowSpacingMm;

    const scoredOptions = options.map((opt, oIdx) => {
      const cx = startX + oIdx * optSpacingMm;
      const res = sampleBubbleMm(cx, cy, 1.55, 4, 4);
      return { opt, ratio: res.fillRatio, darkScore: res.darkScore };
    });

    scoredOptions.sort((a, b) => b.darkScore - a.darkScore);
    const top = scoredOptions[0];
    const runnerUp = scoredOptions[1];
    const minOpt = scoredOptions[scoredOptions.length - 1];
    const margin = top.darkScore - runnerUp.darkScore;

    const markedOptions = scoredOptions.filter(
      (o) =>
        (o.ratio >= 0.62 &&
          o.darkScore >= 2.7 &&
          o.darkScore - minOpt.darkScore >= 0.65 &&
          o.ratio - minOpt.ratio >= 0.16) ||
        (o.ratio >= 0.72 && o.darkScore >= 3.2),
    );

    const isFilled =
      markedOptions.length === 1 ||
      (top.ratio >= 0.55 && top.darkScore >= 2.0 && margin >= 0.45) ||
      (top.darkScore >= 2.2 && margin >= 0.55);

    if (markedOptions.length >= 2) {
      jawaban[String(q)] = markedOptions
        .map((o) => o.opt)
        .sort()
        .join(',');
      multiMarkedQuestions.push(q);
      ambiguities.push(q);
      totalConfidenceSum += 0.7;
    } else if (isFilled) {
      jawaban[String(q)] = top.opt;
      if (margin < 0.35 && runnerUp.ratio >= 0.50) {
        ambiguities.push(q);
        totalConfidenceSum += 0.7;
      } else {
        totalConfidenceSum += Math.min(1.0, 0.85 + Math.min(0.15, margin * 0.2));
      }
    } else {
      jawaban[String(q)] = '';
      totalConfidenceSum += 0.9;
    }
  }

  return {
    kodeCabang,
    nisLokal,
    jawaban,
    totalSoal: TOTAL_SOAL,
    confidence: Number((totalConfidenceSum / TOTAL_SOAL).toFixed(2)),
    ambiguities,
    multiMarkedQuestions,
    allMarkersFound,
  };
}

const { buffer, hints } = workerData as { buffer: Buffer; hints?: { totalSoal?: number } };
const rawBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

processTesIqImage(rawBuffer, hints)
  .then((result) => {
    parentPort?.postMessage({ ok: true, result });
  })
  .catch((err: unknown) => {
    parentPort?.postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  });
