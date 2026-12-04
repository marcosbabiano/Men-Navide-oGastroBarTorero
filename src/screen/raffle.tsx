/**
 * Escena «Sorteo»: el Baúl de Navidad. Dirección de arte de joyería: negro profundo, oro
 * cepillado, luz que sale del baúl, haces giratorios, polvo dorado y boletos con números que
 * giran como un bombo. Todo es CSS/SVG (salvo la luz ambiental WebGL) y solo se anima con la capa visible.
 */
import { useId, useMemo } from 'react';
import { RAFFLE_MOODS, type RaffleMood } from '../../shared/signage.ts';
import { lotItems, raffleTexts, rafflePages, type RafflePage, type RaffleScene } from '../../shared/raffle.ts';
import { Letters, Logo, Photo, type SceneProps, Star } from './common.tsx';
import { AmbientLight } from './lights.tsx';

export const MOOD_COLORS: Record<RaffleMood, { light: [string, string, string]; bg: string }> = {
  gold: { light: ['#a8772f', '#e9c27a', '#3a220c'], bg: '#050302' },
  ruby: { light: ['#a8772f', '#8f1b2e', '#3d0814'], bg: '#080203' },
  emerald: { light: ['#a8772f', '#17603f', '#06281b'], bg: '#020604' },
};

/* ---------------- Baúl ilustrado (SVG propio) ---------------- */
export function Chest({ className = '', open = true }: { className?: string; open?: boolean }) {
  const u = useId().replace(/:/g, '');
  const gold = `g${u}`;
  const wood = `w${u}`;
  const glow = `l${u}`;
  const beam = `b${u}`;
  // Tachuelas a lo largo de los herrajes.
  const studs = [100, 210, 390, 500].flatMap((x) => [285, 345, 405].map((y) => ({ x, y })));
  return (
    <svg className={`rchest ${open ? 'is-open' : ''} ${className}`} viewBox="0 0 600 520" aria-hidden="true">
      <defs>
        <linearGradient id={gold} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff1c9" />
          <stop offset=".28" stopColor="#e2b867" />
          <stop offset=".55" stopColor="#9c6a2a" />
          <stop offset=".78" stopColor="#f3d08b" />
          <stop offset="1" stopColor="#8a5a22" />
        </linearGradient>
        <linearGradient id={wood} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a1a1f" />
          <stop offset=".55" stopColor="#2a0d10" />
          <stop offset="1" stopColor="#150607" />
        </linearGradient>
        <radialGradient id={glow} cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#fff6dc" stopOpacity="1" />
          <stop offset=".35" stopColor="#f5cf7e" stopOpacity=".75" />
          <stop offset="1" stopColor="#f5cf7e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={beam} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#fff3cf" stopOpacity=".8" />
          <stop offset=".55" stopColor="#f5cf7e" stopOpacity=".18" />
          <stop offset="1" stopColor="#f5cf7e" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Haces de luz que salen de la abertura */}
      <g className="rchest__beams">
        {[-58, -34, -14, 0, 14, 34, 58].map((a, i) => (
          <path key={a} className={`rchest__beam b${i}`} d="M300 246 L262 -230 L338 -230 Z" fill={`url(#${beam})`} transform={`rotate(${a} 300 250)`} />
        ))}
      </g>
      <ellipse className="rchest__glow" cx="300" cy="250" rx="300" ry="120" fill={`url(#${glow})`} />
      {/* Cuerpo */}
      <g className="rchest__body">
        <rect x="70" y="250" width="460" height="220" rx="14" fill={`url(#${wood})`} stroke={`url(#${gold})`} strokeWidth="5" />
        {[90, 470].map((x) => (
          <rect key={x} x={x - 2} y="262" width="4" height="196" fill="#000" opacity=".25" />
        ))}
        <rect x="70" y="296" width="460" height="10" fill={`url(#${gold})`} />
        <rect x="70" y="420" width="460" height="10" fill={`url(#${gold})`} />
        {[100, 210, 390, 500].map((x) => (
          <rect key={x} x={x - 14} y="250" width="28" height="220" fill={`url(#${gold})`} />
        ))}
        {studs.map((s) => (
          <circle key={`${s.x}-${s.y}`} cx={s.x} cy={s.y} r="4.5" fill="#fff3d0" opacity=".9" />
        ))}
        {/* Cantoneras */}
        <path d="M70 430 L70 470 L112 470" fill="none" stroke={`url(#${gold})`} strokeWidth="12" strokeLinecap="round" />
        <path d="M530 430 L530 470 L488 470" fill="none" stroke={`url(#${gold})`} strokeWidth="12" strokeLinecap="round" />
        {/* Cerradura */}
        <path d="M262 286 L338 286 L338 352 Q338 380 300 394 Q262 380 262 352 Z" fill={`url(#${gold})`} stroke="#5d3a12" strokeWidth="2" />
        <circle cx="300" cy="326" r="9" fill="#1a0a06" />
        <path d="M296 330 L304 330 L307 356 L293 356 Z" fill="#1a0a06" />
      </g>
      {/* Rendija de luz entre el cuerpo y la tapa */}
      <path className="rchest__slit" d="M84 252 L92 214 L508 214 L516 252 Z" fill={`url(#${glow})`} />
      {/* Tapa (se levanta) */}
      <g className="rchest__lid">
        <path d="M70 250 L70 170 Q300 70 530 170 L530 250 Z" fill={`url(#${wood})`} stroke={`url(#${gold})`} strokeWidth="5" strokeLinejoin="round" />
        <path d="M70 170 Q300 70 530 170" fill="none" stroke={`url(#${gold})`} strokeWidth="14" />
        <rect x="70" y="236" width="460" height="14" fill={`url(#${gold})`} />
        {[
          [86, 114, 155.6, 148.9],
          [196, 224, 136.1, 131.6],
          [376, 404, 131.6, 136.1],
          [486, 514, 148.9, 155.6],
        ].map(([a, b, ya, yb]) => (
          <path key={a} d={`M${a} 250 L${a} ${ya} L${b} ${yb} L${b} 250 Z`} fill={`url(#${gold})`} />
        ))}
        <path d="M150 196 Q300 128 450 196" fill="none" stroke="#fff3d0" strokeOpacity=".25" strokeWidth="3" />
      </g>
    </svg>
  );
}

