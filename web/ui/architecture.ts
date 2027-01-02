// The building the page is: capitals, pediments, the temple front of an empty page, the Pantheon's dome and a laurel
// wreath, as SVG text. Worked out from the real proportions and coloured from the theme's tokens, so one drawing serves
// light (painted marble) and dark (lines on black gloss). Ornament only: every drawing is hidden from screen readers.
// React draws these with <Art> (temple.tsx), plain DOM with artEl(). The bands (meander, frieze, dentils, egg and dart)
// and the fluted shaft are CSS, in web/styles/pantheon.css.

/** How a column is topped. Doric is the plainest and oldest, Corinthian the most worked, gilded is that one finished in
 *  gold leaf; broken is a ruin. */
export type Order = 'doric' | 'ionic' | 'corinthian' | 'gilded' | 'broken';

const n = (v: number): string => String(Math.round(v * 100) / 100);
const at = (x: number, y: number): string => `${n(x)} ${n(y)}`;

const STONE = 'var(--stone)';
const SHADE = 'var(--stone-shade)';
const EDGE = 'var(--stone-edge)';
const GLYPH = 'var(--color-glyph)';
const TAENIA = 'var(--color-taenia)';
const GILT = 'var(--color-gilt)';

const svg = (attrs: string, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" ${attrs}>${body}</svg>`;

// ids inside a drawing must differ from every other drawing's on the page
let made = 0;
const uid = (): string => `t${++made}`;

/** A volute: a ribbon that winds into its eye, each turn narrower than the last. `dir` -1 mirrors it. */
export function volute(cx: number, cy: number, r: number, turns = 2.4, dir: 1 | -1 = 1): string {
  const eye = r * 0.17;
  const end = turns * Math.PI * 2;
  const k = Math.log(r / (eye * 1.25)) / end;
  const outer: string[] = [];
  const inner: string[] = [];
  const steps = Math.round(turns * 26);
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * end;
    const a = -Math.PI / 2 - t;
    const ro = r * Math.exp(-k * t);
    const ri = ro - Math.max(0.7, r * 0.15 * Math.exp(-k * t * 0.8));
    outer.push(at(cx + dir * Math.cos(a) * ro, cy + Math.sin(a) * ro));
    inner.push(at(cx + dir * Math.cos(a) * ri, cy + Math.sin(a) * ri));
  }
  return (
    `<path d="M${outer.join('L')}L${inner.reverse().join('L')}Z" fill="${EDGE}"/>` +
    `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(eye)}" fill="${GILT}"/>`
  );
}

/** One acanthus leaf standing on (x, y): three pointed lobes a side, a rib to each, and a tip that curls over. */
function acanthus(x: number, y: number, w: number, h: number, gold = false): string {
  const fill = gold ? 'color-mix(in srgb, var(--color-gilt) 70%, var(--stone))' : STONE;
  const under = gold ? 'color-mix(in srgb, var(--color-gilt) 55%, #000)' : SHADE;
  // (gold on a gold line would close up into one shape)
  const edge = gold ? 'color-mix(in srgb, var(--color-gilt) 38%, #000)' : EDGE;
  const l = (dx: number, dy: number) => at(x + dx * w, y - dy * h);
  // [how far out its point is, how high, how deep the notch over it goes, how high that is]
  const lobes = [
    [0.52, 0.26, 0.24, 0.34],
    [0.56, 0.54, 0.24, 0.62],
    [0.44, 0.8, 0.2, 0.86],
  ] as const;
  const up = lobes
    .map(
      ([out, high, notch, top]) =>
        `Q${l(-out, high - 0.16)} ${l(-out, high)}Q${l(-notch - 0.06, high)} ${l(-notch, top)}`,
    )
    .join('');
  const down = [...lobes]
    .reverse()
    .map(([out, high, , top], k, all) => {
      const notch = all[k]![2];
      return `L${l(notch, top)}Q${l(notch + 0.06, high)} ${l(out, high)}Q${l(out, high - 0.16)} ${l(all[k + 1]?.[2] ?? 0.2, all[k + 1]?.[3] ?? 0)}`;
    })
    .join('');
  const ribs = lobes
    .map(
      ([out, high]) =>
        `M${l(0, high - 0.24)}L${l(-out * 0.72, high - 0.03)}M${l(0, high - 0.24)}L${l(out * 0.72, high - 0.03)}`,
    )
    .join('');
  return (
    `<path d="M${l(-0.2, 0)}${up}Q${l(-0.2, 0.96)} ${l(0, 0.96)}Q${l(0.2, 0.96)} ${l(0.2, 0.86)}${down}Z" fill="${fill}" stroke="${edge}" stroke-width=".9" stroke-linejoin="round"/>` +
    `<path d="M${l(0, 0)}V${n(y - h * 0.88)}${ribs}" stroke="${edge}" stroke-width=".6" fill="none" opacity=".8"/>` +
    `<path d="M${l(-0.25, 0.93)}Q${l(0, 1.1)} ${l(0.25, 0.93)}Q${l(0, 0.84)} ${l(-0.25, 0.93)}Z" fill="${under}" stroke="${edge}" stroke-width=".8"/>`
  );
}

