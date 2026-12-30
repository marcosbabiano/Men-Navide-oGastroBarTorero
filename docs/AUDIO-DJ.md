# Nochevieja 2026 · Sonido por el equipo del DJ (CONTROL DE AUDIO)

El sonido principal de las precampanadas **sale por el equipo de sonido profesional del DJ**, no por los
altavoces de las televisiones. Un ordenador del local reproduce las pistas preparadas y las envía por un
**cable** a una entrada de la mesa de mezclas del DJ. Las teles muestran el vídeo de la mascota y el resto de
escenas **en silencio**, sincronizadas con ese sonido.

> **Importante: no damos por hecho que esa conexión exista.** Hay que montarla y probarla antes de la noche
> (ver § 2, § 4 y § 6). Hasta que no se haga la prueba con el DJ, no sabemos si funciona.

## 1. Cómo viaja el sonido

```
Panel /admin#/nochevieja  ──orden──▶  servidor  ──▶  teles (vídeo, EN SILENCIO)
        │                                  │
        │                                  └──▶  ordenador del DJ (este panel, activado como «salida de sonido»)
        │                                              │ salida de audio (minijack 3,5 mm o interfaz USB)
        │                                              ▼ cable
        │                                        mesa del DJ · canal estéreo de LÍNEA / CD
        │                                              ▼
        └──────────────────────────────────────  equipo de sonido (PA) del local
```

- Cada botón «Reproducir …» se programa con un **margen** (3 s por defecto): las teles y el ordenador del DJ
  reciben la orden y empiezan **a la vez** con el reloj del servidor.
- Las teles en modo «Por el equipo del DJ (teles en silencio)» **no suenan nada**: ni el tic de la cuenta atrás,
  ni la campana sintetizada, ni los fuegos, ni la emisión de YouTube / vídeo de la Puerta del Sol, ni el vídeo de
  la mascota. En el panel, cada tele vinculada aparece como «Silencio (sonido por el DJ)».
- **El DJ conserva el control**: el panel no toca la mesa. El DJ maneja el fader y la ecualización de nuestro
  canal, el master, su música y sus micrófonos. Nosotros solo le mandamos una señal de línea.

## 2. Lo que hace falta físicamente

| Necesidad | Recomendación |
| --- | --- |
| Ordenador | Un portátil con Chrome actualizado, cargador enchufado. Puede ser el mismo del panel. |
| Salida de audio | **Interfaz de audio USB «class compliant»** (funciona sin controladores; señal más limpia y deja libre el minijack de auriculares). Si no hay, el **minijack de auriculares** del portátil. |
| Cable (opción A) | **Minijack 3,5 mm estéreo → 2 RCA** (rojo/blanco) a un **canal estéreo libre de LÍNEA o CD** de la mesa. |
| Cable (opción B) | **Minijack 3,5 mm estéreo → 2 jack 6,35 mm mono (TS)** si la mesa tiene entradas de línea en jack. |
| Si hay zumbido | **Aislador de masa** (ground loop isolator) entre el ordenador y la mesa. El zumbido suele aparecer con el portátil enchufado al cargador. |
| Tirada larga o mesa solo con entradas de micrófono | **Caja de inyección (DI) estéreo** y **cable XLR** hasta la mesa. |

Evitar siempre:

- **Nunca la entrada PHONO** (es para tocadiscos: amplifica muchísimo y ecualiza; sonaría distorsionado y con riesgo para los altavoces).
- **Entradas de micrófono sin atenuador (PAD)**: saturan. Si no hay otra, usar la DI.
- **Bluetooth**: retrasos variables, cortes y reconexiones. No sirve para sincronizar con las teles.
- **HDMI**: si el ordenador está conectado a una tele o proyector por HDMI, el sistema puede mandar el sonido
  por HDMI. Elige en el panel la salida del minijack o de la interfaz USB (o ponla como predeterminada del sistema).

## 3. Preparar el ordenador

1. **Sonidos del sistema y notificaciones desactivados**; modo **«No molestar» / «Concentración»** activado
   (un aviso de correo se oiría por todo el local).