/* ---------------- Piezas decorativas ---------------- */
/** Polvo de oro que asciende desde el baúl (determinista). */
function GoldDust({ count = 46, seed = 5, origin = 50 }: { count?: number; seed?: number; origin?: number }) {
  const items = useMemo(() => {
    let s = seed * 7919;
    const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    return Array.from({ length: count }, (_, i) => ({
      i,
      x: origin + (rnd() - 0.5) * 36,
      drift: (rnd() - 0.5) * 220,
      d: 5 + rnd() * 7,
      delay: -rnd() * 12,
      size: 2 + rnd() * 6,
    }));
  }, [count, seed, origin]);
  return (
    <div className="rdust" aria-hidden="true">
      {items.map((p) => (
        <span key={p.i} style={{ left: `${p.x}%`, width: p.size, height: p.size, animationDuration: `${p.d}s`, animationDelay: `${p.delay}s`, ['--drift' as string]: `${p.drift}px` }} />
      ))}
    </div>
  );
}

/** Marco de joyería con esquinas ornamentales. */
function Frame() {
  const corner = 'M4 120 L4 40 C4 20 20 4 40 4 L120 4 M16 120 L16 46 C16 28 28 16 46 16 L120 16 M4 70 C18 70 28 60 28 46 M70 4 C70 18 60 28 46 28';
  return (
    <div className="rframe" aria-hidden="true">
      {['tl', 'tr', 'bl', 'br'].map((c) => (
        <svg key={c} className={`rframe__c rframe__c--${c}`} viewBox="0 0 124 124">
          <path d={corner} fill="none" stroke="currentColor" strokeWidth="2.4" />
          <circle cx="34" cy="34" r="4" fill="currentColor" />
        </svg>
      ))}
    </div>
  );
}

/** Boleto con un número que gira como un bombo y se detiene. */
function Ticket({ value, index, delay }: { value: string; index: number; delay: number }) {
  return (
    <div className="rticket anim-up" style={{ animationDelay: `${delay}s` }}>
      <span className="rticket__n">Nº {index + 1}</span>
      <span className="rticket__digits">
        {[...value].map((d, k) => (
          <span className="rreel" key={k}>
            <span className="rreel__strip" style={{ ['--stop' as string]: 20 + Number(d), animationDelay: `${delay + 0.3 + k * 0.28}s` }}>
              {Array.from({ length: 30 }, (_, n) => (
                <span key={n}>{n % 10}</span>
              ))}
            </span>
          </span>
        ))}
      </span>
    </div>
  );
}