/** A column's capital as wide as its box: the ends keep their shape, the middle stretches. */
export function capital(order: Order, height = 30): string {
  const h = height;
  const id = uid();
  // the right end is the left one, mirrored about the far edge
  const ends = (one: string): string =>
    `${one}<svg x="100%" overflow="visible"><g transform="scale(-1 1)">${one}</g></svg>`;
  const full = (y: number, hh: number, fill: string): string =>
    `<rect y="${n(y)}" width="100%" height="${n(hh)}" fill="${fill}"/>`;
  const line = (y: number, x = 0, w = 1): string =>
    `<line x1="${n(x)}" x2="100%" y1="${n(y)}" y2="${n(y)}" stroke="${EDGE}" stroke-width="${w}"/>`;
  let body = '';
  if (order === 'doric') {
    const slab = h * 0.34;
    const foot = h * 0.84;
    // the cushion under the slab, as a side and a mirrored side with the stone between them
    body =
      `<rect x="9" y="${n(slab)}" width="100%" height="${n(h - slab)}" fill="${SHADE}" style="width:calc(100% - 18px)"/>` +
      ends(
        `<path d="M1.5 ${n(slab)}C2 ${n(slab + (foot - slab) * 0.72)} 6 ${n(foot - 1)} 9.5 ${n(foot)}V${n(h)}H24V${n(slab)}Z" fill="${SHADE}"/>` +
          `<path d="M1.5 ${n(slab)}C2 ${n(slab + (foot - slab) * 0.72)} 6 ${n(foot - 1)} 9.5 ${n(foot)}V${n(h)}" fill="none" stroke="${EDGE}"/>`,
      ) +
      `<g style="clip-path:inset(0 9px)">${line(foot - 2.5)}${line(foot)}</g>` +
      `${full(0.5, slab - 0.5, STONE)}<rect x=".5" y=".5" width="100%" height="${n(slab - 0.5)}" fill="none" stroke="${EDGE}" style="width:calc(100% - 1px)"/>`;
  } else if (order === 'ionic') {
    const r = h * 0.46;
    const cy = h - r - 0.5;
    const egg = h * 0.3;
    body =
      `<defs><pattern id="${id}" width="14" height="${n(egg)}" patternUnits="userSpaceOnUse" y="${n(h * 0.44)}">` +
      `<path d="M1.5 0C1.5 ${n(egg * 0.7)} 4 ${n(egg)} 7 ${n(egg)}S12.5 ${n(egg * 0.7)} 12.5 0" fill="${STONE}" stroke="${EDGE}"/>` +
      `<path d="M4.2 0C4.2 ${n(egg * 0.5)} 5.4 ${n(egg * 0.72)} 7 ${n(egg * 0.72)}S9.8 ${n(egg * 0.5)} 9.8 0Z" fill="${GLYPH}"/>` +
      `<path d="M0 0V${n(egg)}M14 0V${n(egg)}" stroke="${TAENIA}" stroke-width="1.6"/></pattern></defs>` +
      `<g style="clip-path:inset(0 7px)">${full(h * 0.1, h * 0.9, SHADE)}</g>` +
      // (the eggs stop where the scrolls begin)
      `<g style="clip-path:inset(0 ${n(r * 1.45)}px)">${full(h * 0.44, egg, `url(#${id})`)}</g>` +
      `<g style="clip-path:inset(0 10px)">${line(h * 0.44)}${line(h * 0.44 + egg + 1)}${line(h - 1)}</g>` +
      `${full(h * 0.1, h * 0.32, STONE)}${line(h * 0.12, r)}${line(h * 0.4, r)}` +
      `<rect x="3" width="100%" height="${n(h * 0.1)}" fill="${STONE}" stroke="${EDGE}" style="width:calc(100% - 6px)"/>` +
      ends(`<circle cx="${n(r + 0.5)}" cy="${n(cy)}" r="${n(r)}" fill="${STONE}"/>${volute(r + 0.5, cy, r)}`);
  } else if (order === 'corinthian' || order === 'gilded') {
    const gold = order === 'gilded';
    const r = h * 0.2;
    const leaf = h * 0.56;
    body =
      `<defs><pattern id="${id}" width="22" height="${n(h)}" patternUnits="userSpaceOnUse">` +
      `${acanthus(0, h, 15, leaf * 1.18, gold)}${acanthus(22, h, 15, leaf * 1.18, gold)}${acanthus(11, h, 15, leaf * 0.86, gold)}</pattern></defs>` +
      `<g style="clip-path:inset(0 8px)">${full(h * 0.16, h * 0.84, SHADE)}${full(0, h, `url(#${id})`)}</g>` +
      ends(
        `<path d="M${n(r * 2.1)} ${n(h * 0.62)}C${n(r * 2)} ${n(h * 0.42)} ${n(r * 1.9)} ${n(h * 0.3)} ${n(r)} ${n(h * 0.2)}" fill="none" stroke="${EDGE}" stroke-width="1.4"/>` +
          `<circle cx="${n(r + 1)}" cy="${n(h * 0.16 + r)}" r="${n(r)}" fill="${STONE}"/>${volute(r + 1, h * 0.16 + r, r, 1.7)}`,
      ) +
      `<rect x=".5" y=".5" width="100%" height="${n(h * 0.14)}" fill="${STONE}" stroke="${EDGE}" style="width:calc(100% - 1px)"/>` +
      `<svg x="50%" overflow="visible">${rosette(0, h * 0.13, h * 0.15)}</svg>`;
  } else {
    // a shaft snapped off at a slant: the near edge, the rough face behind it, and the flutes that ran up to it
    const near = 'L8 44L26 39L37 48L58 43L69 55L92 52L104 63L127 59L139 70L160 66L172 77L192 74';
    const far = 'M8 44L19 20L38 25L57 14L79 27L101 23L124 39L147 36L168 53L192 58V74';
    const flutes = [22, 41, 62, 85, 108, 131, 153, 174].map((x, i) => `M${x} ${50 + i * 4}V100`).join('');
    const thin = 'vector-effect="non-scaling-stroke" stroke-linejoin="round"';
    body =
      `<svg viewBox="0 0 200 100" preserveAspectRatio="none" width="100%" height="${n(h)}">` +
      `<path d="${far}${near
        .split('L')
        .slice(1)
        .reverse()
        .map((p) => `L${p}`)
        .join('')}Z" fill="${STONE}" stroke="${EDGE}" ${thin}/>` +
      `<path d="M8 100${near}V100Z" fill="${SHADE}"/><path d="${flutes}" stroke="${EDGE}" opacity=".45" ${thin}/>` +
      `<path d="M8 100${near}V100" fill="none" stroke="${EDGE}" stroke-width="1.4" ${thin}/>` +
      `<path d="M31 31L44 35M66 27L78 37M108 34L117 46M146 46L158 54" stroke="${EDGE}" opacity=".6" ${thin}/></svg>` +
      // the chip that fell off it
      `<svg x="84%" y="${n(h * 0.1)}" overflow="visible"><path d="M0 5L4 0L10 2L11 7L5 9Z" fill="${STONE}" stroke="${EDGE}"/></svg>`;
  }
  return svg(`class="capital-art" width="100%" height="${n(h)}"`, body);
}

/** A patera: the round eight-petalled boss in a tympanum or a coffer. */
function rosette(cx: number, cy: number, r: number): string {
  const petals = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    return `<circle cx="${n(cx + Math.cos(a) * r * 0.62)}" cy="${n(cy + Math.sin(a) * r * 0.62)}" r="${n(r * 0.26)}"/>`;
  }).join('');
  return (
    `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${STONE}" stroke="${EDGE}"/>` +
    `<g fill="${GILT}">${petals}</g><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r * 0.24)}" fill="${TAENIA}"/>`
  );
}

