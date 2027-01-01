# Nochevieja 2026 · Espectáculo en las televisiones

Guía rápida para la noche del 31 de diciembre. Todo se controla desde el ordenador; las televisiones
cambian solas en unos 2 segundos, sin recargar.

## 0. Activar o desactivar el módulo (después de Nochevieja)

En `/admin#/nochevieja`, arriba a la derecha, **«Desactivar módulo»**: se detiene todo (teles y sonido del DJ,
en directo y en prueba) y **las televisiones vuelven solas a su programación habitual** (Programaciones y Escenas),
sin recargarlas. Con el módulo desactivado no se enciende nada de Nochevieja: ni el modo fiesta, ni el piloto
automático, ni el sonido del ordenador del DJ. La configuración se conserva: para volver a usarlo, entra en
Nochevieja y pulsa **«Activar el módulo de Nochevieja»** (las teles siguen con su programación hasta que pulses una
escena).

## 1. Abrir el panel de control

- Entra en **`/admin`** con tu usuario de administrador → menú **Nochevieja**
  (también en *Pantallas → 🎆 Nochevieja*). Dirección directa: `/admin#/nochevieja`.
- Arriba eliges el destino de las órdenes:
  - **EN DIRECTO**: todas las televisiones del local.
  - **MODO PRUEBA**: solo las pantallas abiertas con `/pantalla?canal=prueba` (para ensayar sin tocar las del local).

## 2. Abrir las televisiones

- En cada tele (portátil + HDMI con Chrome): `https://gastrobar-torero-navidad.netlify.app/pantalla`
  - O con los lanzadores `scripts/pantalla/iniciar-pantalla-mac.command` / `iniciar-pantalla-windows.bat`,
    que abren Chrome en modo quiosco con el sonido permitido.
- Pulsa **F** para pantalla completa.
- **Sonido**: por defecto el sonido del espectáculo sale por el **equipo del DJ** y las teles están **en silencio**
  (ver § 9 y [`AUDIO-DJ.md`](AUDIO-DJ.md)). Solo si eliges «Por los altavoces de las teles», haz un clic en cada tele
  para activar su sonido (los navegadores no dejan sonar nada hasta que alguien interactúa; con los lanzadores no hace falta).
- Las televisiones vinculadas (*Pantallas → Televisiones*) informan en el panel de si están conectadas,
  si han recibido la última orden («Al día»), su sonido («Silencio (sonido por el DJ)» en modo DJ) y la precisión de su reloj.
  Las teles sin vincular también siguen el espectáculo, pero no informan de su estado.
- En modo espectáculo la tele no muestra botones, menús ni avisos.

## 3. Escenas

| Escena | Qué muestra |
| --- | --- |
| **A · Presentación de la vaca** | La **foto original** de la vaca (súbela en *A · Presentación* → «Foto original de la vaca») en un marco dorado con revelado de luz, el espacio para el **eslogan corporativo** (vacío = no se muestra) y el texto animado. Sin foto, el marco muestra el logotipo. |
| **Presentación de la mascota** | El **vídeo original de la mascota** (vaca con traje de Papá Noel y jarra de cerveza) a pantalla completa, 16:9. Antes de empezar se ve su primer fotograma; arranca a la hora exacta (reloj del servidor) a la vez que su voz en el equipo del DJ, corrige la deriva cada segundo y al terminar pasa sola a la cuenta atrás (configurable). Archivo: `public/nochevieja/mascota-precampanadas.mp4` (cada tele lo descarga al arrancar). |
| **B · Cuenta atrás** | Reloj dorado HH:MM:SS. En el último minuto, número gigante con anillo; en los últimos 10 s, tic sonoro (solo con sonido en las teles). Al llegar a cero, **¡Las campanadas!** con las 12 uvas (una cada 3 s); el sonido de las campanadas sale por el equipo del DJ (o campana sintetizada en las teles). |
| **C · Puerta del Sol** | La emisión elegida (YouTube, enlace de vídeo o vídeo subido). Si no arranca, se corta o no permite insertarse, pasa sola a la **escena propia**: reloj dorado con la hora de Madrid, bola que baja y uvas. Reintenta la emisión cada 90 s. |
| **D · ¡Feliz Año Nuevo!** | Fuegos artificiales, confeti, luces doradas y el año. Después vuelve **solo** al modo fiesta. |
| **Modo fiesta** | Focos, láseres en abanico, niebla, destellos, ecualizador luminoso y ráfagas de confeti. Pensado para toda la noche (sin destellos rápidos). |

## 4. Botones

- **INICIAR ESPECTÁCULO** → presentación de la vaca (precampanadas).
- **🐂 PRESENTAR MASCOTA** → vídeo de la mascota en las teles + su voz por el equipo del DJ, sincronizados (margen de 3 s).
  Si se pulsa otra escena antes de que termine, la voz de la mascota se funde y deja de sonar.
- **INICIAR CUENTA ATRÁS** → reloj hacia la hora oficial.
- **INICIAR CAMPANADAS** → Puerta del Sol (lanza el vídeo/emisión seleccionado).
- **¡FELIZ AÑO NUEVO!** → celebración inmediata.
- **MODO FIESTA**.
- **DETENER TODO** → las teles vuelven a su programación habitual.
- **Vista previa + ENVIAR A TODAS LAS TELES**: eliges una escena, la ves en la vista previa y la envías.
- **Cuenta atrás**: *Hora oficial (automática)*, *Pausar / Reanudar*, *Reiniciar* e *Inicio manual* (prueba de N segundos).
- **Forzar la escena propia de Nochevieja**: si la emisión falla.
- **CONTROL DE AUDIO** (justo debajo de los botones grandes): «Reproducir locución de bienvenida», «Reproducir
  presentación de la mascota», «Reproducir anuncio de preparación de las uvas», «Reproducir sonido de las campanadas»,
  «Reproducir celebración de Año Nuevo» y «Detener reproducción»; activación del ordenador del DJ, salida de audio,
  tono de prueba, prueba con voz y medidor. Todo en [`AUDIO-DJ.md`](AUDIO-DJ.md).