function Tickets({ sample, delay = 0.6, limit = 5 }: { sample: string[]; delay?: number; limit?: number }) {
  const shown = sample.slice(0, limit);
  return (
    <div className="rtickets">
      {shown.map((v, i) => (
        <Ticket key={i} value={v} index={i} delay={delay + i * 0.16} />
      ))}
      {sample.length > shown.length && <span className="rtickets__more">+{sample.length - shown.length}</span>}
    </div>
  );
}

/** Sello giratorio con el precio de la participación. */
function Seal({ price, ring }: { price: string; ring: string }) {
  const u = useId().replace(/:/g, '');
  const text = `${ring} · `.repeat(3);
  return (
    <div className="rseal anim-fade" style={{ animationDelay: '.9s' }}>
      <svg viewBox="0 0 300 300" className="rseal__ring" aria-hidden="true">
        <defs>
          <path id={`c${u}`} d="M150 150 m-118 0 a118 118 0 1 1 236 0 a118 118 0 1 1 -236 0" />
        </defs>
        <circle cx="150" cy="150" r="146" fill="none" stroke="currentColor" strokeWidth="2" />
        <circle cx="150" cy="150" r="94" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <text>
          <textPath href={`#c${u}`} textLength="735">
            {text}
          </textPath>
        </text>
      </svg>
      <span className="rseal__price">{price}</span>
    </div>
  );
}

function Shine({ children, className = '', delay = 0.3, as: Tag = 'h1' }: { children: React.ReactNode; className?: string; delay?: number; as?: 'h1' | 'p' | 'span' }) {
  return (
    <Tag className={`rshine anim-mask ${className}`} style={{ animationDelay: `${delay}s` }}>
      {children}
    </Tag>
  );
}

/** Imagen del baúl: la foto si existe (en un arco con marco dorado) o la ilustración. */
function Hero({ scene, data, size }: { scene: RaffleScene; data: SceneProps['data']; size: 'xl' | 'lg' | 'md' }) {
  return (
    <div className={`rhero rhero--${size}`}>
      <div className="rhero__rays" aria-hidden="true" />
      <div className="rhero__halo" aria-hidden="true" />
      {scene.photo && data.media[scene.photo.asset] ? (
        <div className="rhero__photo anim-reveal" style={{ animationDelay: '.3s' }}>
          <Photo image={scene.photo} data={data} width={1280} className="kb-slow" />
        </div>
      ) : (
        <Chest className="anim-logo" />
      )}
      <GoldDust count={size === 'md' ? 26 : 44} seed={size.length + 3} />
    </div>
  );
}

/* ---------------- Diapositivas ---------------- */
function SinglePage({ scene, data }: { scene: RaffleScene; data: SceneProps['data'] }) {
  const t = raffleTexts(scene);
  const items = lotItems(scene).slice(0, 6);
  return (
    <div className="rsingle">
      <Hero scene={scene} data={data} size="lg" />
      <div className="rsingle__text">
        {scene.eyebrow && <p className="sc-eyebrow reyebrow anim-up" style={{ animationDelay: '.2s' }}><Star size={22} /> {scene.eyebrow}</p>}
        <Shine className="rtitle rtitle--md" delay={0.35}>{scene.title}</Shine>
        {t.prize && (
          <p className="rprize anim-up" style={{ animationDelay: '.8s' }}>
            <span className="rprize__label">Valorado en</span>
            <span className="rprize__value rshine-text">{t.prize}</span>
          </p>
        )}
        <div className="rfacts">
          {t.price && (
            <div className="rfact anim-up" style={{ animationDelay: '1s' }}>
              <strong className="rshine-text">{t.price}</strong>
              <span>por participación</span>
            </div>
          )}
          <div className="rfact anim-up" style={{ animationDelay: '1.15s' }}>
            <strong className="rshine-text">{scene.numbersPerEntry}</strong>
            <span>{scene.numbersPerEntry === 1 ? 'número' : 'números correlativos'} por persona</span>
          </div>
          <div className="rfact anim-up" style={{ animationDelay: '1.3s' }}>
            <strong className="rshine-text">{scene.digits}</strong>
            <span>
              {scene.digits === 1 ? 'última cifra' : 'últimas cifras'}
              {t.draw ? ` · ${t.draw}` : ''}
              {t.date ? ` · ${t.date}` : ''}
            </span>
          </div>
        </div>
        {items.length > 0 ? (
          <p className="rsingle__lot anim-up" style={{ animationDelay: '1.5s' }}>{items.map((i) => i.name).join(' · ')}{lotItems(scene).length > items.length ? ' · y mucho más' : ''}</p>
        ) : (
          scene.lotIntro && <p className="rsingle__lot anim-up" style={{ animationDelay: '1.5s' }}>{scene.lotIntro}</p>
        )}
        {scene.cta && <p className="rcta anim-up" style={{ animationDelay: '1.7s' }}><span>{scene.cta}</span></p>}
        {scene.legal && <p className="rlegal anim-fade" style={{ animationDelay: '2s' }}>{scene.legal}</p>}
      </div>
    </div>
  );
}

