// Espectáculo de Nochevieja para las televisiones: estado en directo (cacheado en la CDN y purgado
// con cada orden del panel), hora del servidor para sincronizar la cuenta atrás y vídeos subidos.
// Límite propio y más amplio: todas las televisiones del local comparten la misma IP pública.
import type { Config } from '@netlify/functions';
import { signageDepsOf } from '../../server/api.ts';
import { createScreenHandler } from '../../server/signage.ts';
import { productionDeps } from '../../server/netlify-deps.ts';

export default async (req: Request) => createScreenHandler(signageDepsOf(productionDeps()))(req);

export const config: Config = {
  path: ['/api/screen/show/*', '/api/screen/time', '/api/screen/video/*'],
  method: ['GET'],
  rateLimit: { windowLimit: 1500, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