2. **Mejoras de audio desactivadas** (Windows: *Propiedades del dispositivo → Mejoras de audio: desactivadas*; sin ecualizadores ni «sonido espacial»).
3. **Volumen del sistema fijo al ~100 %** (no tocarlo en toda la noche). El volumen lo ajusta el DJ en la mesa.
4. **Ajuste general del panel en 0 dB** (*CONTROL DE AUDIO → Ajuste general de este ordenador*).
5. **Sin suspensión ni salvapantallas**, **cargador enchufado**.
6. **Chrome** con `/admin#/nochevieja` abierto → **CONTROL DE AUDIO** → **«Activar este ordenador como salida de sonido del DJ»**.
   El recuadro se pone **verde** y la pastilla «Este ordenador» dice «Salida de sonido del DJ».
   Deja la pestaña abierta (mejor en primer plano) toda la noche.
7. **Salida de audio**: elige el minijack o la interfaz USB. Si los nombres no aparecen, pulsa
   **«Mostrar nombres de las salidas»**: Chrome solo enseña los nombres si la página tiene permiso de micrófono;
   se pide y se cierra al instante (no se graba ni se envía nada). Si el navegador no permite elegir la salida,
   pon la correcta como predeterminada en la configuración de sonido del sistema.
8. Comprueba que **solo hay un ordenador activado**: si hay dos, el panel avisa en rojo (el sonido se duplicaría).
9. Si se recarga la página, aparece el botón grande **«Pulsa para reactivar el sonido»**: los navegadores necesitan un clic para volver a sonar.

## 4. Ajuste de nivel con el DJ

1. Con el canal de la mesa a cero (fader abajo), pulsa **Tono de prueba → Ambos** (1 kHz a **−18 dBFS**, 1,5 s).
   Comprueba también **Izquierda** y **Derecha** (que no estén cruzados).
2. El DJ ajusta la **ganancia (gain/trim) del canal** hasta que su medidor marque su **referencia (0 / marca de nivel nominal)** con el tono.
3. Pulsa **«Probar con voz de la mascota (solo en este ordenador)»**: suena la locución de la mascota solo aquí (no cambia
   las teles). El DJ sube el fader hasta el volumen que quiera en la sala.
4. Todas las pistas están **normalizadas a −16 LUFS** (pico real ≤ −1 dBTP), así que suenan parecidas de volumen y
   no hace falta retocar entre pistas. El panel tiene además un limitador de seguridad a −1 dBFS.
5. El medidor del panel muestra los picos de salida (dBFS) de este ordenador.

## 5. Las pistas

| Botón | Pista | Duración aprox. | Texto |
| --- | --- | --- | --- |
| Reproducir locución de bienvenida | `/nochevieja/audio/bienvenida.mp3` | 16 s | «Muy buenas noches y bienvenidos a la Nochevieja de GastroBar Torero. Gracias por despedir el año con nosotros. Poneos cómodos y disfrutad de la noche, porque esto no ha hecho más que empezar.» |
| Reproducir presentación de la mascota | `/nochevieja/audio/mascota.mp3` | 18 s | «¡Muy buenas noches a todos! ¡En GastroBar Torero ya lo tenemos todo preparado! Preparad vuestras uvas, porque estamos a punto de vivir unas precampanadas inolvidables. ¡Que comience la fiesta!» (siempre con el vídeo de la mascota en las teles) |
| Reproducir anuncio de preparación de las uvas | `/nochevieja/audio/uvas.mp3` | 20 s | «Atención, por favor. Faltan muy pocos minutos para las campanadas. Id preparando vuestras doce uvas y estad atentos a las pantallas. Primero sonarán los cuartos y, después, las doce campanadas: una uva por cada campanada.» |
| Reproducir sonido de las campanadas | `/nochevieja/audio/campanadas.mp3` | 51 s | Sin voz: los cuartos (≈ 12 s) y las 12 campanadas, una cada 3 s. |
| Reproducir celebración de Año Nuevo | `/nochevieja/audio/celebracion.mp3` | 21 s | «¡Feliz Año Nuevo! ¡Feliz dos mil veintisiete a todos desde GastroBar Torero!» con fanfarria y fuegos. |
| Detener reproducción | — | — | Fundido de 0,3 s. También corta las automáticas que estén sonando. |