function HeroPage({ scene, data }: { scene: RaffleScene; data: SceneProps['data'] }) {
  const t = raffleTexts(scene);
  return (
    <div className="rpage rpage--hero">
      <Hero scene={scene} data={data} size="xl" />
      <div className="rpage__heroText">
        {scene.eyebrow && <p className="sc-eyebrow reyebrow anim-up" style={{ animationDelay: '.4s' }}><Star size={22} /> {scene.eyebrow} <Star size={22} /></p>}
        <h1 className="rtitle rtitle--xl rtitle--glow">
          <Letters text={scene.title} baseDelay={0.6} step={0.05} />
        </h1>
        {t.prize && (
          <p className="rprize rprize--center anim-up" style={{ animationDelay: '1.6s' }}>
            <span className="rprize__label">Premio valorado en</span>
            <span className="rprize__value rshine-text">{t.prize}</span>
          </p>
        )}
      </div>
    </div>
  );
}

function HowPage({ scene }: { scene: RaffleScene }) {
  const t = raffleTexts(scene);
  return (
    <div className="rpage rpage--how">
      <header className="rpage__head">
        <p className="sc-eyebrow reyebrow anim-up"><Star size={20} /> {scene.title}</p>
        <Shine className="rtitle rtitle--lg">Cómo participar</Shine>
      </header>
      <div className="rsteps">
        <section className="rstep anim-up" style={{ animationDelay: '.5s' }}>
          <span className="rstep__num">I</span>
          {t.price ? <strong className="rstep__big rshine-text">{t.price}</strong> : <strong className="rstep__big rshine-text">Participa</strong>}
          <p>{t.price ? 'cada participación' : 'pide tu participación'}</p>
        </section>
        <section className="rstep rstep--wide anim-up" style={{ animationDelay: '.75s' }}>
          <span className="rstep__num">II</span>
          <Tickets sample={t.sample} delay={1} />
          <p>Recibes <b>{t.numbers}</b><br />{t.sample.length > 1 ? `por ejemplo, del ${t.sample[0]} al ${t.sample[t.sample.length - 1]}` : ''}</p>
        </section>
        <section className="rstep anim-up" style={{ animationDelay: '1s' }}>
          <span className="rstep__num">III</span>
          <strong className="rstep__big rstep__big--draw rshine-text">{t.draw || 'Sorteo'}</strong>
          <p>
            Ganan {t.digits}
            {t.date ? <><br />{t.date}</> : null}
          </p>
        </section>
      </div>
    </div>
  );
}

function LotPage({ scene, data, page }: { scene: RaffleScene; data: SceneProps['data']; page: RafflePage }) {
  const t = raffleTexts(scene);
  const empty = page.items.length === 0;
  return (
    <div className={`rpage rpage--lot ${empty ? 'is-empty' : ''}`}>
      <Hero scene={scene} data={data} size="md" />
      <div className="rlot">
        <p className="sc-eyebrow reyebrow anim-up"><Star size={20} /> {scene.title}{t.prize ? ` · ${t.prize}` : ''}</p>
        <Shine className="rtitle rtitle--lg">{empty ? 'Contenido por desvelar' : 'Contenido del lote'}</Shine>
        {empty ? (
          <>
            <p className="rlot__intro anim-up" style={{ animationDelay: '.8s' }}>{scene.lotIntro || 'Una selección de productos gourmet.'}</p>
            <p className="rlot__soon anim-up" style={{ animationDelay: '1.1s' }}>Muy pronto, en esta pantalla</p>
          </>
        ) : (
          <>
            {scene.lotIntro && page.part === 1 && <p className="rlot__intro anim-up" style={{ animationDelay: '.7s' }}>{scene.lotIntro}</p>}
            <ul className={`rlot__list ${page.items.length > 5 ? 'is-two' : ''}`}>
              {page.items.map((it, i) => (
                <li key={it.id} className="anim-up" style={{ animationDelay: `${0.9 + i * 0.14}s` }}>
                  <span className="rlot__gem" aria-hidden="true" />
                  <span className="rlot__name">{it.name}</span>
                  {it.detail && <span className="rlot__detail">{it.detail}</span>}
                </li>
              ))}
            </ul>
            {page.parts > 1 && <p className="rlot__part">{page.part} / {page.parts}</p>}
          </>
        )}
      </div>
    </div>
  );
}

