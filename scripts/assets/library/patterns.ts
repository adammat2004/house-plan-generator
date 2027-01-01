import sharp from "sharp";

/**
 * Pictures drawn for the library: prints for the walls, and the designs of
 * the rugs. All original, drawn as SVG and turned into pixels here.
 */

const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/** A repeatable stream of numbers between 0 and 1. */
function stream(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Woven speckle over a rug, so it reads as wool close up. */
const pile = (w: number, h: number, seed: number, strength = 0.16) =>
  `<filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.55 0.7" numOctaves="2" seed="${seed}"/><feColorMatrix type="matrix" values="0 0 0 0 0.25  0 0 0 0 0.2  0 0 0 0 0.15  0.9 0.9 0 0 -0.62"/></filter><rect width="${w}" height="${h}" filter="url(#n)" opacity="${strength * 3}"/>`;

const diamond = (x: number, y: number, rx: number, ry: number, fill: string, extra = "") => `<path d="M${x} ${y - ry}L${x + rx} ${y}L${x} ${y + ry}L${x - rx} ${y}Z" fill="${fill}" ${extra}/>`;

function persian(ground: string, border: string, light: string, dark: string, seed: number): string {
  const [w, h] = [768, 544];
  const r = stream(seed);
  let out = `<rect width="${w}" height="${h}" fill="${border}"/><rect x="14" y="14" width="${w - 28}" height="${h - 28}" fill="none" stroke="${light}" stroke-width="5"/>`;
  out += `<rect x="78" y="78" width="${w - 156}" height="${h - 156}" fill="${ground}" stroke="${light}" stroke-width="6"/>`;
  const flower = (x: number, y: number, s: number, a: string, b: string) =>
    Array.from({ length: 8 }, (_, i) => `<ellipse cx="${x + Math.cos((i * Math.PI) / 4) * s}" cy="${y + Math.sin((i * Math.PI) / 4) * s}" rx="${s * 0.5}" ry="${s * 0.5}" fill="${a}"/>`).join("") + `<circle cx="${x}" cy="${y}" r="${s * 0.55}" fill="${b}"/>`;
  for (let i = 0; i < 17; i++) for (const y of [46, h - 46]) out += i % 2 ? diamond(48 + i * 42, y, 12, 14, light) : flower(48 + i * 42, y, 11, dark, light);
  for (let i = 1; i < 11; i++) for (const x of [46, w - 46]) out += i % 2 ? diamond(x, 48 + i * 44.8, 14, 12, light) : flower(x, 48 + i * 44.8, 11, dark, light);
  for (let i = 0; i < 15; i++) for (let j = 0; j < 9; j++) if (r() > 0.25) {
    const [x, y] = [108 + i * 39.5, 104 + j * 42];
    if (((x - w / 2) / 190) ** 2 + ((y - h / 2) / 125) ** 2 > 1) out += r() > 0.5 ? flower(x, y, 6, light, dark) : diamond(x, y, 6, 9, dark);
  }
  for (const [k, fill] of [[1, dark], [0.86, light], [0.78, border], [0.5, ground], [0.42, light], [0.34, dark]] as const) out += `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${182 * k}" ry="${116 * k}" fill="${fill}"/>`;
  for (let i = 0; i < 12; i++) out += flower(w / 2 + Math.cos((i * Math.PI) / 6) * 116, h / 2 + Math.sin((i * Math.PI) / 6) * 73, 9, light, dark);
  return svg(w, h, out + flower(w / 2, h / 2, 22, light, border) + pile(w, h, seed));
}

function berber(): string {
  const [w, h] = [768, 544];
  let lines = "";
  for (let i = -6; i < 14; i++) {
    lines += `<path d="M${i * 96} 0L${i * 96 + 544} 544" /><path d="M${i * 96 + 544} 0L${i * 96} 544"/>`;
  }
  return svg(w, h, `<rect width="${w}" height="${h}" fill="#ede5d6"/><g stroke="#4a4038" stroke-width="6" fill="none" stroke-linecap="round" stroke-dasharray="15 3">${lines}</g>${pile(w, h, 7, 0.22)}`);
}

function stripes(colours: string[], widths: number[], seed: number): string {
  const [w, h] = [768, 544];
  let [x, i, out] = [0, 0, ""];
  while (x < w) {
    const k = widths[i % widths.length];
    out += `<rect x="${x}" width="${k + 1}" height="${h}" fill="${colours[i % colours.length]}"/>`;
    x += k;
    i++;
  }
  return svg(w, h, out + pile(w, h, seed, 0.14));
}

function abstractRug(): string {
  const [w, h] = [768, 544];
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="#dcd5c9"/><path d="M0 0H330C360 150 210 190 180 300S60 430 0 420Z" fill="#8d9087"/><path d="M768 544H360C370 430 520 420 540 300S690 190 768 210Z" fill="#b79d82"/><path d="M430 0C400 120 560 130 600 60L640 0Z" fill="#3f4246"/><path d="M210 544C230 470 330 450 350 360S480 250 560 280" fill="none" stroke="#f4efe6" stroke-width="7"/><circle cx="420" cy="215" r="58" fill="none" stroke="#3f4246" stroke-width="5"/>${pile(w, h, 3, 0.13)}`,
  );
}

function medallion(): string {
  const [w, h] = [768, 544];
  const rows = Array.from({ length: 7 }, (_, j) => {
    const y = 44 + j * 76;
    return Array.from({ length: 9 }, (_, i) => diamond(48 + i * 84, y, 34, 30, j % 2 ? "#c4744f" : "#46616a") + diamond(48 + i * 84, y, 21, 18, "#ecdcc0") + diamond(48 + i * 84, y, 9, 8, j % 2 ? "#46616a" : "#d6a54a")).join("");
  }).join("");
  return svg(w, h, `<rect width="${w}" height="${h}" fill="#e6d3b3"/>${rows}<rect x="6" y="6" width="${w - 12}" height="${h - 12}" fill="none" stroke="#8d4a33" stroke-width="12"/>${pile(w, h, 9, 0.18)}`);
}

function check(a: string, b: string, n: number): string {
  const [w, h] = [768, 544];
  const s = w / n;
  let out = `<rect width="${w}" height="${h}" fill="${a}"/>`;
  for (let i = 0; i < n; i++) for (let j = 0; j < h / s; j++) if ((i + j) % 2) out += `<rect x="${i * s}" y="${j * s}" width="${s}" height="${s}" rx="5" fill="${b}"/>`;
  return svg(w, h, out + pile(w, h, 5, 0.2));
}

/** Plaited rings, like a jute rug or a woven tray. Fits a square or a circle. */
function plaited(a: string, b: string, c: string): string {
  let out = `<rect width="640" height="640" fill="${b}"/>`;
  for (let r = 316; r > 4; r -= 13) {
    out += `<circle cx="320" cy="320" r="${r}" fill="none" stroke="${(r / 13) % 5 < 1 ? c : a}" stroke-width="11"/><circle cx="320" cy="320" r="${r}" fill="none" stroke="${b}" stroke-width="10" stroke-dasharray="2.5 7" opacity="0.75"/>`;
  }
  return svg(640, 640, out);
}

/** A cane or rattan weave that repeats. */
function cane(): string {
  let out = `<rect width="256" height="256" fill="#8f7146"/>`;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const over = (i + j) % 2;
    out += over ? `<rect x="${i * 32 + 2}" y="${j * 32 + 5}" width="30" height="22" rx="7" fill="#d9b980"/><path d="M${i * 32 + 4} ${j * 32 + 12}h26M${i * 32 + 4} ${j * 32 + 19}h26" stroke="#bb9759" stroke-width="2"/>` : `<rect x="${i * 32 + 5}" y="${j * 32 + 2}" width="22" height="30" rx="7" fill="#cba86c"/><path d="M${i * 32 + 12} ${j * 32 + 4}v26M${i * 32 + 19} ${j * 32 + 4}v26" stroke="#ac8850" stroke-width="2"/>`;
  }
  return svg(256, 256, out);
}

/* Prints for the walls: 4:3 or square, each with a pale mount round it. */
const paper = (seed: number, w: number, h: number) => `<filter id="p" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.02 0.03" numOctaves="4" seed="${seed}"/><feColorMatrix values="0 0 0 0 0.3 0 0 0 0 0.25 0 0 0 0 0.2 0 0 0 0.55 -0.22"/></filter><rect width="${w}" height="${h}" filter="url(#p)" opacity="0.4"/>`;

const PRINTS: Record<string, () => string> = {
  shapes: () => svg(640, 480, `<rect width="640" height="480" fill="#efe7da"/><circle cx="235" cy="205" r="120" fill="#c2714f"/><path d="M300 480V250a115 115 0 0 1 230 0V480Z" fill="#2f4a4d"/><path d="M90 480c0-90 60-150 150-150s150 60 150 150Z" fill="#d9a35b"/><circle cx="500" cy="105" r="42" fill="#e4c9a6"/>${paper(2, 640, 480)}`),
  lines: () => svg(480, 640, `<rect width="480" height="640" fill="#f3efe7"/><path d="M240 96c-70 0-104 58-92 118 8 42-26 60-18 96 10 44 66 26 62 80-4 60-90 76-92 170M240 96c70 0 118 66 96 132-14 42 20 66 6 104-18 48-92 40-84 98 8 56 88 62 100 130M196 236c14-14 34-14 46 0M270 232c12-12 32-10 42 4M246 250c-4 30-18 40-2 48M216 330c20 14 42 12 58-2" fill="none" stroke="#2c2a28" stroke-width="5" stroke-linecap="round"/><circle cx="350" cy="150" r="54" fill="#d9a88c" opacity="0.7"/>${paper(4, 480, 640)}`),
  leaves: () => {
    let out = `<rect width="480" height="640" fill="#f2eee3"/>`;
    const sprig = (x: number, y: number, n: number, k: number, fill: string) => {
      out += `<path d="M${x} ${y}q${20 * k} ${-n * 22} ${6 * k} ${-n * 46}" fill="none" stroke="${fill}" stroke-width="5"/>`;
      for (let i = 1; i <= n; i++) for (const side of [-1, 1]) {
        const [cx, cy] = [x + 11 * k, y - i * 44];
        out += `<path d="M${cx} ${cy}q${side * 34} ${-52} ${side * 88} ${-40}q${side * -18} ${46} ${side * -88} 40Z" fill="${fill}" opacity="${0.78 + 0.2 * (i % 2)}"/>`;
      }
    };
    sprig(240, 590, 10, 1, "#5c7356");
    return svg(480, 640, out + paper(6, 480, 640));
  },
  sea: () => svg(640, 480, `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9cfd9"/><stop offset="0.45" stop-color="#ecdcc8"/><stop offset="0.5" stop-color="#6f98a6"/><stop offset="0.8" stop-color="#9fc0c4"/><stop offset="0.82" stop-color="#efe4cf"/><stop offset="1" stop-color="#dfcaa6"/></linearGradient></defs><rect width="640" height="480" fill="url(#s)"/><g stroke="#f7f4ec" fill="none" opacity="0.85"><path stroke-width="7" d="M0 388q80-16 160 0t160 0 160 0 160 0"/><path stroke-width="3" d="M0 330q60-9 120 0t120 0 120 0 120 0 120 0 120 0M40 292q60-7 120 0t120 0 120 0 120 0 120 0"/></g><circle cx="470" cy="120" r="34" fill="#f8ecd6"/>${paper(8, 640, 480)}`),
  hills: () => svg(640, 480, `<rect width="640" height="480" fill="#e9d5bd"/><circle cx="440" cy="150" r="56" fill="#f5ead8"/><path d="M0 260q120-90 250-20t390-60v300H0Z" fill="#b7a89a"/><path d="M0 320q160-90 320-10t320-40v210H0Z" fill="#7f8579"/><path d="M0 390q180-70 330-10t310-20v120H0Z" fill="#4c594f"/>${paper(10, 640, 480)}`),
  blocks: () => svg(640, 640, `<rect width="640" height="640" fill="#e8e3da"/><rect x="60" y="70" width="230" height="330" fill="#22262a"/><rect x="310" y="70" width="270" height="150" fill="#b9b2a5"/><rect x="310" y="240" width="130" height="330" fill="#8a6f55"/><rect x="460" y="240" width="120" height="160" fill="#d8cdbb"/><rect x="60" y="420" width="230" height="150" fill="#c7a77b"/><rect x="460" y="420" width="120" height="150" fill="#22262a"/>${paper(12, 640, 640)}`),
  sunburst: () => svg(480, 640, `<rect width="480" height="640" fill="#eddcbb"/><g>${[230, 184, 138, 92, 46].map((r, i) => `<path d="M${240 - r} 400a${r} ${r} 0 0 1 ${2 * r} 0Z" fill="${["#c65d3b", "#e09f3e", "#f0d8a0", "#2a6f73", "#173f46"][i]}"/>`).join("")}</g><g fill="none" stroke="#173f46" stroke-width="16"><path d="M20 430h440M20 466h440M20 502h440" opacity="0.9"/></g>${paper(14, 480, 640)}`),
  map: () => svg(640, 480, `<rect width="640" height="480" fill="#33383b"/><g fill="none" stroke="#c9b58d" stroke-width="2.4">${Array.from({ length: 13 }, (_, i) => `<path d="M${-40 + i * 6} ${470 - i * 34}C${140 + i * 9} ${330 - i * 32} ${260 + i * 12} ${520 - i * 40} ${430} ${360 - i * 24}S${650} ${330 - i * 26} 700 ${240 - i * 22}"/>`).join("")}</g><circle cx="430" cy="215" r="7" fill="#d1613b"/>`),
};

const RUGS: Record<string, () => string> = {
  persian_red: () => persian("#8c3b32", "#2f3d52", "#e2cfa8", "#2a2f3e", 11),
  persian_blue: () => persian("#5d7687", "#d8cbb3", "#efe6d4", "#3a4a58", 23),
  berber,
  coastal_stripe: () => stripes(["#eef0ea", "#8fabb9", "#eef0ea", "#c3d2d8"], [64, 26, 34, 14], 5),
  flatweave: () => stripes(["#d9cdb8", "#a7593f", "#d9cdb8", "#3d4c4c", "#d9cdb8", "#c08d3f"], [70, 20, 12, 34, 12, 20], 6),
  abstract: abstractRug,
  medallion,
  check: () => check("#e9e2d4", "#b9ab95", 12),
  plaited: () => plaited("#c6a469", "#8c6a3b", "#a67c43"),
  cane,
};

/** A pattern as a PNG. */
export async function pattern(name: string): Promise<Uint8Array> {
  const make = PRINTS[name] ?? RUGS[name];
  if (!make) throw new Error(`No picture called ${name}`);
  return sharp(Buffer.from(make())).png().toBuffer();
}
