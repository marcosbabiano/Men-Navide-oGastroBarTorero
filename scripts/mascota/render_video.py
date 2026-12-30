#!/usr/bin/env python3
"""Vídeo de presentación de la mascota de GastroBar Torero (1920×1080, 30 fps).

Anima la ILUSTRACIÓN ORIGINAL de la mascota sin redibujarla: solo se aplican
deformaciones suaves y locales sobre sus propios píxeles (técnica de «recortable»
2.5D), de modo que el rostro, las proporciones, el traje, el gorro con el logotipo,
los cascabeles y la jarra se conservan exactamente.

  · Parpadeo: el párpado es la propia piel de la ilustración desplazada sobre el ojo.
  · Boca: el labio inferior y la barbilla originales bajan; el hueco se rellena con el
    interior oscuro de la boca (del mismo tono que la comisura original).
  · Lip-sync: la apertura sigue la envolvente de la voz (pista de voz sola, 48 kHz).
  · Cabeza: balanceo y asentimientos leves con la barba deformándose de forma natural.
  · Brindis: la jarra sube y se inclina ligeramente en «¡Que comience la fiesta!».
  · Cascabeles y pompón: péndulos con inercia.

Uso:
  python3 scripts/mascota/render_video.py \
      --image ruta/ilustracion.png \
      --voice scripts/mascota/build/mascota-voz.wav \
      --mix scripts/mascota/build/mascota-mix.wav \
      --timeline scripts/mascota/build/mascota-timeline.json \
      --out public/nochevieja/mascota-precampanadas.mp4

  --frames 0,90,300  → solo guarda esos fotogramas en PNG (para revisar).

La geometría (ojos, boca, jarra…) está medida sobre la ilustración entregada por
GastroBar Torero (1320×2868 con bandas negras de captura). Si se cambia la imagen,
hay que volver a medir las coordenadas de la sección GEOMETRÍA.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1920, 1080, 30
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# ------------------------------------------------------------------ GEOMETRÍA
# Coordenadas en píxeles de la ilustración original una vez quitadas las bandas negras.
CROP_Y0, CROP_Y1 = 200, 1650          # filas del personaje que entran en plano
OUT_X = 179                           # posición horizontal del personaje en el fotograma
S = H / (CROP_Y1 - CROP_Y0)           # escala ilustración → vídeo

HEAD_PIVOT = (700.0, 1150.0)
HEAD_FULL_Y, HEAD_ZERO_Y = 1060.0, 1470.0   # la barba se curva entre estas filas
ARM_POLY = [(150, 925), (482, 925), (482, 1432), (338, 1432), (338, 1700), (0, 1700), (0, 1040), (150, 1040)]
ARM_PIVOT = (150.0, 1300.0)
ARM_FULL_Y, ARM_ZERO_Y = 1460.0, 1690.0
EYES = [dict(cx=551.0, cy=735.0, rx=36.0, ry=35.0), dict(cx=852.0, cy=731.0, rx=35.0, ry=34.0)]
LID_BAND = 17.0                       # piel sobre el ojo que forma el párpado
MOUTH = dict(x0=611.0, x1=806.0, top=1002.0, bot=1012.0, cx=708.0)
JAW_MAX = 13.0                        # apertura máxima de la mandíbula (px de la ilustración)
JAW_FULL_Y, JAW_ZERO_Y = 1048.0, 1135.0
SMILE_CORNERS = [(600.0, 986.0), (816.0, 984.0)]
BELLS = [dict(px=405.0, py=788.0, cx=392.0, cy=858.0, rx=62.0, ry=70.0),
         dict(px=1002.0, py=772.0, cx=1000.0, cy=836.0, rx=62.0, ry=74.0)]
POMPOM = dict(px=1138.0, py=850.0, cx=1166.0, cy=962.0, rx=125.0, ry=118.0)
BEER = [(228, 1112), (462, 1112), (462, 1395), (228, 1395)]

GOLD = np.array([0.95, 0.78, 0.47], np.float32)
GOLD_DEEP = np.array([0.78, 0.55, 0.26], np.float32)


# ------------------------------------------------------------------ utilidades
def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def ease(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def ease_out(t):
    t = min(max(t, 0.0), 1.0)
    return 1 - (1 - t) ** 3


def find_font(name):
    path = os.path.join(ROOT, 'public', 'fonts', name)
    cache = os.path.join(ROOT, '.cache', 'fonts')
    os.makedirs(cache, exist_ok=True)
    out = os.path.join(cache, name.replace('.woff2', '.ttf'))
    if not os.path.exists(out):
        from fontTools.ttLib import TTFont
        f = TTFont(path)
        f.flavor = None
        f.save(out)
    return out


# ------------------------------------------------------------------ carga y capas
def load_illustration(path):
    bgr = cv2.imread(path, cv2.IMREAD_COLOR)
    if bgr is None:
        sys.exit(f'No se puede leer {path}')
    rows = bgr.mean(axis=(1, 2))
    top = 0
    while top < len(rows) and rows[top] < 10:
        top += 1
    bot = len(rows) - 1
    while bot > top and rows[bot] < 10:
        bot -= 1
    bgr = bgr[top:bot + 1]
    mn = bgr.min(axis=2).astype(np.int32)
    mx = bgr.max(axis=2).astype(np.int32)
    whiteish = ((mn > 232) & (mx - mn < 14)).astype(np.uint8)
    n, lab = cv2.connectedComponents(whiteish, connectivity=4)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    bg = np.isin(lab, list(border))
    alpha = (~bg).astype(np.uint8) * 255
    # Borde: se recorta 1 px del halo blanco del fondo y se suaviza.
    alpha = cv2.erode(alpha, np.ones((3, 3), np.uint8), iterations=1)
    alpha = cv2.GaussianBlur(alpha.astype(np.float32) / 255.0, (0, 0), 0.7)
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    return rgb, alpha


def poly_mask(shape, pts):
    m = np.zeros(shape, np.uint8)
    cv2.fillPoly(m, [np.array(pts, np.int32)], 1)
    return m.astype(bool)


def build_layers(rgb, alpha):
    h, w = alpha.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    luma = rgb[..., 0] * .3 + rgb[..., 1] * .59 + rgb[..., 2] * .11
    solid = alpha > 0.5

    # Brazo con la jarra: polígono ajustado al borde exterior del vidrio (fila a fila).
    arm = poly_mask(alpha.shape, ARM_POLY)
    edge = np.full(h, 482, np.int32)
    for y in range(925, 1433):
        d = np.where(luma[y, 440:505] < 0.33)[0]
        if len(d):
            edge[y] = 440 + d.max() + 2
    from scipy.ndimage import median_filter
    edge[925:1433] = median_filter(edge[925:1433], size=7)
    for y in range(925, 1433):
        arm[y, min(edge[y], 505):] = False
    arm &= alpha > 0.02

    # Cabeza: gorro, cuernos, orejas, cascabeles, cara y barba (sin el traje rojo ni el brazo).
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    red = (r > 0.35) & (r > g * 1.55) & (r > b * 1.45)
    robe = red & (yy > 1080)
    robe = cv2.dilate(robe.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
    head = (alpha > 0.02) & ~arm & ((yy < 1080) | ((yy < 1500) & (xx > 430) & (xx < 1075) & ~robe))
    head = cv2.morphologyEx(head.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)).astype(bool)

    # Fondo de la capa base: lo que queda detrás de la cabeza y del brazo.
    base_rgb = rgb.copy()
    base_a = alpha.copy()
    non_head = solid & ~head & ~arm
    dist = cv2.distanceTransform((~non_head).astype(np.uint8), cv2.DIST_L2, 5)
    dist_arm = cv2.distanceTransform((~arm).astype(np.uint8), cv2.DIST_L2, 5)
    dist_bg = cv2.distanceTransform((alpha > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
    # Detrás de la cabeza se conserva solo la «costura» con el cuerpo y, junto a la jarra,
    # el interior de la barba; nunca su contorno contra el fondo (evita duplicados al girar).
    keep = (dist <= 14) | ((dist_arm <= 16) & (dist_bg > 10))
    base_a[head & ~keep] = 0.0
    # Detrás de la jarra (junto al traje y la barba) se clona la textura vecina para que,
    # al levantar la jarra, aparezca terciopelo/barba y no un «fantasma» del vaso.
    fill = arm & (yy > 1250) & (xx > 280)
    strip = arm & (xx > 425) & (yy <= 1250) & (yy > 925)
    hole = (fill | strip).astype(np.uint8)
    src8 = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    painted = cv2.inpaint(src8, cv2.dilate(hole, np.ones((5, 5), np.uint8)), 12, cv2.INPAINT_NS).astype(np.float32) / 255.0
    # Grano de terciopelo para que el relleno no quede liso.
    noise = cv2.GaussianBlur(np.random.default_rng(1).standard_normal((h, w)).astype(np.float32), (0, 0), 1.2)[..., None] * 0.025
    sel = (fill | strip)
    base_rgb[sel] = np.clip(painted[sel] * (1 + noise[sel]), 0, 1)
    base_a[sel] = 1.0
    rest = arm & ~fill & ~strip
    base_a[rest & (dist > 10)] = 0.0

    def premul(c, a):
        return np.dstack([c * a[..., None], a])

    head_a = alpha * cv2.GaussianBlur(head.astype(np.float32), (0, 0), 0.6)
    arm_a = alpha * cv2.GaussianBlur(arm.astype(np.float32), (0, 0), 0.6)
    return premul(base_rgb, base_a), premul(rgb, head_a), premul(rgb, arm_a), head, arm


# ------------------------------------------------------------------ deformaciones
class Rig:
    """Trabaja ya a la escala del vídeo (más rápido y una sola interpolación)."""

    def __init__(self, base, head, arm):
        crop = slice(CROP_Y0, CROP_Y1)
        size = (int(round(base.shape[1] * S)), H)

        def scale(img):
            return cv2.resize(img[crop], size, interpolation=cv2.INTER_AREA).astype(np.float32)

        self.base, self.head, self.arm = scale(base), scale(head), scale(arm)
        self.h, self.w = self.base.shape[:2]
        yy, xx = np.mgrid[0:self.h, 0:self.w].astype(np.float32)
        self.xx, self.yy = xx, yy

        def P(x, y):
            return x * S, (y - CROP_Y0) * S

        self.P = P
        # Pesos de la cabeza (1 en la cabeza, 0 al final de la barba) y del brazo.
        _, hy0 = P(0, HEAD_FULL_Y)
        _, hy1 = P(0, HEAD_ZERO_Y)
        self.w_head = 1.0 - smoothstep(hy0, hy1, yy)
        _, ay0 = P(0, ARM_FULL_Y)
        _, ay1 = P(0, ARM_ZERO_Y)
        self.w_arm = (1.0 - smoothstep(ay0, ay1, yy)) * (1.0 - smoothstep(P(520, 0)[0], P(620, 0)[0], xx))
        # Boca.
        m = MOUTH
        self.m = {k: (v * S if k in ('x0', 'x1', 'cx') else (v - CROP_Y0) * S) for k, v in m.items()}
        mx0, mx1 = self.m['x0'], self.m['x1']
        span = (mx1 - mx0) / 2
        u = np.clip(np.abs(xx - (mx0 + mx1) / 2) / span, 0, 1.2)
        self.mouth_wx = np.clip(1 - u ** 2.2, 0, 1)
        jy0 = (JAW_FULL_Y - CROP_Y0) * S
        jy1 = (JAW_ZERO_Y - CROP_Y0) * S
        top = self.m['bot'] - 1.0
        self.w_jaw = np.where(yy >= top, 1.0 - smoothstep(jy0, jy1, yy), 0.0) * np.clip(1 - np.clip(np.abs(xx - (mx0 + mx1) / 2) / (span * 1.18), 0, 1) ** 2.0, 0, 1)
        # Interior de la boca (textura procedural del mismo tono que la comisura original).
        self.bubbles = np.random.default_rng(7).random((26, 3))

    # --- mapa inverso por punto fijo: s = p − w(s)·d(s)
    def _inverse(self, disp_fn, iters=3):
        sx, sy = self.xx.copy(), self.yy.copy()
        for _ in range(iters):
            dx, dy = disp_fn(sx, sy)
            sx = (self.xx - dx).astype(np.float32)
            sy = (self.yy - dy).astype(np.float32)
        return sx, sy

    @staticmethod
    def _rigid(cx, cy, ang_deg, tx, ty):
        a = math.radians(ang_deg)
        ca, sa = math.cos(a), math.sin(a)

        def f(x, y):
            rx, ry = x - cx, y - cy
            return (ca * rx - sa * ry + cx + tx) - x, (sa * rx + ca * ry + cy + ty) - y

        return f

    def _sample_weight(self, wmap, sx, sy):
        return cv2.remap(wmap, sx, sy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    # --- subdeformaciones de la cabeza (en su propio espacio, antes de girarla)
    def head_local(self, st):
        img = self.head
        P = self.P
        dxs = np.zeros_like(self.xx)
        dys = np.zeros_like(self.yy)
        # Mandíbula: el labio inferior y la barbilla bajan.
        dys += st['jaw'] * JAW_MAX * S * self.w_jaw
        # Comisuras: sonrisa.
        for (cx, cy) in SMILE_CORNERS:
            px, py = P(cx, cy)
            r2 = ((self.xx - px) ** 2 + (self.yy - py) ** 2) / (26 * S) ** 2
            k = np.exp(-r2) * st['smile']
            dys -= k * 3.2 * S
            dxs += k * (1.4 * S) * (1 if cx > MOUTH['cx'] else -1)
        # Cascabeles y pompón: rotación alrededor de su punto de suspensión.
        for b, ang in ((BELLS[0], st['bell_l']), (BELLS[1], st['bell_r']), (POMPOM, st['pompom'])):
            px, py = P(b['px'], b['py'])
            cx, cy = P(b['cx'], b['cy'])
            rx, ry = b['rx'] * S, b['ry'] * S
            wgt = 1 - smoothstep(0.75, 1.15, np.sqrt(((self.xx - cx) / rx) ** 2 + ((self.yy - cy) / ry) ** 2))
            wgt *= smoothstep(py - 6 * S, py + 14 * S, self.yy)
            f = self._rigid(px, py, ang, 0, 0)
            ddx, ddy = f(self.xx, self.yy)
            dxs += ddx * wgt
            dys += ddy * wgt
        dxs, dys = dxs.astype(np.float32), dys.astype(np.float32)
        sx, sy = self.xx - dxs, self.yy - dys
        for _ in range(2):  # refinamiento del punto fijo
            ddx = cv2.remap(dxs, sx, sy, cv2.INTER_LINEAR)
            ddy = cv2.remap(dys, sx, sy, cv2.INTER_LINEAR)
            sx, sy = self.xx - ddx, self.yy - ddy
        # Parpadeo: la piel de encima del ojo baja como párpado.
        lash = np.zeros(self.xx.shape, np.float32)
        for e in EYES:
            c = st['blink']
            if c <= 0.01:
                continue
            ex, ey = P(e['cx'], e['cy'])
            rx, ry = e['rx'] * S, e['ry'] * S
            u = (self.xx - ex) / rx
            inside_x = np.abs(u) < 1
            half = ry * np.sqrt(np.clip(1 - u ** 2, 0, 1))
            ytop = ey - half
            ybot = ey + half * 0.92
            ylid = ytop + c * (ybot - ytop)
            band = LID_BAND * S
            zone = inside_x & (self.yy >= ytop - band) & (self.yy < ylid)
            src_y = (ytop - band) + (self.yy - (ytop - band)) * band / np.maximum(ylid - ytop + band, 1e-3)
            sy = np.where(zone, src_y, sy)
            lw = 1.6 * S + 0.6
            lash = np.maximum(lash, np.where(inside_x & (half > 2), np.exp(-((self.yy - ylid) / lw) ** 2) * c * np.clip(half / (6 * S), 0, 1), 0))
        out = cv2.remap(img, sx.astype(np.float32), sy.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        if lash.max() > 0:
            lc = np.array([0.13, 0.08, 0.06], np.float32)
            a = (lash * 0.92)[..., None] * (out[..., 3:4] > 0.5)
            out[..., :3] = out[..., :3] * (1 - a) + lc * a * out[..., 3:4]
        # Interior de la boca en el hueco que deja la mandíbula.
        if st['jaw'] > 0.02:
            self._mouth_interior(out, st['jaw'])
        return out

    def _mouth_interior(self, out, jaw):
        m = self.m
        open_px = jaw * JAW_MAX * S
        x0, x1 = int(m['x0']) - 2, int(m['x1']) + 3
        y0, y1 = int(m['top']) - 2, int(m['bot'] + open_px) + 4
        sub = out[y0:y1, x0:x1]
        yy = self.yy[y0:y1, x0:x1]
        wx = self.mouth_wx[y0:y1, x0:x1]
        top = m['top'] + 0.6 * S * (1 - wx)
        bottom = m['bot'] + open_px * wx
        inner = np.clip((yy - top + 0.7) / 1.4, 0, 1) * np.clip((bottom - yy + 0.7) / 1.4, 0, 1) * np.clip(wx * 3, 0, 1)
        t = np.clip((yy - top) / np.maximum(bottom - top, 1), 0, 1)
        col = np.stack([0.06 + 0.20 * t ** 1.6, 0.02 + 0.05 * t ** 1.6, 0.02 + 0.045 * t ** 1.6], -1).astype(np.float32)
        # Lengua: un tono rosado tenue abajo en el centro cuando la boca está abierta.
        tongue = np.exp(-((self.xx[y0:y1, x0:x1] - m['cx']) / (40 * S)) ** 2) * np.clip((t - 0.55) / 0.45, 0, 1) * min(jaw * 1.4, 1)
        col = col * (1 - tongue[..., None] * 0.6) + np.array([0.42, 0.17, 0.15], np.float32) * tongue[..., None] * 0.6
        a = inner[..., None] * (sub[..., 3:4] > 0.5)
        sub[..., :3] = sub[..., :3] * (1 - a) + col * a

    def head_global(self, img, st):
        px, py = self.P(*HEAD_PIVOT)
        f = self._rigid(px, py, st['head_ang'], st['head_dx'], st['head_dy'])
        wmap = self.w_head.astype(np.float32)

        def disp(sx, sy):
            dx, dy = f(sx, sy)
            k = self._sample_weight(wmap, sx, sy)
            return dx * k, dy * k

        sx, sy = self._inverse(disp)
        return cv2.remap(img, sx, sy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    def arm_frame(self, st, t):
        img = self.arm.copy()
        # Burbujas que suben dentro de la cerveza (en la capa del brazo: se mueven con la jarra).
        (bx0, by0), (bx1, _), (_, by1) = (self.P(*BEER[0]), self.P(*BEER[1]), self.P(*BEER[2]))
        y0i, y1i, x0i, x1i = int(by0), int(by1) + 1, int(bx0), int(bx1) + 1
        bm = np.zeros((y1i - y0i, x1i - x0i), np.float32)
        for i, (rx, ry, rs) in enumerate(self.bubbles):
            speed = 26 + rs * 30
            y = by1 - ((ry * (by1 - by0) + t * speed) % (by1 - by0))
            x = bx0 + 8 + rx * (bx1 - bx0 - 16) + math.sin(t * 2 + i) * 1.5
            r = 0.9 + rs * 1.3
            cv2.circle(bm, (int((x - x0i) * 4), int((y - y0i) * 4)), int(r * 4), 1.0, -1, cv2.LINE_AA, 2)
        sub = img[y0i:y1i, x0i:x1i]
        k = (bm * 0.5)[..., None] * (sub[..., 3:4] > 0.9)
        sub[..., :3] = sub[..., :3] * (1 - k) + np.array([1.0, 0.96, 0.8], np.float32) * k * sub[..., 3:4]
        px, py = self.P(*ARM_PIVOT)
        f = self._rigid(px, py, st['arm_ang'], st['arm_dx'], st['arm_dy'])
        wmap = self.w_arm.astype(np.float32)

        def disp(sx, sy):
            dx, dy = f(sx, sy)
            k = self._sample_weight(wmap, sx, sy)
            return dx * k, dy * k

        sx, sy = self._inverse(disp)
        return cv2.remap(img, sx, sy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    def character(self, st, t):
        head = self.head_global(self.head_local(st), st)
        arm = self.arm_frame(st, t)
        out = self.base.copy()
        for layer in (head, arm):
            a = layer[..., 3:4]
            out = layer + out * (1 - a)
        return out


# ------------------------------------------------------------------ actuación
def voice_envelope(path, n_frames):
    import soundfile as sf
    y, sr = sf.read(path, dtype='float32', always_2d=True)
    y = y.mean(axis=1)
    # Banda de la voz (quita graves y sibilantes para que la boca siga las vocales).
    from scipy.signal import butter, sosfiltfilt
    sos = butter(4, [180, 3200], btype='band', fs=sr, output='sos')
    yb = sosfiltfilt(sos, y)
    hop = sr // FPS
    yb = np.concatenate([yb, np.zeros(max(0, n_frames * hop - len(yb) + hop), np.float32)])
    env = np.array([np.sqrt(np.mean(yb[i * hop:(i + 1) * hop] ** 2) + 1e-12) for i in range(n_frames)], np.float32)
    db = 20 * np.log10(env + 1e-9)
    ref = np.percentile(db[db > db.max() - 40], 92) if np.any(db > db.max() - 40) else db.max()
    open_ = np.clip((db - (ref - 26)) / 26, 0, 1) ** 1.25
    # Ataque rápido, caída algo más lenta; la boca se adelanta un fotograma al sonido.
    sm = np.zeros_like(open_)
    v = 0.0
    for i, o in enumerate(open_):
        v += (o - v) * (0.75 if o > v else 0.45)
        sm[i] = v
    sm = np.concatenate([sm[1:], sm[-1:]])
    return sm


def performance(n, tl, env):
    """Curvas de animación deterministas para cada fotograma."""
    t = np.arange(n) / FPS
    ms = t * 1000
    sent = tl.get('sentences', [])
    speaking = np.zeros(n, bool)
    for s in sent:
        speaking |= (ms >= s['startMs'] - 60) & (ms <= s['endMs'] + 60)
    toast = tl.get('toastMs', sent[-1]['startMs'] if sent else n / FPS * 600) / 1000
    hit = tl.get('hitMs', (sent[-1]['endMs'] if sent else toast * 1000 + 1500)) / 1000
    reveal = max(tl.get('voiceStartMs', 1800) / 1000, 1.2)
    # Énfasis: picos de la envolvente → asentimientos suaves.
    d = np.maximum(np.diff(env, prepend=0), 0)
    emph = np.zeros(n)
    v = 0.0
    target = 0.0
    for i in range(n):
        target = max(target * 0.88, min(d[i] * 3.2, 1.0))
        v += (target - v) * 0.22          # sin saltos: el gesto entra y sale con suavidad
        emph[i] = v
    st = []
    rng = np.random.default_rng(11)
    blinks = []
    tb = reveal + 0.9
    while tb < n / FPS:
        blinks.append(tb)
        tb += 2.6 + rng.random() * 2.2
    for i in range(n):
        ti = t[i]
        idle = 0.55 * math.sin(2 * math.pi * 0.21 * ti) + 0.3 * math.sin(2 * math.pi * 0.47 * ti + 1.3)
        head_ang = idle + 1.1 * emph[i] * math.sin(2 * math.pi * ti / 3.4)
        head_dy = 2.2 * emph[i] * S + 0.9 * math.sin(2 * math.pi * 0.26 * ti) * S
        head_dx = 2.0 * math.sin(2 * math.pi * 0.13 * ti + 0.4) * S
        # Parpadeo: 70 ms cerrando, 40 ms cerrado, 120 ms abriendo.
        blink = 0.0
        for b in blinks:
            u = ti - b
            if 0 <= u < 0.07:
                blink = max(blink, u / 0.07)
            elif 0.07 <= u < 0.11:
                blink = 1.0
            elif 0.11 <= u < 0.23:
                blink = max(blink, 1 - (u - 0.11) / 0.12)
        # Brindis: sube la jarra al empezar la última frase y la mantiene alzada.
        lift = ease((ti - (toast - 0.25)) / 0.7)
        bounce = 0.0
        if ti > hit - 0.05:
            u = ti - (hit - 0.05)
            bounce = math.exp(-u * 3.2) * math.sin(u * 2 * math.pi * 2.2)
        talk_gesture = 0.6 * math.sin(2 * math.pi * 0.33 * ti + 0.8) * (1 if speaking[i] else 0.35)
        arm_ang = -3.2 * lift + 0.9 * bounce + talk_gesture * 0.5
        arm_dy = (-20 * lift - 4 * bounce + 1.2 * math.sin(2 * math.pi * 0.26 * ti)) * S
        arm_dx = (4 * lift) * S
        # Sonrisa: más amplia en las pausas y en el brindis.
        smile = 0.35 + 0.45 * (0 if speaking[i] else 1) + 0.5 * lift
        smile = min(smile, 1.0)
        jaw = float(env[i]) if speaking[i] else float(env[i]) * 0.3
        head_dy, head_dx, head_ang = float(head_dy), float(head_dx), float(head_ang)
        # Inercia de cascabeles y pompón respecto al movimiento de la cabeza.
        lag = max(i - 5, 0)
        dang = head_ang - (0.55 * math.sin(2 * math.pi * 0.21 * t[lag]) + 0.3 * math.sin(2 * math.pi * 0.47 * t[lag] + 1.3))
        bell = 2.4 * math.sin(2 * math.pi * 0.9 * ti) + 4.0 * dang
        st.append(dict(jaw=jaw, smile=smile, blink=blink, head_ang=head_ang, head_dx=head_dx, head_dy=head_dy,
                       arm_ang=arm_ang, arm_dx=arm_dx, arm_dy=arm_dy, bell_l=bell, bell_r=-bell * 0.9 + 0.8 * math.sin(2 * math.pi * 0.7 * ti + 1),
                       pompom=1.6 * math.sin(2 * math.pi * 0.36 * ti + 0.5) + 2.0 * dang, lift=lift, reveal=reveal))
    return st, toast, hit, reveal


# ------------------------------------------------------------------ escenario
class Stage:
    def __init__(self, alpha_out, seed=3):
        rng = np.random.default_rng(seed)
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        self.yy, self.xx = yy, xx
        cx, cy = OUT_X + 520, 470
        r = np.sqrt(((xx - cx) / 1150) ** 2 + ((yy - cy) / 820) ** 2)
        base = np.clip(1 - r, 0, 1) ** 1.6
        self.bg = (np.array([0.010, 0.007, 0.005], np.float32) + base[..., None] * np.array([0.11, 0.075, 0.035], np.float32))
        # Cono de luz desde arriba y haces volumétricos (se giran lentamente).
        cone = np.exp(-((xx - cx) / (220 + yy * 0.55)) ** 2) * np.clip(1 - yy / 1250, 0, 1)
        self.cone = cone.astype(np.float32)
        lw, lh = W // 2, H // 2
        self.ray_src = (cx / 2, -40.0)
        rays = np.zeros((lh, lw), np.float32)
        for k in range(15):
            ang = -58 + k * 8.2 + rng.random() * 3
            wdt = 3 + rng.random() * 7
            a = math.radians(ang)
            p0 = (int(self.ray_src[0]), int(self.ray_src[1]))
            p1 = (int(p0[0] + math.sin(a) * 1400), int(p0[1] + math.cos(a) * 1400))
            cv2.line(rays, p0, p1, 0.25 + rng.random() * 0.5, int(wdt), cv2.LINE_AA)
        fall = np.clip(1 - np.mgrid[0:lh, 0:lw][0].astype(np.float32) / (lh * 1.15), 0, 1)
        self.rays = cv2.GaussianBlur(rays, (0, 0), 7) * fall
        # Bokeh (detrás) y chispas.
        self.bokeh = [dict(x=rng.random() * W, y=rng.random() * H, r=12 + rng.random() ** 2 * 46, a=0.05 + rng.random() * 0.16,
                           vx=(rng.random() - .5) * 9, vy=-6 - rng.random() * 14, ph=rng.random() * 6.28,
                           col=GOLD if rng.random() < .75 else np.array([0.75, 0.22, 0.18], np.float32)) for _ in range(46)]
        self.spark = [dict(x=rng.random() * W, y=rng.random() * H, s=0.6 + rng.random() * 1.4, ph=rng.random() * 6.28, f=0.4 + rng.random() * 0.9) for _ in range(70)]
        # Halo dorado detrás del personaje y luz de contorno.
        a = alpha_out
        self.halo = cv2.GaussianBlur(a, (0, 0), 55)
        er = cv2.erode(a, np.ones((5, 5), np.uint8))
        self.rim = np.clip(a - er, 0, 1) * np.clip(1 - yy / 950, 0, 1)
        self.vign = (np.clip(1 - (((xx - W / 2) / (W * 0.72)) ** 2 + ((yy - H / 2) / (H * 0.78)) ** 2), 0, 1) ** 0.6)[..., None].astype(np.float32)
        self.bottom = (1 - smoothstep(H - 230, H - 10, yy) * 0.92)[..., None].astype(np.float32)

    def background(self, t, intensity):
        img = self.bg.copy()
        rot = cv2.getRotationMatrix2D(self.ray_src, 5 * math.sin(t * 0.25), 1.0)
        rays = cv2.warpAffine(self.rays, rot, (W // 2, H // 2), borderValue=0)
        rays = cv2.resize(rays, (W, H), interpolation=cv2.INTER_LINEAR)
        light = (self.cone * 0.30 + rays * 0.22 * (0.85 + 0.15 * math.sin(t * 1.3))) * intensity
        img += light[..., None] * np.array([0.95, 0.74, 0.40], np.float32)
        for b in self.bokeh:
            x = (b['x'] + b['vx'] * t) % (W + 120) - 60
            y = (b['y'] + b['vy'] * t) % (H + 120) - 60
            a = b['a'] * (0.7 + 0.3 * math.sin(t * 0.8 + b['ph'])) * intensity
            self._disc(img, x, y, b['r'], b['col'], a)
        return img

    @staticmethod
    def _disc(img, x, y, r, col, a):
        x0, y0, x1, y1 = int(x - r - 2), int(y - r - 2), int(x + r + 3), int(y + r + 3)
        if x1 <= 0 or y1 <= 0 or x0 >= W or y0 >= H:
            return
        xs, ys = max(x0, 0), max(y0, 0)
        xe, ye = min(x1, W), min(y1, H)
        gy, gx = np.mgrid[ys:ye, xs:xe].astype(np.float32)
        d = np.sqrt((gx - x) ** 2 + (gy - y) ** 2) / r
        m = (1 - smoothstep(0.86, 1.0, d)) * (0.55 + 0.45 * smoothstep(0.55, 0.95, d))
        img[ys:ye, xs:xe] += (m * a)[..., None] * col

    def sparkles(self, img, t, intensity):
        over = np.zeros_like(img)
        for s in self.spark:
            tw = max(0.0, math.sin(t * s['f'] * 2 + s['ph'])) ** 6
            if tw < 0.05:
                continue
            x, y = int(s['x']), int((s['y'] - t * 8) % H)
            L = int(4 + 10 * s['s'] * tw)
            c = tuple(float(v) for v in (GOLD * 0.9 * tw * intensity))
            cv2.line(over, (x - L, y), (x + L, y), c, 1, cv2.LINE_AA)
            cv2.line(over, (x, y - L), (x, y + L), c, 1, cv2.LINE_AA)
        img += over


class Captions:
    def __init__(self, tl):
        self.serif = find_font('fraunces-latin-opsz-normal.woff2')
        self.serif_i = find_font('fraunces-latin-opsz-italic.woff2')
        self.sans = find_font('manrope-latin-wght-normal.woff2')
        self.sent = tl.get('sentences', [])
        self.left, self.right = 1238, 1840
        self.cache = {}
        self.eyebrow = self._eyebrow('NOCHEVIEJA 2026')
        self.logo = self._logo()

    def _font(self, path, size, wght=None):
        f = ImageFont.truetype(path, size)
        try:
            axes = f.get_variation_axes()
            vals = []
            for ax in axes:
                nm = ax.get('name', b'')
                nm = nm.decode() if isinstance(nm, bytes) else str(nm)
                if 'eight' in nm and wght:
                    vals.append(wght)
                elif 'ptical' in nm:
                    vals.append(min(max(size, ax['minimum']), ax['maximum']))
                else:
                    vals.append(ax.get('default', ax['minimum']))
            f.set_variation_by_axes(vals)
        except Exception:
            pass
        return f

    def _text_sprite(self, text, font, color_top, color_bot=None, track=0):
        bbox = font.getbbox(text)
        asc, desc = font.getmetrics()
        w = int(bbox[2] - bbox[0] + 12 + track * len(text))
        h = asc + desc + 12
        m = Image.new('L', (w, h), 0)
        d = ImageDraw.Draw(m)
        if track:
            x = 4
            for ch in text:
                d.text((x - bbox[0], 6), ch, font=font, fill=255)
                x += font.getlength(ch) + track
        else:
            d.text((4 - bbox[0], 6), text, font=font, fill=255)
        a = np.asarray(m, np.float32) / 255
        g = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
        c0 = np.array(color_top, np.float32)
        c1 = np.array(color_bot if color_bot is not None else color_top, np.float32)
        col = c0 * (1 - g) + c1 * g
        return np.dstack([np.broadcast_to(col, (h, w, 3)) * a[..., None], a]).astype(np.float32), 6

    def _eyebrow(self, text):
        spr, _ = self._text_sprite(text, self._font(self.sans, 26, 600), GOLD, GOLD_DEEP, track=9)
        return spr

    def _logo(self):
        small, _ = self._text_sprite('GASTROBAR', self._font(self.sans, 30, 500), (0.93, 0.88, 0.8), track=12)
        big, _ = self._text_sprite('Torero', self._font(self.serif_i, 150, 420), (1.0, 0.93, 0.74), (0.80, 0.58, 0.28))
        w = max(small.shape[1], big.shape[1])
        hgt = small.shape[0] + big.shape[0] + 8
        out = np.zeros((hgt, w, 4), np.float32)
        out[:small.shape[0], (w - small.shape[1]) // 2:(w - small.shape[1]) // 2 + small.shape[1]] = small
        y = small.shape[0] + 4
        region = out[y:y + big.shape[0], (w - big.shape[1]) // 2:(w - big.shape[1]) // 2 + big.shape[1]]
        region[:] = big + region * (1 - big[..., 3:4])
        return out

    def _layout(self, idx):
        if idx in self.cache:
            return self.cache[idx]
        s = self.sent[idx]
        last = idx == len(self.sent) - 1
        size = 74 if last else 62
        font = self._font(self.serif_i if last else self.serif, size, 360 if not last else 420)
        words = s['text'].split()
        lines, cur, width = [], [], 0
        maxw = self.right - self.left
        space = font.getlength(' ')
        for wd in words:
            wl = font.getlength(wd)
            if cur and width + space + wl > maxw:
                lines.append(cur)
                cur, width = [], 0
            cur.append(wd)
            width += (space if len(cur) > 1 else 0) + wl
        if cur:
            lines.append(cur)
        line_h = int(size * 1.22)
        total_chars = sum(len(w) + 1 for w in words)
        items, acc = [], 0
        y = 0
        for ln in lines:
            x = 0
            for wd in ln:
                if last:
                    spr, _ = self._text_sprite(wd, font, (1.0, 0.95, 0.78), (0.86, 0.62, 0.30))
                else:
                    spr, _ = self._text_sprite(wd, font, (0.99, 0.96, 0.90), (0.93, 0.86, 0.74))
                frac = acc / total_chars
                items.append(dict(spr=spr, x=x, y=y, frac=frac))
                acc += len(wd) + 1
                x += font.getlength(wd) + space
            y += line_h
        res = dict(items=items, height=y, last=last)
        self.cache[idx] = res
        return res

    @staticmethod
    def _blit(img, spr, x, y, alpha):
        h, w = spr.shape[:2]
        x, y = int(round(x)), int(round(y))
        if alpha <= 0.002 or x >= W or y >= H:
            return
        x0, y0 = max(x, 0), max(y, 0)
        x1, y1 = min(x + w, W), min(y + h, H)
        s = spr[y0 - y:y1 - y, x0 - x:x1 - x]
        a = s[..., 3:4] * alpha
        img[y0:y1, x0:x1] = s[..., :3] * alpha + img[y0:y1, x0:x1] * (1 - a)

    def draw(self, img, t, hit, end):
        ms = t * 1000
        # Antetítulo.
        a = ease((t - 1.0) / 0.9) * (1 - ease((t - hit - 0.2) / 0.6))
        if a > 0:
            ew = self.eyebrow.shape[1]
            x = self.left
            self._blit(img, self.eyebrow, x, 250, a)
            y = 250 + self.eyebrow.shape[0] // 2
            cv2.line(img, (x + ew + 14, y), (x + ew + 14 + int(120 * a), y), tuple(float(v) * 0.7 * a for v in GOLD), 2, cv2.LINE_AA)
        # Frase actual (palabra a palabra).
        for idx, s in enumerate(self.sent):
            s0, s1 = s['startMs'], s['endMs']
            nxt = self.sent[idx + 1]['startMs'] if idx + 1 < len(self.sent) else hit * 1000 + 400
            if ms < s0 - 150 or ms > nxt + 250:
                continue
            lay = self._layout(idx)
            fade_out = 1 - ease((ms - (nxt - 380)) / 300)
            if lay['last']:
                fade_out = 1 - ease((ms - (hit * 1000 + 250)) / 500)
            top = max(316, 550 - lay['height'] / 2) if lay['height'] > 525 else 550 - lay['height'] / 2
            for it in lay['items']:
                appear = s0 - 60 + it['frac'] * (s1 - s0)
                u = ease((ms - appear) / 260)
                if u <= 0:
                    continue
                self._blit(img, it['spr'], self.left + it['x'], top + it['y'] + (1 - u) * 16, u * fade_out)
        # Logotipo final tras el brindis.
        la = ease((t - hit - 0.35) / 0.9)
        if la > 0:
            lw, lh = self.logo.shape[1], self.logo.shape[0]
            x = (self.left + self.right) / 2 - lw / 2
            y = 540 - lh / 2 + (1 - la) * 14
            self._blit(img, self.logo, x, y, la)
            yl = int(y + lh + 18)
            half = int(110 * la)
            cxm = int((self.left + self.right) / 2)
            cv2.line(img, (cxm - half, yl), (cxm + half, yl), tuple(float(v) * 0.8 * la for v in GOLD), 2, cv2.LINE_AA)


# ------------------------------------------------------------------ montaje
def render(args):
    rgb, alpha = load_illustration(args.image)
    base, head, arm, _, _ = build_layers(rgb, alpha)
    rig = Rig(base, head, arm)
    tl = json.load(open(args.timeline)) if args.timeline else {}
    dur = tl.get('durationMs') or 18000
    n = int(math.ceil(dur / 1000 * FPS))
    env = voice_envelope(args.voice, n) if args.voice else np.zeros(n, np.float32)
    st, toast, hit, reveal = performance(n, tl, env)
    # Silueta en el fotograma (para el halo y la luz de contorno).
    a_out = np.zeros((H, W), np.float32)
    ch_w = rig.w
    a_out[:, OUT_X:OUT_X + ch_w] = rig.base[..., 3] + rig.head[..., 3] * (1 - rig.base[..., 3])
    a_out[:, OUT_X:OUT_X + ch_w] = np.maximum(a_out[:, OUT_X:OUT_X + ch_w], rig.arm[..., 3])
    stage = Stage(a_out)
    caps = Captions(tl)
    frames = None
    if args.frames:
        frames = [int(x) for x in args.frames.split(',')]
    proc = None
    if frames is None:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-']
        if args.mix:
            cmd += ['-i', args.mix, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-shortest']
        cmd += ['-c:v', 'libx264', '-preset', 'slow', '-crf', str(args.crf), '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1',
                '-g', str(FPS), '-movflags', '+faststart', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', args.out]
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    todo = frames if frames is not None else range(n)
    rng = np.random.default_rng(5)
    for i in todo:
        t = i / FPS
        s = st[min(i, n - 1)]
        rv = ease_out((t - 0.15) / max(reveal - 0.2, 0.6))
        img = stage.background(t, 0.35 + 0.65 * rv)
        # Halo dorado detrás.
        pulse = 0.85 + 0.15 * math.sin(t * 1.7) + 0.35 * s['lift'] * math.exp(-max(t - hit, 0) * 1.2) * (t > hit - 0.1)
        img += (stage.halo * 0.42 * rv * pulse)[..., None] * np.array([0.95, 0.70, 0.35], np.float32)
        ch = rig.character(s, t)
        rgbc, ac = ch[..., :3], ch[..., 3:4]
        # Integración: leve luz dorada de contorno y aparición desde la oscuridad.
        region = img[:, OUT_X:OUT_X + ch_w]
        reveal_k = rv
        lit = rgbc * (0.15 + 0.85 * reveal_k)
        region[:] = lit + region * (1 - ac * min(1.0, 0.2 + reveal_k))
        img[:, OUT_X:OUT_X + ch_w] = region
        img += (stage.rim * 0.22 * rv)[..., None] * np.array([1.0, 0.82, 0.5], np.float32)
        # Destello de brindis en la espuma.
        if t > hit - 0.1:
            u = t - (hit - 0.1)
            k = math.exp(-u * 2.6)
            fx, fy = rig.P(330, 975)
            fx += OUT_X + s['arm_dx']
            fy += s['arm_dy']
            over = np.zeros_like(img)
            for j in range(6):
                ang = j * 1.047 + u * 0.6
                L = 50 + 130 * (1 - math.exp(-u * 6))
                p0 = (int(fx), int(fy))
                p1 = (int(fx + math.cos(ang) * L), int(fy + math.sin(ang) * L))
                cv2.line(over, p0, p1, tuple(float(v) * 0.55 * k for v in (1.0, 0.86, 0.55)), 2, cv2.LINE_AA)
            img += cv2.GaussianBlur(over, (0, 0), 1.2) * 1.4
            glow = np.exp(-(((stage.xx - fx) ** 2 + (stage.yy - fy) ** 2) / (2 * (40 + 60 * u) ** 2))) * k * 0.55
            img += glow[..., None] * np.array([1.0, 0.85, 0.55], np.float32)
        stage.sparkles(img, t, 0.4 + 0.6 * rv)
        img *= stage.bottom
        caps.draw(img, t, hit, dur / 1000)
        img *= stage.vign * 0.25 + 0.75
        # Grano de película muy leve (evita bandas en los degradados oscuros).
        img += (rng.standard_normal((H // 2, W // 2, 1)).astype(np.float32).repeat(2, 0).repeat(2, 1)) * 0.006
        # Fundido de entrada.
        img *= ease(t / 0.5)
        frame = (np.clip(img, 0, 1) ** (1 / 1.0) * 255 + 0.5).astype(np.uint8)
        if frames is not None:
            os.makedirs(args.frames_dir, exist_ok=True)
            cv2.imwrite(os.path.join(args.frames_dir, f'f{i:05d}.png'), cv2.cvtColor(frame, cv2.COLOR_RGB2BGR))
        else:
            proc.stdin.write(frame.tobytes())
            if i % 60 == 0:
                print(f'  fotograma {i}/{n}', flush=True)
    if proc:
        proc.stdin.close()
        if proc.wait() != 0:
            sys.exit('ffmpeg falló')
        if args.poster:
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', str(args.poster_at), '-i', args.out, '-frames:v', '1', '-q:v', '3', args.poster], check=True)
    print('listo', n, 'fotogramas')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--image', required=True)
    ap.add_argument('--voice', help='pista de voz sola (para el lip-sync)')
    ap.add_argument('--mix', help='mezcla final (voz + música + efectos) que lleva el vídeo')
    ap.add_argument('--timeline', help='JSON con durationMs, voiceStartMs, toastMs, hitMs y sentences')
    ap.add_argument('--out', default=os.path.join(ROOT, 'public', 'nochevieja', 'mascota-precampanadas.mp4'))
    ap.add_argument('--poster', default=None)
    ap.add_argument('--poster-at', type=float, default=0.0)
    ap.add_argument('--crf', type=int, default=20)
    ap.add_argument('--frames', default=None)
    ap.add_argument('--frames-dir', default='frames')
    render(ap.parse_args())


if __name__ == '__main__':
    main()
