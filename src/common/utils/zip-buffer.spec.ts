/** Run: npx tsx --test src/common/utils/zip-buffer.spec.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createZipBuffer } from './zip-buffer.js';

describe('zip-buffer', () => {
  it('menghasilkan arsip ZIP valid yang dapat dibaca dan berisi file sesuai input', () => {
    const zip = createZipBuffer([
      { name: 'folder/halo.txt', data: Buffer.from('Assalamualaikum Dunia', 'utf8') },
      { name: 'angka.bin', data: Buffer.from([1, 2, 3, 4, 5]) },
    ]);

    assert.equal(zip.subarray(0, 4).toString('binary'), 'PK\x03\x04');

    const tmpFile = path.join(os.tmpdir(), `test-zip-${Date.now()}.zip`);
    fs.writeFileSync(tmpFile, zip);
    try {
      const out = execFileSync(
        'python3',
        [
          '-c',
          `import zipfile, sys; z = zipfile.ZipFile(sys.argv[1]); print(z.testzip()); print(z.namelist()); print(z.read('folder/halo.txt').decode())`,
          tmpFile,
        ],
        { encoding: 'utf8' },
      );
      const lines = out.trim().split('\n');
      assert.equal(lines[0], 'None');
      assert.ok(lines[1].includes('folder/halo.txt'));
      assert.ok(lines[1].includes('angka.bin'));
      assert.equal(lines[2], 'Assalamualaikum Dunia');
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });
});