Las duraciones exactas se ven en cada botón (salen de `shared/show-assets.ts`, generado con los archivos reales).

- **«y cambiar las teles a …»** (bienvenida → presentación de la vaca, uvas → cuenta atrás, celebración →
  «¡Feliz Año Nuevo!»): si está marcado, las teles cambian de escena **a la vez** que empieza el sonido.
- **PRESENTAR MASCOTA** (botón grande) y «Reproducir presentación de la mascota» hacen lo mismo: vídeo en las
  teles (en silencio) + voz por el DJ, con el mismo instante de inicio. Al terminar, las teles pasan solas a la cuenta atrás.
  Si antes de que termine se pulsa otra escena (cuenta atrás, fiesta, celebración…), la voz de la mascota se funde
  (0,3 s); las campanadas y la celebración automáticas no se tocan.
- Al pulsar un «Reproducir …» con otra pista sonando, la anterior **sigue hasta que empieza la nueva** (pasado el
  margen) y entonces se funde en 0,3 s: no hay hueco de silencio.

### Automáticas (aunque nadie pulse nada)

- **Campanadas automáticas a medianoche**: con el espectáculo encendido y la cuenta atrás en marcha, la pista
  empieza de forma que **el primer golpe coincide con el cero** de la cuenta atrás (los cuartos suenan antes).
  Si la cuenta atrás se pausa o se detiene, se anulan. También funciona con la cuenta atrás manual de prueba
  (ideal para ensayar).
- **Celebración automática** a la hora de «¡Feliz Año Nuevo!» (36 s tras la primera campanada).
- Si se lanza a mano la misma pista con menos de 60 s de diferencia, la automática no suena (no se duplica).
- Si se cambia de escena con las campanadas o la celebración **ya sonando** (p. ej. a la Puerta del Sol, que tiene
  retraso, o de vuelta a la cuenta atrás), la pista sigue donde iba: no se repite ni salta. Lo que aún no ha
  empezado sí se ajusta a la escena nueva (la celebración, al retraso de la emisión).
- Solo en el modo «Por el equipo del DJ». Se desactivan en *Coordinación con las teles*.

### Sustituir una pista por una grabación profesional

*CONTROL DE AUDIO → Coordinación con las teles → Pistas → «Sustituir por una grabación propia»* (MP3, WAV, M4A u
OGG, máx. 60 MB) → **Guardar ajustes de sonido**. El ordenador del DJ la descarga sola. «Volver a la pista
incluida» deshace el cambio. Cada pista tiene además su **ganancia** (−12 a +6 dB). Recomendado: grabaciones
normalizadas a −16 LUFS; para las campanadas, que el primer golpe esté a los mismos segundos del inicio que la
pista incluida.

- **La voz de la mascota no se sustituye desde el panel**: va sincronizada con el movimiento de la boca del vídeo.
  Cambiarla obliga a volver a generar el vídeo (ver `scripts/mascota/README.md`).
- M4A: vale cualquier archivo MP4 de audio (AAC); si no se puede reproducir, el ordenador del DJ avisa y usa la pista incluida.
- Al guardar, la grabación propia que se ha sustituido (o quitado con «Volver a la pista incluida») se **borra sola**.
- **Grabaciones subidas** (debajo de las pistas): lista de todas las grabaciones con su uso y un botón **Borrar**
  (no deja borrar una que use alguna pista). Cuentan para el límite de 30 archivos subidos (vídeos + audios).
  Una subida que falla se borra sola.

## 6. Ensayo (hoy)

