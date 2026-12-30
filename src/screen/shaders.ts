/**
 * Shaders de la cartelería.
 *
 * CLUB (modo fiesta): focos, láseres, niebla, destellos y ecualizador. Todo el cambio de color y
 * brillo es lento o de amplitud moderada: sin destellos ni parpadeos peligrosos (WCAG 2.3.1).
 *
 * AMBIENT: luz cálida en movimiento lento, bokeh y viñeta para las escenas de logotipo.
 */

const COMMON = `
precision highp float;
uniform float uTime;
uniform vec2 uRes;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
`;

export const AMBIENT_FRAG = `${COMMON}
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2;
uniform vec3 uBg;
uniform float uParticles, uQuality, uSnow;

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = uBg;

  // Luz cálida que se desplaza muy despacio.
  float n1 = fbm(p * 1.2 + vec2(t * 0.025, t * 0.015));
  float n2 = fbm(p * 2.1 - vec2(t * 0.02, -t * 0.03) + 4.0);
  vec2 c1 = vec2(aspect * (0.3 + 0.1 * sin(t * 0.07)), 0.62 + 0.08 * cos(t * 0.05));
  vec2 c2 = vec2(aspect * (0.72 + 0.08 * cos(t * 0.06)), 0.38 + 0.1 * sin(t * 0.04));
  col += uC0 * exp(-length(p - c1) * 2.2) * (0.55 + 0.45 * n1) * 0.7;
  col += uC1 * exp(-length(p - c2) * 2.4) * (0.55 + 0.45 * n2) * 0.6;
  col += uC2 * exp(-length((p - vec2(0.5 * aspect, 0.5)) * vec2(0.9, 1.3)) * 2.8) * 0.45;

  // Bokeh (luces desenfocadas).
  if (uParticles > 0.01){
    for (int l = 0; l < 3; l++){
      float fl = float(l);
      if (uQuality < 0.5 && l > 1) break;
      float scale = 5.0 + fl * 3.0;
      vec2 g = p * scale + vec2(t * 0.03 * (fl + 1.0), -t * (0.02 + 0.03 * uSnow) * (fl + 1.0));
      vec2 id = floor(g);
      vec2 f = fract(g) - 0.5;
      float h = hash(id + fl * 13.0);
      if (h < 0.22 * uParticles){
        vec2 o = vec2(hash(id + 1.3), hash(id + 2.9)) - 0.5;
        float r = length(f - o * 0.5);
        float size = 0.12 + 0.18 * hash(id + 7.7);
        float disc = smoothstep(size, size * 0.7, r) * (0.25 + 0.1 * fl);
        float ring = smoothstep(size, size * 0.92, r) - smoothstep(size * 0.92, size * 0.84, r);
        vec3 bc = h < 0.07 * uParticles ? uC1 : uC0;
        col += bc * (disc * 0.6 + ring * 0.12) * (0.7 + 0.3 * sin(t * 0.5 + h * 20.0));
      }
    }
  }
  float vig = smoothstep(1.2, 0.3, length((uv - 0.5) * vec2(1.2, 1.0)));
  col *= mix(0.45, 1.0, vig);
  col = 1.0 - exp(-col * 1.4);
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * CLUB: modo fiesta premium. Haces volumétricos desde el techo y el suelo, láseres finos en abanico
 * que entran y salen con fundidos lentos, niebla de color, destellos y ecualizador luminoso.
 * El «latido» solo modula la intensidad ±12 % y a < 2,5 Hz (sin estroboscopios: WCAG 2.3.1).
 */
export const CLUB_FRAG = `${COMMON}
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3;
uniform float uCount, uBeams, uSpeed, uIntensity, uMotion, uHaze, uParticles, uLogoY, uQuality, uLasers, uEq, uBpm;
uniform vec3 uBg;