function CtaPage({ scene, data }: { scene: RaffleScene; data: SceneProps['data'] }) {
  const t = raffleTexts(scene);
  const ring = [`${scene.numbersPerEntry} NÚMEROS`, t.draw.toUpperCase()].filter(Boolean).join(' · ');
  return (
    <div className="rpage rpage--cta">
      <div className="rhero__rays rhero__rays--full" aria-hidden="true" />
      <GoldDust count={40} seed={9} />
      <div className="rcta-wrap">
        {t.price && <Seal price={t.price} ring={ring || 'PARTICIPACIÓN'} />}
        <div className="rcta-text">
          <p className="sc-eyebrow reyebrow anim-up" style={{ animationDelay: '.2s' }}><Star size={20} /> {scene.title}</p>
          <Shine className="rtitle rtitle--lg" delay={0.4}>{scene.cta || 'Participa'}</Shine>
          <p className="rcta-rule anim-up" style={{ animationDelay: '1s' }}>
            {t.price ? `${t.price} · ` : ''}
            {t.numbers} · {t.rule}
            {t.date ? ` · ${t.date}` : ''}
          </p>
          {t.prize && (
            <p className="rprize anim-up" style={{ animationDelay: '1.2s' }}>
              <span className="rprize__label">Premio valorado en</span>
              <span className="rprize__value rprize__value--sm rshine-text">{t.prize}</span>
            </p>
          )}
          {scene.legal && <p className="rlegal anim-fade" style={{ animationDelay: '1.6s' }}>{scene.legal}</p>}
        </div>
      </div>
      {scene.showLogo && <Logo content={data.content} data={data} scale={0.3} className="rpage__logo anim-fade" />}
    </div>
  );
}

export function RaffleSceneView(props: SceneProps<'raffle'>) {
  const { scene, data, step } = props;
  const pages = useMemo(() => rafflePages(scene), [scene]);
  const page = pages[step % Math.max(1, pages.length)];
  const mood = RAFFLE_MOODS.includes(scene.mood) ? scene.mood : 'gold';
  const m = MOOD_COLORS[mood];
  if (!page) return null;
  return (
    <div className={`sc sc-raffle sc-raffle--${mood} sc-raffle--${page.kind}`} style={{ background: m.bg }}>
      <AmbientLight colors={m.light} bg={m.bg} snow={0.6} running={props.live && !props.paused} quality={props.quality} />
      <div className="sc-raffle__vignette" aria-hidden="true" />
      <div className="sc-raffle__sweep" aria-hidden="true" />
      <Frame />
      <div className="sc-raffle__page" key={`${page.kind}-${page.part}-${step}`}>
        {page.kind === 'single' && <SinglePage scene={scene} data={data} />}
        {page.kind === 'hero' && <HeroPage scene={scene} data={data} />}
        {page.kind === 'how' && <HowPage scene={scene} />}
        {page.kind === 'lot' && <LotPage scene={scene} data={data} page={page} />}
        {page.kind === 'cta' && <CtaPage scene={scene} data={data} />}
      </div>
      {scene.showLogo && page.kind !== 'cta' && <Logo content={data.content} data={data} scale={0.22} className="sc-raffle__logo anim-fade" />}
      {pages.length > 1 && (
        <div className="sc-progress" aria-hidden="true">
          {pages.map((_, i) => (
            <span key={i} className={i === step % pages.length ? 'on' : ''} />
          ))}
        </div>
      )}
    </div>
  );
}