1. Montar el cable/interfaz con el DJ y hacer § 4 (tono, izquierda/derecha, voz).
2. Abrir una tele de prueba: `/pantalla?canal=prueba`.
3. En el panel, **MODO PRUEBA** (el ordenador del DJ sigue el canal elegido en el panel).
4. **PRESENTAR MASCOTA**: comprobar que el vídeo de la tele y la voz por la mesa van a la par y que la tele no suena.
5. Probar cada botón «Reproducir …» y **Detener reproducción**.
6. *Cuenta atrás → Inicio manual* de 30 s: a los ~18 s empiezan los cuartos y a cero, la primera campanada
   (con las uvas en la tele); después, la celebración.
7. Volver a **EN DIRECTO** para la noche. Lo ensayado en MODO PRUEBA no impide que las mismas pistas suenen
   después EN DIRECTO (cada canal lleva su propia cuenta).

> En el ordenador del DJ, cambiar entre **EN DIRECTO** y **MODO PRUEBA** cambia también lo que suena por la mesa.
> Si está sonando algo (o va a sonar en menos de un minuto), el panel pide confirmación antes de cortarlo.

## 7. En la noche

- El ordenador del DJ con el panel abierto, **activado (verde)** y en **EN DIRECTO**.
- Comprobar la pastilla «Salida del DJ»: un solo ordenador.
- Lanzar bienvenida, mascota y uvas cuando toque. Las campanadas y la celebración suenan solas.
- Si algo suena mal: **Detener reproducción**. El DJ siempre puede bajar nuestro canal.

## 8. Plan B

- Las pistas son archivos MP3 normales: `https://gastrobar-torero-navidad.netlify.app/nochevieja/audio/bienvenida.mp3`,
  `mascota.mp3`, `uvas.mp3`, `campanadas.mp3`, `celebracion.mp3`. Se pueden **copiar a un USB** y dárselas al DJ
  para que las lance él desde su equipo.
- Si falla internet, el ordenador del DJ sigue con lo último recibido: las campanadas y la celebración automáticas suenan igual.

## 9. Puerta del Sol y sonido

En modo DJ, las teles **no reproducen el sonido de la emisión** de la Puerta del Sol (YouTube o vídeo). Las
campanadas que se oyen son nuestra pista, que suena a la **hora oficial + el «retraso de la emisión»**
configurado en *C · Puerta del Sol* (así coinciden con la imagen de la emisión si va retrasada).

Alternativas, con sus inconvenientes:

- **Modo «Por los altavoces de las teles»**: se oye la emisión real, pero por los altavoces de las teles (no por
  el equipo del DJ) y sin pistas automáticas del DJ.
- **El DJ pone la radio/TV en directo por su cuenta** (y se desactivan las campanadas automáticas): sonido real
  de la Puerta del Sol, pero su retraso no lo controlamos.

## 10. Detalles técnicos

- El ordenador del DJ consulta `GET /api/screen/show/<canal>` cada segundo (como las teles, cacheado en la CDN) y
  decide cada 250 ms qué debe sonar (`shared/audio-plan.ts`). Las pistas se programan con el reloj de audio
  (Web Audio) en el instante exacto, compensando la latencia de salida; si se conecta tarde, entra en su punto.
- No programa nada hasta haber medido el reloj del servidor (al activar o reactivar). Si una pista se desajusta más
  de 200 ms respecto a la hora del servidor (reloj corregido, audio del sistema en pausa y reanudado…), se recoloca
  en su punto exacto con un fundido corto. Una pista que ya suena llega siempre hasta su final.
- Cadena: pista → ganancia de la pista → ajuste general → limitador (−1 dBFS) → medidor → salida elegida
  (`AudioContext.setSinkId` o, si no existe, un `<audio>` oculto con `setSinkId`).
- Latido cada 10 s: `POST /api/admin/signage/show/audio-station` (sesión de administrador + anti-CSRF); el panel
  lista los ordenadores activos y avisa si hay más de uno.
- Las grabaciones propias se suben troceadas igual que los vídeos (`kind: "audio"`; se comprueba la firma del archivo).
- La cabecera `Permissions-Policy` de `/admin` permite el micrófono **solo para mostrar los nombres de las salidas**
  (el resto del sitio sigue sin permiso). Sin servicios ni dependencias de pago; no se ha cambiado ninguna variable
  de entorno ni credencial.