/** A palmette, the leaf that stands on a roof's peak and corners, rooted at (x, y). */
function palmette(x: number, y: number, h: number, lean = 0): string {
  const leaves = [-64, -42, -21, 0, 21, 42, 64].map((deg) => {
    const long = h * (1 - Math.abs(deg) / 150);
    const a = ((deg + lean - 90) * Math.PI) / 180;
    const tip = [x + Math.cos(a) * long, y + Math.sin(a) * long] as const;
    const side = h * 0.13;
    const mid = [x + Math.cos(a) * long * 0.66, y + Math.sin(a) * long * 0.66] as const;
    const px = -Math.sin(a) * side;
    const py = Math.cos(a) * side;
    return `M${at(x, y)}Q${at(mid[0] + px, mid[1] + py)} ${at(...tip)}Q${at(mid[0] - px, mid[1] - py)} ${at(x, y)}`;
  });
  return `<path d="${leaves.join('')}" fill="${GILT}"/><circle cx="${n(x)}" cy="${n(y)}" r="${n(h * 0.13)}" fill="${TAENIA}"/>`;
}

/** The gable over a dialog or a card. It stretches to its box; the ornaments on it don't. */
export function pediment({ boss = true, crown = true }: { boss?: boolean; crown?: boolean } = {}): string {
  const roof = svg(
    'class="pediment-roof" viewBox="0 0 1000 100" preserveAspectRatio="none"',
    `<path d="M0 100L500 4L1000 100Z" fill="${STONE}"/>` +
      `<path d="M92 92L500 22L908 92Z" fill="var(--tympanum)"/>` +
      `<g fill="none" stroke="${EDGE}"><path d="M1 99L500 3L999 99" vector-effect="non-scaling-stroke" stroke-width="1.5"/>` +
      `<path d="M92 92L500 22L908 92Z" vector-effect="non-scaling-stroke"/></g>`,
  );
  const ornaments = [
    crown ? svg('class="pediment-crown" viewBox="-12 -20 24 22"', palmette(0, 0, 19)) : '',
    crown ? svg('class="pediment-corner" viewBox="-10 -14 20 16"', palmette(0, 0, 13, 14)) : '',
    crown ? svg('class="pediment-corner far" viewBox="-10 -14 20 16"', palmette(0, 0, 13, -14)) : '',
    boss ? svg('class="pediment-boss" viewBox="-11 -11 22 22"', rosette(0, 0, 10)) : '',
  ].join('');
  return roof + ornaments;
}

