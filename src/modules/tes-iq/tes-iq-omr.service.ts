import { Injectable, Logger } from '@nestjs/common';
import { Worker } from 'node:worker_threads';

export interface TesIqOmrResult {
  kodeCabang: string;
  nisLokal: string;
  jawaban: Record<string, string>;
  totalSoal: number;
  confidence: number;
  ambiguities: number[];
  multiMarkedQuestions: number[];
  allMarkersFound: boolean;
}

type WorkerResponse =
  | { ok: true; result: TesIqOmrResult }
  | { ok: false; error: string };

@Injectable()
export class TesIqOmrService {
  private readonly logger = new Logger(TesIqOmrService.name);

  async processImage(buffer: Buffer, hints?: { totalSoal?: number }): Promise<TesIqOmrResult> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./tes-iq-omr.worker.js', import.meta.url), {
        workerData: { buffer, hints },
      });

      let settled = false;

      worker.once('message', (msg: WorkerResponse) => {
        settled = true;
        worker.terminate();
        if (msg.ok) {
          resolve(msg.result);
        } else {
          this.logger.error(`Tes IQ OMR worker error: ${msg.error}`);
          reject(new Error(msg.error));
        }
      });

      worker.once('error', (err) => {
        if (settled) return;
        settled = true;
        this.logger.error(`Tes IQ OMR worker crashed: ${err.message}`, err.stack);
        reject(err);
      });

      worker.once('exit', (code) => {
        if (settled) return;
        if (code !== 0) {
          settled = true;
          reject(new Error(`Tes IQ OMR worker exited unexpectedly with code ${code}`));
        }
      });
    });
  }
}