vec3 palette(float k){
  k = mod(k, uCount);
  float i = floor(k), f = smoothstep(0.0, 1.0, fract(k));
  vec3 a = i < 0.5 ? uC0 : i < 1.5 ? uC1 : i < 2.5 ? uC2 : uC3;
  float j = mod(i + 1.0, uCount);
  vec3 b = j < 0.5 ? uC0 : j < 1.5 ? uC1 : j < 2.5 ? uC2 : uC3;
  return mix(a, b, f);
}

float beamAt(vec2 p, vec2 origin, float ang, float spread){
  vec2 dir = vec2(sin(ang), -cos(ang));
  vec2 v = p - origin;
  float along = dot(v, dir);
  float perp = abs(v.x * dir.y - v.y * dir.x);
  float width = 0.01 + along * spread;
  float core = smoothstep(width, width * 0.1, perp);
  float soft = smoothstep(width * 3.0, 0.0, perp) * 0.16;
  return (core + soft) * exp(-along * 0.85) * step(0.0, along);
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime * uSpeed;
  float beat = uTime * uBpm / 60.0;
  float pulse = exp(-fract(beat) * 4.0);
  float swell = 0.88 + 0.12 * pulse;
  vec3 col = uBg;

  // Niebla de color que se desplaza despacio.
  float fog = fbm(p * 1.4 + vec2(t * 0.05, -t * 0.03));
  float fog2 = fbm(p * 2.8 - vec2(t * 0.03, t * 0.02) + 3.0);
  float haze = mix(0.3, 1.0, fog) * mix(0.6, 1.0, fog2);
  col += palette(fog * 2.0 + uTime * 0.02) * fog * fog * 0.12 * (0.5 + uHaze);

  // Haces desde el techo.
  vec3 light = vec3(0.0);
  for (int i = 0; i < 12; i++){
    float fi = float(i);
    if (fi >= uBeams) break;
    float x = (fi + 0.5) / uBeams * aspect;
    float base = (x / aspect - 0.5) * -0.8;
    float sweep = uMotion * (0.6 * sin(t * (0.33 + 0.06 * fi) + fi * 1.9) + 0.25 * sin(t * 0.19 + fi * 2.7));
    float b = beamAt(p, vec2(x, 1.06), base + sweep, 0.1 + 0.02 * mod(fi, 3.0));
    light += palette(fi * 0.8 + uTime * 0.05 * uSpeed) * b * (0.55 + 0.45 * haze * (0.4 + uHaze));
  }
  // Dos haces cruzados desde el suelo.
  if (uQuality > 0.5){
    for (int i = 0; i < 2; i++){
      float fi = float(i);
      float sx = fi < 0.5 ? 0.06 * aspect : 0.94 * aspect;
      float ang = (fi < 0.5 ? -1.0 : 1.0) * (2.55 + 0.25 * sin(t * 0.27 + fi * 2.0)) ;
      vec2 dir = vec2(sin(ang), -cos(ang));
      vec2 v = p - vec2(sx, -0.05);
      float along = dot(v, dir);
      float perp = abs(v.x * dir.y - v.y * dir.x);
      float w = 0.01 + along * 0.07;
      float bb = smoothstep(w, w * 0.1, perp) * exp(-along * 1.1) * step(0.0, along);
      light += palette(fi * 1.7 + 1.0 + uTime * 0.03) * bb * 0.55 * haze;
    }
  }
  light *= uIntensity * swell;

  // Láseres en abanico: aparecen y desaparecen con fundidos de varios segundos.
  vec3 laser = vec3(0.0);
  if (uLasers > 0.01){
    float show = smoothstep(0.15, 0.6, 0.5 + 0.5 * sin(uTime * 0.21)) * uLasers;
    vec2 src = vec2(0.5 * aspect, 1.03);
    float fan = 0.35 + 0.45 * (0.5 + 0.5 * sin(uTime * 0.17));
    for (int i = 0; i < 14; i++){
      float fi = float(i);
      float k = fi / 13.0 - 0.5;
      float ang = k * fan * 2.2 + 0.18 * sin(uTime * 0.5 * uSpeed + fi * 0.3);
      vec2 dir = vec2(sin(ang), -cos(ang));
      vec2 v = p - src;
      float along = dot(v, dir);
      float perp = abs(v.x * dir.y - v.y * dir.x);
      float line = smoothstep(0.0028, 0.0, perp) + exp(-perp * 160.0) * 0.35;
      laser += palette(1.0 + fi * 0.15 + uTime * 0.04) * line * step(0.0, along) * exp(-along * 0.55);
    }
    laser *= show * 0.9 * (0.9 + 0.1 * pulse) * mix(0.7, 1.0, haze);
  }

  // Ecualizador luminoso (sin micrófono: ritmo simulado y suave).
  vec3 eq = vec3(0.0);
  if (uEq > 0.5){
    float n = 56.0;
    float i = floor(uv.x * n);
    float fx = fract(uv.x * n);
    float center = 1.0 - pow(abs(i / n - 0.5) * 2.0, 2.0) * 0.55;
    float lvl = pow(noise(vec2(i * 0.37, uTime * 1.6 * uSpeed)), 1.4) * (0.55 + 0.45 * pulse) * center;
    float h = 0.025 + 0.17 * lvl;
    float bar = step(0.14, fx) * step(fx, 0.86);
    float y = uv.y - 0.02;
    float fill = bar * step(0.0, y) * step(y, h);
    float seg = step(0.3, fract(y * 120.0));
    float top = bar * exp(-abs(y - h) * 260.0) * 0.6;
    vec3 ec = mix(palette(i * 0.04 + uTime * 0.03), vec3(1.0, 0.93, 0.8), smoothstep(0.0, 0.18, y));
    eq = ec * (fill * seg * 0.55 + top);
    // Reflejo en el suelo.
    float ry = 0.02 - uv.y;
    eq += ec * bar * step(0.0, ry) * step(ry, h * 0.6) * 0.12;
  }

  // Resplandor detrás del logotipo.
  vec2 center = vec2(0.5 * aspect, 0.5 + uLogoY);
  float d = length((p - center) * vec2(0.8, 1.2));
  vec3 glow = palette(uTime * 0.03) * exp(-d * 3.0) * 0.5 * uIntensity * (0.9 + 0.1 * pulse);

  // Destellos y polvo iluminado.
  vec3 dust = vec3(0.0);
  if (uParticles > 0.01){
    for (int l = 0; l < 3; l++){
      float fl = float(l);
      if (uQuality < 0.5 && l > 0) break;
      vec2 g = p * (12.0 + fl * 9.0) + vec2(fl * 7.1, t * (0.22 + fl * 0.08));
      vec2 id = floor(g);
      vec2 f = fract(g) - 0.5;
      float h = hash(id + fl);
      if (h < uParticles * 0.45){
        vec2 o = vec2(hash(id + 3.1), hash(id + 5.7)) - 0.5;
        vec2 q = f - o * 0.6;
        float r = length(q);
        float tw = 0.5 + 0.5 * sin(uTime * (0.7 + h * 1.3) + h * 40.0);
        float star = smoothstep(0.07, 0.0, r) + (smoothstep(0.012, 0.0, abs(q.x)) + smoothstep(0.012, 0.0, abs(q.y))) * smoothstep(0.3, 0.0, r) * 0.35 * tw;
        dust += palette(h * 3.0) * star * tw * (0.35 + 0.5 * length(light));
      }
    }
  }

  col += light * mix(0.6, 1.0, haze) + laser + eq + glow + dust;
  col += uBg * haze * uHaze * 0.5;
  float vig = smoothstep(1.3, 0.35, length((uv - 0.5) * vec2(1.25, 1.0)));
  col *= mix(0.4, 1.0, vig);
  col = 1.0 - exp(-col * 1.4);
  col = pow(col, vec3(1.2));
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * GALA: fondo de gala para el espectáculo de Nochevieja. Rayos de luz dorada desde arriba,
 * foco sobre el protagonista, bokeh y destellos. uReveal (0 – 1) permite una entrada progresiva.
 */
export const GALA_FRAG = `${COMMON}
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uBg;
uniform float uReveal, uRays, uQuality, uFocusX, uFocusY, uBokeh;

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec3 col = uBg;

  float n = fbm(p * 1.3 + vec2(t * 0.02, -t * 0.015));
  col += mix(uC2, uC0, n) * n * n * 0.09;

  // Rayos desde lo alto.
  vec2 o = vec2(uFocusX * aspect, 1.25);
  vec2 d = p - o;
  float ang = atan(d.x, -d.y);
  float r = length(d);
  float rays = pow(0.5 + 0.5 * sin(ang * 13.0 + t * 0.12 + sin(ang * 3.0 + t * 0.08) * 2.0), 6.0);
  rays += 0.6 * pow(0.5 + 0.5 * sin(ang * 21.0 - t * 0.09), 10.0);
  rays *= smoothstep(0.95, 0.05, abs(ang)) * exp(-r * 0.75) * uRays;
  col += mix(uC0, uC1, 0.3) * rays * 0.3 * uReveal;

  // Foco sobre el protagonista.
  vec2 f = vec2(uFocusX * aspect, uFocusY);
  col += uC1 * exp(-length((p - f) * vec2(1.0, 1.35)) * 2.6) * 0.26 * uReveal;
  col += uC0 * exp(-length((p - f) * vec2(0.7, 1.0)) * 1.6) * 0.12 * uReveal;

  // Bokeh dorado.
  if (uBokeh > 0.01){
    for (int l = 0; l < 3; l++){
      float fl = float(l);
      if (uQuality < 0.5 && l > 1) break;
      float scale = 4.5 + fl * 3.0;
      vec2 g = p * scale + vec2(t * 0.025 * (fl + 1.0), -t * 0.035 * (fl + 1.0));
      vec2 id = floor(g);
      vec2 q = fract(g) - 0.5;
      float h = hash(id + fl * 13.0);
      if (h < 0.24 * uBokeh){
        vec2 oo = vec2(hash(id + 1.3), hash(id + 2.9)) - 0.5;
        float rr = length(q - oo * 0.5);
        float size = 0.1 + 0.18 * hash(id + 7.7);
        float disc = smoothstep(size, size * 0.65, rr) * (0.22 + 0.1 * fl);
        float ring = smoothstep(size, size * 0.9, rr) - smoothstep(size * 0.9, size * 0.8, rr);
        vec3 bc = h < 0.06 * uBokeh ? uC2 : uC0;
        col += bc * (disc * 0.36 + ring * 0.12) * (0.7 + 0.3 * sin(t * 0.6 + h * 20.0));
      }
    }
  }
  // Destellos en cruz.
  vec2 g2 = p * 22.0 + vec2(0.0, -t * 0.05);
  vec2 id2 = floor(g2);
  vec2 q2 = fract(g2) - 0.5;
  float h2 = hash(id2 + 9.0);
  if (h2 < 0.05){
    float tw = pow(0.5 + 0.5 * sin(t * (1.0 + h2 * 9.0) + h2 * 70.0), 8.0);
    float star = smoothstep(0.05, 0.0, length(q2)) + (smoothstep(0.01, 0.0, abs(q2.x)) + smoothstep(0.01, 0.0, abs(q2.y))) * smoothstep(0.45, 0.0, length(q2)) * 0.5;
    col += uC1 * star * tw * 0.8;
  }
  float vig = smoothstep(1.25, 0.3, length((uv - 0.5) * vec2(1.2, 1.0)));
  col *= mix(0.25, 1.0, vig);
  col = 1.0 - exp(-col * 1.45);
  col = pow(col, vec3(1.18));
  gl_FragColor = vec4(col, 1.0);
}
`;