/** A temple front with a dark doorway for the page's own icon: what an empty page shows. */
export function temple(): string {
  const W = 200;
  const mid = W / 2;
  const columns = [30, 62, 138, 170];
  const top = 62;
  const foot = 122;
  const column = (x: number): string => {
    const t = 6.2;
    const b = 7.6;
    const flutes = [-0.62, -0.24, 0.24, 0.62]
      .map((f) => `M${at(x + f * t, top + 7)}L${at(x + f * b, foot - 3)}`)
      .join('');
    return (
      `<path d="M${at(x - t, top + 6)}C${at(x - t - 0.5, top + 26)} ${at(x - b, foot - 20)} ${at(x - b, foot - 3)}H${n(x + b)}C${at(x + b, foot - 20)} ${at(x + t + 0.5, top + 26)} ${at(x + t, top + 6)}Z" fill="${STONE}" stroke="${EDGE}"/>` +
      `<path d="${flutes}" stroke="${EDGE}" stroke-width=".7" opacity=".75"/>` +
      `<path d="M${at(x - 9.5, top + 2.5)}H${n(x + 9.5)}C${at(x + 9, top + 5)} ${at(x + 7, top + 6)} ${at(x + t, top + 7)}H${n(x - t)}C${at(x - 7, top + 6)} ${at(x - 9, top + 5)} ${at(x - 9.5, top + 2.5)}Z" fill="${SHADE}" stroke="${EDGE}"/>` +
      `<rect x="${n(x - 10)}" y="${n(top)}" width="20" height="3" fill="${STONE}" stroke="${EDGE}"/>` +
      `<rect x="${n(x - 9.5)}" y="${n(foot - 3)}" width="19" height="3" fill="${STONE}" stroke="${EDGE}"/>`
    );
  };
  // a triglyph over each column and two between, as the order asks
  const glyphs = Array.from({ length: 10 }, (_, i) => {
    const x = 20 + i * (160 / 9);
    return (
      [-3, 0, 3].map((d) => `<rect x="${n(x + d - 1)}" y="48.5" width="2" height="8.5" fill="${GLYPH}"/>`).join('') +
      `<path d="M${at(x - 3, 59.5)}v1.6M${at(x, 59.5)}v1.6M${at(x + 3, 59.5)}v1.6" stroke="${GLYPH}" stroke-width="1.3"/>`
    );
  }).join('');
  return svg(
    `class="temple-art" viewBox="0 0 ${W} 140"`,
    `<rect x="76" y="66" width="48" height="56" fill="var(--doorway)"/>` +
      `<path d="M78.5 122V68.5H121.5V122" fill="none" stroke="${EDGE}"/>` +
      columns.map(column).join('') +
      // architrave, frieze and cornice
      `<rect x="16" y="57.5" width="168" height="4.5" fill="${STONE}" stroke="${EDGE}"/>` +
      `<rect x="16" y="47.5" width="168" height="10" fill="${STONE}" stroke="${EDGE}"/>${glyphs}` +
      `<path d="M16 58.2H184" stroke="${TAENIA}" stroke-width="1.6"/>` +
      `<rect x="11" y="43.5" width="178" height="4" fill="${STONE}" stroke="${EDGE}"/>` +
      `<path d="M9 43.5L${mid} 15L191 43.5Z" fill="${STONE}" stroke="${EDGE}"/>` +
      `<path d="M31 41L${mid} 20.5L169 41Z" fill="var(--tympanum)" stroke="${EDGE}"/>` +
      `${rosette(mid, 33.6, 5.6)}${palmette(mid, 15, 11)}${palmette(11, 42.5, 8, 16)}${palmette(189, 42.5, 8, -16)}` +
      // the steps
      `<rect x="14" y="122" width="172" height="5" fill="${STONE}" stroke="${EDGE}"/>` +
      `<rect x="8" y="127" width="184" height="5" fill="${SHADE}" stroke="${EDGE}"/>` +
      `<rect x="2" y="132" width="196" height="6" fill="${STONE}" stroke="${EDGE}"/>`,
  );
}

