/**
 * Reloj del ordenador del DJ en un Worker: los temporizadores de una pestaña en segundo plano se
 * ralentizan (hasta una vez por minuto), los de un Worker no. El hilo principal programa el sonido
 * con el reloj de audio, así que basta con despertarlo cada 250 ms.
 */
let timer: ReturnType<typeof setInterval> | null = null;

self.onmessage = (e: MessageEvent<{ cmd: 'start' | 'stop'; ms?: number }>) => {
  if (timer) clearInterval(timer);
  timer = null;
  if (e.data.cmd === 'start') timer = setInterval(() => self.postMessage(Date.now()), e.data.ms ?? 250);
};
