/** Subida por trozos de 3 MB (límite de Netlify Functions) de vídeos y audios del espectáculo. */
import type { MediaKind, ShowVideo } from '../../../shared/show.ts';
import { adminApi, HttpError } from '../api.ts';

export async function uploadChunked(file: File, kind: MediaKind, onProgress: (pct: number) => void): Promise<ShowVideo> {
  const { video, chunkBytes } = await adminApi.createVideo(file.name, file.size, kind);
  try {
    return await sendChunks(file, video, chunkBytes, onProgress);
  } catch (e) {
    // Una subida fallida no deja un archivo a medias ocupando sitio (cuenta para el límite de 30).
    await adminApi.deleteVideo(video.id).catch(() => undefined);
    throw e;
  }
}

async function sendChunks(file: File, video: ShowVideo, chunkBytes: number, onProgress: (pct: number) => void): Promise<ShowVideo> {
  for (let n = 0; n < video.chunks; n++) {
    const part = file.slice(n * chunkBytes, Math.min(file.size, (n + 1) * chunkBytes));
    let ok = false;
    for (let attempt = 0; attempt < 4 && !ok; attempt++) {
      try {
        await adminApi.putVideoChunk(video.id, n, part);
        ok = true;
      } catch (e) {
        if (attempt === 3 || (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429)) throw e;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    onProgress(Math.round(((n + 1) / video.chunks) * 100));
  }
  return (await adminApi.completeVideo(video.id)).video;
}