/** Where a point of the Pantheon's dome falls when you stand under its middle and look up. 0 at the very top, 1 at the
 *  dome's foot. The dome is a half sphere that starts as high above the floor as it is wide half across. */
export const domeRadius = (degrees: number): number => {
  const a = (degrees * Math.PI) / 180;
  return Math.cos(a) / (1 + Math.sin(a));
};
/** The five rows of coffers, by how far up the dome each begins and ends (degrees). */
const ROWS = [5, 18.5, 31, 42.5, 52.5, 61] as const;
/** Coffers in each row, as in the building. */
export const COFFERS = 28;
/** Where the dome opens to the sky. */
const OCULUS = 76;

/** The Pantheon's dome from below: 5 rows of 28 coffers closing on the oculus. */
export function dome(): string {
  const R = 300;
  const quad = (r0: number, r1: number, a0: number, a1: number): string => {
    const p = (r: number, a: number) => at(Math.cos(a) * r * R, Math.sin(a) * r * R);
    return `M${p(r0, a0)}L${p(r0, a1)}L${p(r1, a1)}L${p(r1, a0)}Z`;
  };
  const cell = (Math.PI * 2) / COFFERS;
  let outer = '';
  let inner = '';
  let floor = '';
  for (let row = 0; row < ROWS.length - 1; row++) {
    const r0 = domeRadius(ROWS[row]!);
    const r1 = domeRadius(ROWS[row + 1]!);
    const deep = r0 - r1;
    for (let i = 0; i < COFFERS; i++) {
      const a = i * cell - Math.PI / 2;
      const box = (by: number, up: number): string =>
        quad(r0 - deep * (by - up), r1 + deep * (by + up), a - cell * (0.5 - by * 0.92), a + cell * (0.5 - by * 0.92));
      // each step in sits a little higher, which is how they were cut to read from the floor
      outer += box(0.1, 0);
      inner += box(0.2, 0.02);
      floor += box(0.31, 0.04);
    }
  }
  const hole = domeRadius(OCULUS) * R;
  return svg(
    'class="dome-art" viewBox="-300 -300 600 600"',
    `<g fill="none" stroke="${EDGE}"><circle r="299"/><circle r="${n(domeRadius(ROWS[0]) * R)}"/>` +
      `<path class="coffer" d="${outer}" fill="${SHADE}"/><path class="coffer" d="${inner}" opacity=".75"/>` +
      `<path class="coffer" d="${floor}" fill="var(--coffer)" stroke="none"/>` +
      `<circle r="${n(domeRadius(ROWS[5]) * R)}"/></g>` +
      `<circle r="${n(hole)}" fill="var(--oculus)" stroke="${GILT}" stroke-width="2"/>`,
  );
}

