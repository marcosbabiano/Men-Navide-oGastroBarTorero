import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const video = Buffer.concat(Array.from({ length: 11 }, (_, i) =>
  readFileSync(new URL('./gala/video.' + String(i).padStart(2, '0'), import.meta.url))));
if (createHash('sha256').update(video).digest('hex') !== '642402a893a92bb4e2d8682f2ae36f1621349d0a5f58911b8171adcb2bf478d4') {
  throw new Error('El vídeo de precampanadas está incompleto');
}
const dir = new URL('../../public/nochevieja/', import.meta.url);
mkdirSync(dir, { recursive: true });
const out = fileURLToPath(new URL('mascota-gala.mp4', dir));
const tmp = out + '.' + process.pid;
writeFileSync(tmp, video);
renameSync(tmp, out);
