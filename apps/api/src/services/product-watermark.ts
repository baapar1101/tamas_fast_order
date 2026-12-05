import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const python = process.env.PRODUCT_WATERMARK_PYTHON;
const scriptName = 'scripts/remove_product_watermarks.py';
const builtScript = fileURLToPath(new URL(`../../../../../${scriptName}`, import.meta.url));
const script = existsSync(builtScript) ? builtScript : fileURLToPath(new URL(`../../../../${scriptName}`, import.meta.url));
const maxPixels = 30_000_000;
const maxOutputBytes = 9 * 1024 * 1024;

let worker: Promise<unknown> = Promise.resolve();

function runWorker(input: Buffer | null): Promise<Buffer | null> {
  const task = worker.then(() => new Promise<Buffer | null>((resolve, reject) => {
    if (!python) {
      reject(new Error('Product watermark worker is not configured'));
      return;
    }
    const child = spawn(python, [script, input ? '--pipe' : '--self-test'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 15_000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
    });
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutputBytes) child.kill();
      else chunks.push(chunk);
    });
    child.on('error', reject);
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') reject(error);
    });
    child.on('close', (code) => {
      if (code === 3 && input && size === 0) resolve(null);
      else if (code === 0 && (input ? size > 0 && size <= maxOutputBytes : size === 0)) {
        resolve(input ? Buffer.concat(chunks, size) : null);
      } else reject(new Error('Product watermark worker failed'));
    });
    child.stdin.end(input ?? undefined);
  }));
  worker = task.catch(() => undefined);
  return task;
}

export async function checkProductWatermarkWorker(): Promise<void> {
  await runWorker(null);
}

/** Run a cheap color check before the template search. Both use the lower third. */
export async function removeProductWatermark(buffer: Buffer): Promise<Buffer | null> {
  if (!python) return null;
  const image = sharp(buffer, { limitInputPixels: maxPixels }).rotate().toColourspace('srgb');
  const metadata = await image.metadata();
  if ((metadata.pages ?? 1) > 1) return null;
  const { data, info } = await image.clone()
    .resize({ width: 360, height: 360, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let redPixels = 0;
  const bottomThird = Math.floor(info.height * 0.66) * info.width * info.channels;
  for (let i = bottomThird; i < data.length; i += info.channels) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    if (r >= 80 && r - g >= 35 && r - b >= 16 && b >= g - 18) redPixels++;
    if (redPixels >= 5) break;
  }
  if (redPixels < 5) return null;
  const normalized = await image
    .resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 1 })
    .toBuffer();
  return runWorker(normalized);
}