/** A laurel wreath, open at the top, around whatever stands in its middle. */
export function laurel(pairs = 12): string {
  let leaves = '';
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    // from the tie at the bottom, up each side
    const a = Math.PI / 2 + 0.16 + t * (Math.PI * 0.8);
    const size = 15 - t * 4;
    for (const out of [1, -1]) {
      const r = 42 + out * 3.2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      const turn = (a * 180) / Math.PI + 90 + out * 26;
      leaves += `<path d="M0 0Q${n(size * 0.45)} ${n(-size * 0.36)} ${n(size)} 0Q${n(size * 0.45)} ${n(size * 0.36)} 0 0" transform="translate(${at(x, y)}) rotate(${n(turn)})"/>`;
    }
  }
  const side = `<g fill="var(--color-laurel)">${leaves}<path d="M-6 41.5A42 42 0 0 1 -25 -33.5" fill="none" stroke="var(--color-laurel)" stroke-width="1.1"/></g>`;
  return svg(
    'class="laurel-art" viewBox="-56 -52 112 108"',
    `${side}<g transform="scale(-1 1)">${side}</g>` +
      `<path d="M-5 46L0 41L5 46M0 41V47" fill="none" stroke="${TAENIA}" stroke-width="2" stroke-linecap="round"/>`,
  );
}

/** A drawing as an element, for the parts of the page that build plain DOM. */
export function artEl(markup: string, cls = ''): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = `temple-piece ${cls}`.trim();
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = markup;
  return el;
}