## 5. Qué pasa solo (aunque se corte internet)

Con la hora configurada (por defecto **1 de enero de 2027, 00:00:00, hora de Madrid**):

1. A las 00:00:00 la cuenta atrás llega a cero → 12 campanadas con uvas. En modo DJ, el ordenador del DJ empieza
   la pista de campanadas unos segundos antes (los cuartos) para que **el primer golpe suene justo a cero**.
2. 36 s después (configurable) → **¡Feliz Año Nuevo!** desde la vaca, la mascota, la cuenta atrás o la Puerta del Sol
   (y, en modo DJ, la pista de celebración a la vez).
   En la Puerta del Sol se suma el *retraso de la emisión* (si el directo va por detrás del reloj).
   En modo DJ, si se cambia de escena con las campanadas o la celebración ya sonando, la pista sigue donde iba
   (no se repite ni salta).
3. 120 s después (configurable) → **modo fiesta**.

Cada televisión calcula esto con su reloj sincronizado con el servidor (varias mediciones; se elige la de
menor latencia), así que todas cambian a la vez aunque se pierda la conexión.
**Piloto automático** (opcional): si nadie ha encendido el espectáculo, las teles entran solas en la
cuenta atrás N minutos antes. «Detener todo» lo desactiva para esa noche.

## 6. Ensayo recomendado (hoy)

1. Abre una pantalla de prueba: `/pantalla?canal=prueba`.
2. En el panel, **MODO PRUEBA** → *Inicio manual* de 20 s → mira las campanadas, la celebración y el modo fiesta.
3. Si usas YouTube, pega el enlace en *C · Puerta del Sol*, guarda y pulsa **INICIAR CAMPANADAS** en modo prueba:
   si el propietario no permite insertarlo, verás la escena propia (eso es lo que pasaría en directo).
4. Vuelve a **EN DIRECTO** para la noche.

## 7. Cómo funciona por dentro (técnico)

- **Sin servicios nuevos ni de pago**: reutiliza Netlify Functions + Netlify Blobs + caché de la CDN, como el resto de pantallas.
- Estado en directo: `signage/show/live/<live|test>` en Blobs. Cada orden se escribe con control de concurrencia,
  incrementa una secuencia y **purga la caché** de la CDN para ese canal.
- Las teles consultan `GET /api/screen/show/<canal>` cada 2 s (respuesta cacheada en la CDN: casi no consume
  funciones) y guardan una copia local para seguir si se cae la red. Reintentos con espera progresiva.
- Hora: `GET /api/screen/time` (sin caché), sincronización al arrancar y cada 5 minutos.
- Ordenador del DJ: consulta el mismo canal cada segundo, programa las pistas con el reloj de audio y envía un
  latido cada 10 s (`POST /api/admin/signage/show/audio-station`). Pistas en `public/nochevieja/audio/` (MP3, −16 LUFS).
- Vídeo de la mascota: archivo estático `public/nochevieja/mascota-precampanadas.mp4` (caché de 1 h), precargado en memoria por cada tele.
- Vídeos y grabaciones de audio subidos: troceados en 3 MB (límite de Netlify Functions) en el store `torero-media`;
  cada tele los descarga completos al arrancar y los reproduce desde memoria. Máximo 250 MB (MP4 H.264 o WebM).
  El canal público de las teles solo publica de cada archivo su id, tipo, tamaño y número de trozos (ni el nombre
  ni quién lo subió). Una subida que falla se borra sola.
- Seguridad: las órdenes exigen sesión de administrador + cabecera anti-CSRF. La CSP permite solo
  `www.youtube.com` / `www.youtube-nocookie.com` como marcos y vídeo `https:` / `blob:`.
- No se ha cambiado ninguna variable de entorno ni credencial. Las reservas, menús y la portada no se han tocado.

## 8. Sonido por el equipo del DJ

- **Sonido en las teles** (*CONTROL DE AUDIO → Coordinación con las teles*): «Por el equipo del DJ (teles en silencio)»
  (por defecto) o «Por los altavoces de las teles» (comportamiento anterior).
- En modo DJ, las teles no suenan nada (ni efectos, ni la emisión de YouTube/vídeo, ni el vídeo de la mascota).
- Un único ordenador conectado por cable a una entrada de línea de la mesa del DJ, con el panel abierto y
  **«Activar este ordenador como salida de sonido del DJ»** pulsado. El DJ conserva su música, micrófonos y volumen general.
- **No damos por hecho que la conexión exista**: hay que montarla y probarla (tono de prueba y voz) antes de la noche.
  Guía completa, cable necesario y plan B: [`AUDIO-DJ.md`](AUDIO-DJ.md).

## 9. Pendiente de vosotros

- **Subir la foto original de la vaca** (*A · Presentación*).
- **Escribir el eslogan corporativo** (el campo está vacío a propósito).
- Elegir la fuente de la Puerta del Sol (por defecto, la escena propia, que no depende de nadie).
