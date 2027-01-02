import * as THREE from "three";
import type { Cover, Kit } from "./kit";
import * as C from "./covers";
import * as M from "./makers";
import * as B from "./bathroom";

/**
 * How each design in src/domain/furniture/designs.ts is made: modelled here,
 * taken from Poly Haven, or ("made") one of the pieces already published by
 * ADR 0012, which only gets a picture for the picker.
 */

type Make = (k: Kit) => void;

export type Piece =
  | { make: Make }
  | { polyhaven: string; turns?: 0 | 1 | 2 | 3; /** Largest number of triangles kept. */ tris?: number; /** What it's mostly made of. */ part?: Cover["part"] }
  | { made: string };

const make = (m: Make): Piece => ({ make: m });
const ph = (polyhaven: string, more: { turns?: 0 | 1 | 2 | 3; tris?: number; part?: Cover["part"] } = {}): Piece => ({ polyhaven, ...more });
const made = (kind: string): Piece => ({ made: kind });

/* The cloths each style is dressed in. */
const chalk = C.linen("#e9e4da");
const oat = C.linen("#d9cdb9");
const grey = C.herringbone("#b9b8b2");
const charcoal = C.linen("#54575a");
const cream = C.boucle("#efe7d9");
const tan = C.leather("#a0683c");
const black = C.leather("#2e2a28");
const mustard = C.herringbone("#c2913c");
const teal = C.velvet("#2f5a5c");
const green = C.velvet("#3f5a45");
const rust = C.velvet("#a5573a");
const pillow = (c: Cover): Cover => ({ ...c, part: "cushion" });
const bedding = (colour: string): Cover => C.cotton(colour, "duvet");
const throwOf = (c: Cover): Cover => ({ ...c, part: "cushion" });
const SEA = C.linen("#8fa9b5");

/* ---------- Sofas and chairs in families ---------- */

const sofaLooks = (w: number, seats: number): Record<string, Make> => ({
  modular: M.sofa({ w, d: 0.95, h: 0.74, seats, arm: "block", fabric: C.linen("#a7a9a8"), leg: "plinth", legCover: C.dark("#232323", 0.8), seat: 0.4, pillows: [pillow(charcoal), pillow(chalk)] }),
  slim: M.sofa({ w, d: 0.86, h: 0.82, seats, arm: "slim", fabric: C.herringbone("#cfcdc5"), leg: "splay", legCover: C.PALE_OAK, pillows: [pillow(C.linen("#9fb0a5")), pillow(chalk)] }),
  slipcover: M.sofa({ w, d: 0.95, h: 0.86, seats, arm: "round", fabric: C.linen("#ece6da"), skirt: true, pillows: [pillow(SEA), pillow(C.linen("#d8c8ab"))] }),
  boucle: M.sofa({ w, d: 1, h: 0.8, seats, arm: "round", fabric: cream, leg: "bun", legCover: C.OAK, seat: 0.43, pillows: [pillow(C.knit("#c98a6a")), pillow(C.teddy("#d8c3a5")), ...(seats > 2 ? [pillow(C.linen("#a9826a"))] : [])], throwOver: throwOf(C.knit("#cbb08e")) }),
  retro: M.sofa({ w, d: 0.84, h: 0.82, seats, arm: "wood", fabric: mustard, leg: "splay", legCover: C.WALNUT, tufted: true, pillows: [pillow(C.herringbone("#3f6664"))] }),
});
const three = sofaLooks(2.2, 3);
const two = sofaLooks(1.6, 2);

const shell = (colour: string, leg: M.LegStyle = "splay", frame = C.OAK): M.ChairLook => ({ back: "shell", frame, seat: C.body(colour, 0.55), leg });
const chairs: Record<string, M.ChairLook> = {
  "shell-black": shell("#2b2c2e", "metal", C.BLACK_METAL),
  "shell-white": shell("#ecebe6"),
  wishbone: { back: "wishbone", frame: C.PALE_OAK, seat: C.JUTE, leg: "taper", h: 0.8, w: 0.5, d: 0.52 },
  metal: { back: "slats", frame: { ...C.metal("#5d6164", 0.5), part: "metal" }, seat: C.RUSTIC, leg: "metal", h: 0.84, w: 0.45 },
  spindle: { back: "spindles", frame: C.paint("#eeeae0"), seat: C.paint("#eeeae0"), leg: "splay", h: 0.88, w: 0.45 },
  "painted-blue": { back: "slats", frame: C.paint("#7f98a6"), seat: C.JUTE, leg: "block", h: 0.98, w: 0.5, d: 0.52 },
  cane: { back: "cane", frame: C.PALE_OAK, seat: chalk, leg: "taper", h: 0.86 },
  boucle: { back: "curved", frame: C.OAK, seat: cream, leg: "taper", h: 0.8, w: 0.5, d: 0.52 },
  "padded-walnut": { back: "padded", frame: C.WALNUT, seat: mustard, leg: "splay", h: 0.84 },
  buttoned: { back: "padded", frame: C.DARK_WOOD, seat: C.velvet("#7d3f36"), leg: "turned", h: 0.97, d: 0.54 },
};
const chair = (name: string) => M.chair(chairs[name]);

/* ---------- Dining ---------- */

type Top = Omit<M.TableLook, "w" | "d" | "h">;
const tops: Record<string, [Top, string]> = {
  modern: [{ top: C.BLACK_OAK, base: "sled", baseCover: C.BLACK_METAL }, "shell-black"],
  wishbone: [{ top: C.PALE_OAK, base: "splay" }, "wishbone"],
  steel: [{ top: C.RUSTIC, base: "cross", baseCover: C.BLACK_METAL, thick: 0.045 }, "metal"],
  farmhouse: [{ top: C.OAK, base: "turned", baseCover: C.paint("#eeeae0") }, "spindle"],
  cane: [{ top: C.WHITEWASH, base: "legs" }, "cane"],
  boucle: [{ shape: "oval", top: C.OAK, base: "slab" }, "boucle"],
  walnut: [{ top: C.WALNUT, base: "splay" }, "padded-walnut"],
  classic: [{ top: C.DARK_WOOD, base: "turned" }, "buttoned"],
};
const dining = (w: number, d: number, perSide: number) =>
  Object.fromEntries(Object.entries(tops).map(([name, [top, seat]]) => [name, make(M.diningSet(w, d, perSide, top, chair(seat)))]));
const four = dining(1.4, 1.7, 2);
const six = dining(1.9, 1.8, 3);
const long = (top: Top, seat: string) => make(M.diningSet(2.6, 1.9, 4, top, chair(seat)));
const round = (top: Omit<Top, "shape">, seat: string, w = 1.85) => make(M.diningSet(w, w, 0, { ...top, shape: "round" }, chair(seat), 4));

/* ---------- Storage in families ---------- */

type Look = Omit<M.CabinetLook, "w" | "d" | "h" | "columns">;
const looks: Record<string, Look & { front: M.Front }> = {
  black: { front: "slab", body: C.BLACK_OAK, leg: "plinth", legCover: C.dark() },
  reededBlack: { front: "reeded", body: C.BLACK_OAK, leg: "plinth", legCover: C.dark() },
  pale: { front: "slab", body: C.PALE_OAK, leg: "splay" },
  steel: { front: "slab", body: C.RUSTIC, leg: "metal", legCover: C.BLACK_METAL, knob: "bar", knobCover: C.BLACK_METAL },
  painted: { front: "shaker", body: C.paint("#e9e4d8"), top: C.OAK, leg: "block", legH: 0.1, knob: "cup", knobCover: C.BRONZE },
  cane: { front: "cane", body: C.WHITEWASH, leg: "taper", knob: "knob" },
  oak: { front: "reeded", body: C.OAK, leg: "plinth", legCover: C.dark() },
  sage: { front: "shaker", body: C.paint("#94a38a"), leg: "plinth", legCover: C.dark(), knob: "knob" },
  forest: { front: "reeded", body: C.paint("#3f5a49"), leg: "plinth", legCover: C.dark(), knob: "knob" },
  reeded: { front: "reeded", body: C.OAK, leg: "plinth", legCover: C.OAK },
  walnut: { front: "slatted", body: C.WALNUT, leg: "splay" },
  classic: { front: "shaker", body: C.DARK_WOOD, leg: "bun", legH: 0.07, knob: "knob", cornice: true },
};
const unit = (look: string, w: number, d: number, h: number, columns: (front: M.Front) => M.CabinetLook["columns"], more: Partial<M.CabinetLook> = {}): Make => {
  const { front, ...rest } = looks[look];
  return M.cabinet({ w, d, h, ...rest, columns: columns(front), ...more });
};
const doors = (n: number) => (f: M.Front): M.CabinetLook["columns"] => Array.from({ length: n }, () => [[f, 1]]);
const drawers = (rows: number, cols = 1) => (f: M.Front): M.CabinetLook["columns"] => Array.from({ length: cols }, () => Array.from({ length: rows }, (): [M.Front, number] => [f, 1]));
/** A TV unit with its screen: doors either side of an open middle. */
const tvUnit = (look: string, w: number, d: number, h: number) =>
  make((k) => {
    unit(look, w, d, h, (f) => [[[f, 1]], [["open", 1]], [[f, 1]]])(k);
    M.tv(k, Math.min(1.25, w * 0.76), h);
  });
const sideboard = (look: string, w: number, d: number, h: number, more?: Partial<M.CabinetLook>) =>
  make(unit(look, w, d, h, (f) => [[[f, 1]], [[f, 1], [f, 1], [f, 1]], [[f, 1]]], { widths: [1.1, 0.9, 1.1], ...more }));
const bedside = (look: string, h: number) => make(unit(look, 0.45, 0.4, h, (f) => [[["open", 1], [f, 1]]]));
const chest = (look: string, w: number, d: number, h: number, more?: Partial<M.CabinetLook>) => make(unit(look, w, d, h, drawers(4), more));

/** Tall doors, over a row of drawers for the more old-fashioned ones. */
const wardrobe = (look: string, w: number, d: number, h: number, more: Partial<M.CabinetLook> = {}, across = 2, drawer = false) =>
  make(unit(look, w, d, h, (f) => Array.from({ length: across }, (): Array<[M.Front, number]> => (drawer ? [[f, 0.16], [f, 1]] : [[f, 1]])), more));

/* ---------- Beds ---------- */

const bedLooks: Record<string, Omit<M.BedLook, "w" | "d">> = {
  platform: { head: "soft", frame: C.linen("#8b8e90"), duvet: bedding("#e4e5e6"), pillows: [pillow(charcoal)], leg: "plinth", headH: 0.95, throwOver: throwOf(C.linen("#5c6063")) },
  slatted: { head: "slats", frame: C.PALE_OAK, duvet: bedding("#eef0ee"), pillows: [pillow(C.linen("#a9b8ad"))], throwOver: throwOf(C.knit("#cfd3cc")), headH: 1 },
  iron: { head: "metal", frame: C.BLACK_METAL, duvet: bedding("#c9c6bf"), pillows: [pillow(C.linen("#77726a"))], throwOver: throwOf(C.linen("#5c5a55")), leg: "none", headH: 1.15 },
  panelled: { head: "panel", frame: C.paint("#efece3"), duvet: bedding("#e3e6e4"), pillows: [pillow(C.linen("#9db0bb"))], throwOver: throwOf(C.linen("#c4b393")), footboard: true, leg: "block", headH: 1.15 },
  cane: { head: "cane", frame: C.WHITEWASH, duvet: bedding("#f1efe8"), pillows: [pillow(SEA)], throwOver: throwOf(C.linen("#a9c0ca")), headH: 1.1 },
  winged: { head: "wings", frame: cream, duvet: bedding("#eadfce"), pillows: [pillow(C.knit("#c98a6a")), pillow(C.teddy("#dcc9ad"))], throwOver: throwOf(C.knit("#b9785a")), leg: "bun", headH: 1.2 },
  walnut: { head: "panel", frame: C.WALNUT, duvet: bedding("#e6ddc9"), pillows: [pillow(mustard)], throwOver: throwOf(C.herringbone("#3f6664")), leg: "splay", headH: 0.95 },
  tufted: { head: "tufted", frame: green, duvet: bedding("#ece5d8"), pillows: [pillow(C.velvet("#7d3f36")), pillow(C.velvet("#b99a5a"))], throwOver: throwOf(C.velvet("#5a6f5d")), leg: "bun", headH: 1.25 },
  arch: { head: "arch", frame: C.linen("#d8c6ac"), duvet: bedding("#f0e7da"), pillows: [pillow(C.linen("#b9785a"))], throwOver: throwOf(C.knit("#d8bfa0")), leg: "bun", headH: 1.2 },
};
const bed = (look: string, w: number, d: number) => make(M.bed({ ...bedLooks[look], w, d }));

/** A desk with its chair pushed in at the front; the desk stands at the back of the footprint. */
const desk = (w: number, d: number, build: (k: Kit, z: number) => void, seat: string) =>
  make((k) => {
    k.placed([0, 0, -d / 2 + 0.3], 0, () => build(k, 0));
    k.placed([0, 0, d / 2 - 0.28], 180, () => chair(seat)(k));
  });
const deskTop = (w: number, top: Cover, base: M.Base, baseCover?: Cover) => (k: Kit) => M.table({ w, d: 0.6, h: 0.75, top, base, baseCover })(k);

const dressing = (w: number, d: number, h: number, look: string, kind: "round" | "arch", frame: Cover) =>
  make((k) => {
    unit(look, w, d, 0.76, () => [[["slab", 1]], [["slab", 1]]], { leg: look === "classic" ? "turned" : look === "black" ? "metal" : "taper", legH: 0.62, legCover: undefined, cornice: false, knob: "knob" })(k);
    const mh = h - 0.76;
    k.placed([0, 0.76, -d / 2 + 0.05], 0, () => M.mirror(kind === "round" ? mh : 0.5, mh, kind, frame)(k));
  });

const vanity = (w: number, d: number, h: number, look: string, top: Cover, bowl: boolean) =>
  make((k) => {
    const rim = bowl ? h - 0.12 : h - 0.02;
    unit(look, w, d, rim, doors(2), { top, cornice: false })(k);
    if (bowl) k.turned([[0, 0], [0.09, 0], [0.18, 0.09], [0.185, 0.12], [0.175, 0.12], [0.08, 0.015], [0, 0.012]], C.ceramic("#f5f3ee"), [0, rim, 0.02], undefined, 36);
    else k.turned([[0.17, 0.001], [0.19, 0.012], [0.18, 0.018], [0.16, 0.012], [0.1, 0.004], [0, 0.003]], C.ceramic("#f7f6f2"), [0, rim, 0.02], undefined, 36, [1.15, 1, 0.8]);
    const [y, z] = [rim, -d / 2 + 0.06];
    k.tube([[0, y, z], [0, y + 0.14, z], [0, y + 0.18, z + 0.04], [0, y + 0.16, z + 0.12]], 0.009, look === "reededBlack" ? C.BLACK_METAL : C.BRASS);
  });

const stand = (w: number, d: number, h: number, look: string, top: Cover, bowls: 1 | 2, kind: "round" | "square" | "let-in") =>
  make(B.washstand(w, d, h, (rim) => unit(look, w, d, rim, doors(bowls === 2 ? 4 : 2), { top, cornice: false }), { bowls, kind }));
const towel = (colour: string) => C.boucle(colour, "linen");

const fridge = (w: number, d: number, h: number, colour: string, retro: boolean) =>
  make((k) => {
    const cover = C.body(colour, 0.25);
    k.box([w, h - 0.04, d - 0.06], cover, [0, h / 2 + 0.02, -0.03], undefined, retro ? 0.06 : 0.01);
    if (retro) {
      const split = h * 0.68;
      k.box([w - 0.01, split - 0.06, 0.06], cover, [0, (split + 0.05) / 2, d / 2 - 0.04], undefined, 0.028);
      k.box([w - 0.01, h - split - 0.03, 0.06], cover, [0, (split + h) / 2 - 0.005, d / 2 - 0.04], undefined, 0.028);
      for (const [a, b] of [[split - 0.42, split - 0.12], [split + 0.12, split + 0.3]] as const) k.tube([[-w / 2 + 0.07, a, d / 2 - 0.012], [-w / 2 + 0.07, a + 0.02, d / 2 - 0.002], [-w / 2 + 0.07, b - 0.02, d / 2 - 0.002], [-w / 2 + 0.07, b, d / 2 - 0.012]], 0.01, C.CHROME);
    } else for (const s of [-1, 1]) {
      k.box([w / 2 - 0.006, h - 0.08, 0.03], cover, [(s * w) / 4, h / 2 + 0.01, d / 2 - 0.035], undefined, 0.006);
      k.box([0.018, h * 0.42, 0.018], C.STEEL, [s * 0.035, h * 0.55, d / 2 - 0.01]);
    }
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box([0.05, 0.05, 0.05], C.dark(), [x * (w / 2 - 0.08), 0.025, z * (d / 2 - 0.12)]);
  });

const cooker = (w: number, d: number, h: number, colour: string) =>
  make((k) => {
    const cover = C.body(colour, 0.3);
    k.box([w, h - 0.12, d - 0.05], cover, [0, h / 2 + 0.01, -0.025], undefined, 0.006);
    k.box([w - 0.06, 0.08, d - 0.12], C.dark(), [0, 0.04, -0.02]);
    k.box([w, 0.05, d], C.dark("#202224", 0.35), [0, h - 0.028, 0], undefined, 0.008);
    for (const [x, dw] of [[-w / 4 - 0.005, w / 2 - 0.035], [w / 4 + 0.005, w / 2 - 0.035]] as const) {
      k.box([dw, 0.5, 0.03], cover, [x, 0.4, d / 2 - 0.04], undefined, 0.008);
      k.box([dw - 0.12, 0.2, 0.006], C.SCREEN, [x, 0.42, d / 2 - 0.024]);
      k.rod([x - dw / 2 + 0.05, 0.62, d / 2 - 0.006], [x + dw / 2 - 0.05, 0.62, d / 2 - 0.006], 0.01, C.BRASS);
    }
    for (let i = 0; i < 6; i++) k.rod([-w / 2 + 0.12 + (i * (w - 0.24)) / 5, 0.76, d / 2 - 0.05], [-w / 2 + 0.12 + (i * (w - 0.24)) / 5, 0.76, d / 2 - 0.012], 0.02, C.BRASS, 0.018);
    for (let i = 0; i < 3; i++) for (const z of [-0.13, 0.13]) {
      const x = (i - 1) * (w / 3);
      k.add(ring(0.075, 0.006), C.dark("#141516", 0.6), [x, h - 0.003 - 0.0, z]);
      for (const a of [0, 90]) k.box([0.2, 0.012, 0.012], C.dark("#141516", 0.6), [x, h - 0.006, z], [0, a, 0], 0);
    }
  });

const ring = (r: number, t: number) => new THREE.TorusGeometry(r, t, 6, 24).rotateX(Math.PI / 2);

const bunk = (w: number, d: number, h: number, frame: Cover) =>
  make((k) => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box([0.06, h, 0.06], frame, [x * (w / 2 - 0.03), h / 2, z * (d / 2 - 0.03)]);
    for (const [y, colour] of [[0.32, "#e2e6e6"], [1.22, "#d9c9b1"]] as const) {
      for (const x of [-1, 1]) k.box([0.03, 0.12, d - 0.12], frame, [x * (w / 2 - 0.03), y, 0]);
      for (const z of [-1, 1]) for (const dy of [0, 0.2, 0.34]) k.box([w - 0.12, dy ? 0.05 : 0.12, 0.03], frame, [0, y + dy, z * (d / 2 - 0.03)]);
      k.cushion([w - 0.1, 0.13, d - 0.12], C.cotton("#f4f1ea"), [0, y + 0.08, 0], undefined, 0.006, 0.04);
      k.cushion([w - 0.09, 0.11, d * 0.62], bedding(colour), [0, y + 0.13, d * 0.16], undefined, 0.02, 0.045);
      k.cushion([w - 0.3, 0.1, 0.36], C.cotton("#fbf9f4"), [0, y + 0.2, -d / 2 + 0.28], [6, 0, 0], 0.035, 0.045);
    }
    for (const x of [-1, 1]) for (const y of [1.44, 1.58]) k.box([0.025, 0.05, x > 0 ? d - 0.62 : d - 0.12], frame, [x * (w / 2 - 0.03), y, x > 0 ? -0.25 : 0]);
    for (const z of [d / 2 - 0.12, d / 2 - 0.48]) k.box([0.03, h - 0.1, 0.05], frame, [w / 2 + 0.0, (h - 0.1) / 2, z]);
    for (let y = 0.28; y < 1.4; y += 0.26) k.rod([w / 2, y, d / 2 - 0.12], [w / 2, y, d / 2 - 0.48], 0.014, frame);
  });

const cot = (w: number, d: number, h: number, frame: Cover) =>
  make((k) => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box([0.045, h, 0.045], frame, [x * (w / 2 - 0.0225), h / 2, z * (d / 2 - 0.0225)], undefined, 0.012);
    for (const y of [0.26, h - 0.06]) {
      for (const x of [-1, 1]) k.box([0.03, 0.045, d - 0.09], frame, [x * (w / 2 - 0.0225), y, 0]);
      for (const z of [-1, 1]) k.box([w - 0.09, 0.045, 0.03], frame, [0, y, z * (d / 2 - 0.0225)]);
    }
    for (const x of [-1, 1]) for (let i = 1; i < 15; i++) k.rod([x * (w / 2 - 0.0225), 0.26, -d / 2 + (d * i) / 15], [x * (w / 2 - 0.0225), h - 0.06, -d / 2 + (d * i) / 15], 0.007, frame, 0.007, 7);
    for (const z of [-1, 1]) for (let i = 1; i < 8; i++) k.rod([-w / 2 + (w * i) / 8, 0.26, z * (d / 2 - 0.0225)], [-w / 2 + (w * i) / 8, h - 0.06, z * (d / 2 - 0.0225)], 0.007, frame, 0.007, 7);
    k.cushion([w - 0.09, 0.11, d - 0.09], C.cotton("#f6f3ec"), [0, 0.35, 0], undefined, 0.006, 0.03);
    k.cushion([w - 0.12, 0.05, d * 0.55], bedding("#dfe3da"), [0, 0.42, d * 0.17], undefined, 0.015, 0.02);
  });

const piano = (w: number, d: number, h: number, wood: Cover) =>
  make((k) => {
    const back = d - 0.27;
    k.box([w, h - 0.03, back], wood, [0, (h - 0.03) / 2, -d / 2 + back / 2], undefined, 0.008);
    k.box([w + 0.02, 0.03, back + 0.02], wood, [0, h - 0.015, -d / 2 + back / 2 + 0.005], undefined, 0.008);
    k.box([w, 0.1, 0.27], wood, [0, 0.66, d / 2 - 0.135], undefined, 0.01);
    for (const s of [-1, 1]) {
      k.box([0.05, 0.12, 0.26], wood, [s * (w / 2 - 0.025), 0.75, d / 2 - 0.14], undefined, 0.02);
      k.box([0.06, 0.62, 0.06], wood, [s * (w / 2 - 0.06), 0.31, d / 2 - 0.05], undefined, 0.01);
    }
    const [kw, n] = [w - 0.16, 52];
    k.box([kw, 0.02, 0.15], { part: "ceramic", colour: "#f4f1e8", roughness: 0.3 }, [0, 0.722, d / 2 - 0.095], undefined, 0);
    for (let i = 1; i < n; i++) {
      const x = -kw / 2 + (kw * i) / n;
      k.box([0.0015, 0.001, 0.15], C.dark(), [x, 0.7328, d / 2 - 0.095], undefined, 0);
      if ([0, 1, 3, 4, 5].includes(i % 7)) k.box([0.012, 0.014, 0.09], C.dark("#141414", 0.3), [x, 0.738, d / 2 - 0.125], undefined, 0);
    }
    k.box([w * 0.5, 0.24, 0.012], wood, [0, 0.98, -d / 2 + back + 0.035], [-14, 0, 0], 0.004);
    for (const x of [-0.06, 0, 0.06]) k.box([0.02, 0.015, 0.09], C.BRASS, [x, 0.06, -d / 2 + back + 0.04]);
  });

const coatStand = (wood: Cover, h = 1.75) =>
  make((k) => {
    k.rod([0, 0.1, 0], [0, h, 0], 0.018, wood, 0.013);
    for (let i = 0; i < 4; i++) {
      const [c, s] = [Math.cos((i * Math.PI) / 2 + 0.78), Math.sin((i * Math.PI) / 2 + 0.78)];
      k.tube([[0, 0.24, 0], [c * 0.12, 0.13, s * 0.12], [c * 0.31, 0.01, s * 0.31]], 0.013, wood);
      k.tube([[0, h - 0.2, 0], [c * 0.09, h - 0.16, s * 0.09], [c * 0.16, h - 0.05, s * 0.16]], 0.01, wood);
      if (i < 2) k.tube([[0, h - 0.48, 0], [-c * 0.08, h - 0.45, s * 0.08], [-c * 0.13, h - 0.36, s * 0.13]], 0.009, wood);
    }
    k.add(new THREE.SphereGeometry(0.022, 12, 10), wood, [0, h - 0.015, 0]);
  });

const divider = (panel: "slats" | "cane", frame: Cover, w = 1.5, h = 1.7) =>
  make((k) => {
    const each = w / 3 / Math.cos((24 * Math.PI) / 180);
    for (let i = 0; i < 3; i++) k.placed([(i - 1) * (w / 3), 0, 0], i % 2 ? -24 : 24, () => {
      for (const s of [-1, 1]) k.box([0.035, h, 0.025], frame, [s * (each / 2 - 0.018), h / 2, 0], undefined, 0.003);
      for (const y of [0.1, h - 0.02]) k.box([each - 0.07, 0.04, 0.022], frame, [0, y, 0], undefined, 0.002);
      if (panel === "cane") k.box([each - 0.07, h - 0.14, 0.006], C.RATTAN, [0, h / 2 + 0.04, 0], undefined, 0);
      else for (let j = 0; j < 9; j++) k.box([0.022, h - 0.14, 0.016], frame, [-each / 2 + 0.06 + ((each - 0.12) * j) / 8, h / 2 + 0.04, 0], undefined, 0);
    });
  });

const daybed = make((k) => {
  M.legs(k, 1.95, 0.85, 0.2, "taper", C.OAK, 0.07);
  k.box([1.95, 0.06, 0.85], C.OAK, [0, 0.21, 0], undefined, 0.01);
  for (const s of [-1, 1]) k.box([0.035, 0.34, 0.85], C.OAK, [s * 0.957, 0.4, 0], undefined, 0.01);
  k.cushion([1.86, 0.18, 0.82], oat, [0, 0.33, 0], undefined, 0.015, 0.05);
  for (const s of [-1, 1]) k.cushion([0.18, 0.18, 0.76], pillow(chalk), [s * 0.8, 0.5, 0], undefined, 0.03, 0.08);
  for (const [x, c] of [[-0.42, pillow(C.linen("#a9b8ad"))], [0.05, pillow(chalk)], [0.45, pillow(C.knit("#c9b08c"))]] as const) k.cushion([0.44, 0.4, 0.13], c, [x, 0.55, -0.3], [-18, 0, 0], 0.04, 0.05);
});

const oakChair = make((k) => {
  const [w, d] = [0.74, 0.82];
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - 0.025);
    k.rod([x, 0, d / 2 - 0.08], [x, 0.56, d / 2 - 0.12], 0.015, C.PALE_OAK, 0.02);
    k.rod([x, 0, -d / 2 + 0.02], [x, 0.54, -d / 2 + 0.16], 0.015, C.PALE_OAK, 0.02);
    k.box([0.05, 0.03, d * 0.8], C.PALE_OAK, [x, 0.56, 0], [2, 0, 0], 0.012);
    k.box([0.028, 0.05, d * 0.74], C.PALE_OAK, [x, 0.28, 0], [5, 0, 0]);
  }
  k.cushion([w - 0.12, 0.14, 0.62], grey, [0, 0.36, 0.05], [-4, 0, 0], 0.02, 0.05);
  k.cushion([w - 0.12, 0.58, 0.13], grey, [0, 0.6, -0.27], [-17, 0, 0], 0.025, 0.055);
});

const fluted = make((k) => {
  k.turned([[0, 0], [0.19, 0], [0.19, 0.49], [0, 0.49]], C.plaster("#ddd6ca"), [0, 0, 0], undefined, 40);
  for (let i = 0; i < 30; i++) k.rod([Math.cos((i / 30) * 6.2832) * 0.19, 0.01, Math.sin((i / 30) * 6.2832) * 0.19], [Math.cos((i / 30) * 6.2832) * 0.19, 0.475, Math.sin((i / 30) * 6.2832) * 0.19], 0.018, C.plaster("#ddd6ca"), 0.018, 8);
  k.turned([[0, 0.475], [0.21, 0.475], [0.21, 0.5], [0, 0.5]], C.plaster("#e4ddd2"), [0, 0, 0], undefined, 44);
});

const wallShelf = (board: Cover, things: "books" | "plants") =>
  make((k) => {
    k.box([0.9, 0.03, 0.22], board, [0, 0.015, 0]);
    if (things === "books") {
      M.books(k, -0.4, -0.05, 0.03, 0, 0.24, 4);
      k.turned([[0, 0], [0.04, 0], [0.06, 0.08], [0.03, 0.17], [0.036, 0.2]], C.ceramic("#c9b79c"), [0.12, 0.03, 0]);
      k.box([0.18, 0.24, 0.015], C.OAK, [0.31, 0.15, -0.06], [-8, 0, 0]);
      k.box([0.15, 0.21, 0.004], C.print("shapes"), [0.31, 0.15, -0.05], [-8, 0, 0], 0);
    } else {
      k.placed([-0.3, 0.03, 0], 0, () => M.plant("trailing", 0.2, C.ceramic("#efece5"), 0.07)(k));
      M.books(k, -0.12, 0.18, 0.03, 0, 0.22, 9);
      k.placed([0.32, 0.03, 0], 0, () => M.plant("snake", 0.29, C.ceramic("#4b4e50"), 0.055)(k));
    }
  });

const clock = (size: number, face: Cover, rim: Cover, hands: Cover, star = false) =>
  make((k) => {
    const r = size / 2;
    k.placed([0, r, -0.02], 0, () => {
      const f = star ? r * 0.42 : r;
      if (star) for (let i = 0; i < 24; i++) k.rod([0, 0, 0.01], [Math.cos((i / 24) * 6.2832) * r * (i % 2 ? 0.8 : 1), Math.sin((i / 24) * 6.2832) * r * (i % 2 ? 0.8 : 1), 0.01], 0.006, rim, 0.002, 6);
      k.turned([[0, 0], [f, 0], [f, 0.032], [f - 0.012, 0.036], [f - 0.016, 0.026], [0, 0.026]], rim, [0, 0, 0], [90, 0, 0], 40);
      k.turned([[0, 0.026], [f - 0.015, 0.026], [0, 0.0265]], face, [0, 0, 0.001], [90, 0, 0], 40);
      for (let i = 0; i < 12; i++) k.box([i % 3 ? 0.004 : 0.008, f * 0.12, 0.002], hands, [Math.sin((i / 12) * 6.2832) * f * 0.8, Math.cos((i / 12) * 6.2832) * f * 0.8, 0.029], [0, 0, (-i / 12) * 360], 0);
      k.box([0.012, f * 0.48, 0.003], hands, [Math.sin(-1.05) * f * 0.22, Math.cos(-1.05) * f * 0.22, 0.031], [0, 0, 60], 0);
      k.box([0.008, f * 0.7, 0.003], hands, [Math.sin(1.05) * f * 0.32, Math.cos(1.05) * f * 0.32, 0.034], [0, 0, -60], 0);
    });
  });

const trio = make((k) => (["shapes", "lines", "blocks"] as const).forEach((name, i) => M.picture(0.5, 0.66, name, C.OAK, 0.06, [(i - 1) * 0.56, 0, 0])(k)));

const jute = make((k) => {
  k.turned([[0, 0], [0.16, 0], [0.19, 0.12], [0.2, 0.3], [0.185, 0.4], [0.175, 0.4], [0.19, 0.3], [0.18, 0.12], [0.15, 0.015], [0, 0.015]], C.JUTE, [0, 0, 0], undefined, 32);
  for (const s of [-1, 1]) k.tube([[s * 0.19, 0.34, -0.05], [s * 0.2, 0.42, -0.035], [s * 0.2, 0.42, 0.035], [s * 0.19, 0.34, 0.05]], 0.008, C.JUTE);
  k.cushion([0.3, 0.1, 0.3], throwOf(C.knit("#e0d3bd")), [0, 0.34, 0], [0, 20, 0], 0.03, 0.045);
});

const candles = make((k) => {
  k.slab(Array.from({ length: 36 }, (_, i): [number, number] => [Math.cos((i / 36) * 6.2832) * 0.15, Math.sin((i / 36) * 6.2832) * 0.09]), 0.015, C.OAK, [0, 0, 0]);
  for (const [x, z, h] of [[-0.07, 0, 0.15], [0.01, 0.02, 0.1], [0.08, -0.01, 0.07]]) {
    k.turned([[0, 0], [0.03, 0], [0.03, h], [0, h - 0.004]], C.plaster("#f2e9d9"), [x, 0.015, z], undefined, 20);
    k.add(new THREE.SphereGeometry(0.006, 8, 6).scale(1, 2, 1), C.glow("#ffd9a0"), [x, 0.015 + h + 0.012, z]);
  }
});

const loop = make((k) => {
  k.box([0.14, 0.02, 0.07], C.WALNUT, [0, 0.01, 0]);
  k.tube(Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * 6.2832) * 0.085, 0.14 + Math.sin((i / 12) * 6.2832) * 0.095, Math.sin((i / 6) * 6.2832) * 0.012]), 0.023, C.MARBLE, true, 60, 12);
});

const stack = make((k) => {
  const colours = ["#d8cdb8", "#8c4a3a", "#3f5360", "#e6dfd2"];
  colours.forEach((colour, i) => {
    k.box([0.28 - i * 0.015, 0.028, 0.21 - i * 0.012], C.dark(colour, 0.8), [i % 2 ? 0.004 : -0.004, 0.015 + i * 0.031, 0], [0, i * 6 - 8, 0], 0.002);
    k.box([0.27 - i * 0.015, 0.022, 0.205 - i * 0.012], { part: "linen", colour: "#f3eee2", roughness: 0.9 }, [i % 2 ? 0.008 : 0, 0.015 + i * 0.031, 0.004], [0, i * 6 - 8, 0], 0);
  });
});

const rugs = (name: string, fringe?: Cover) => make(M.rug(fringe ? 2.29 : 2.4, 1.7, C.print(name), { fringe }));
const shadeCream = C.glow("#f7ead3");

export const PIECES: Record<string, Piece> = {
  "sofa-3-original": made("sofa_3"),
  "sofa-3-modular": make(three.modular),
  "sofa-3-slim": make(three.slim),
  "sofa-3-leather": make(M.sofa({ w: 2.1, d: 0.9, h: 0.8, seats: 3, arm: "slim", fabric: tan, leg: "metal", legCover: C.BLACK_METAL })),
  "sofa-3-slipcover": make(three.slipcover),
  "sofa-3-boucle": make(three.boucle),
  "sofa-3-retro": make(three.retro),
  "sofa-3-velvet": make(M.sofa({ w: 2.15, d: 0.92, h: 0.84, seats: 3, arm: "round", fabric: green, leg: "bun", legCover: C.BRASS, tufted: true, pillows: [pillow(C.velvet("#b99a5a"))] })),
  "sofa-3-carved": ph("sofa_03", { part: "fabric" }),
  "sofa-3-painted": ph("painted_wooden_sofa", { part: "wood" }),
  "sofa-2-original": made("sofa_2"),
  "sofa-2-modular": make(two.modular),
  "sofa-2-slim": make(two.slim),
  "sofa-2-chesterfield": ph("sofa_02", { part: "fabric" }),
  "sofa-2-slipcover": make(two.slipcover),
  "sofa-2-boucle": make(two.boucle),
  "sofa-2-retro": make(two.retro),
  "sofa-2-french": ph("Sofa_01", { part: "fabric" }),
  "armchair-original": made("armchair"),
  "armchair-block": make(M.sofa({ w: 0.86, d: 0.88, h: 0.74, seats: 1, arm: "block", fabric: C.linen("#8d9092"), leg: "plinth", legCover: C.dark("#232323", 0.8), seat: 0.4 })),
  "armchair-oak-frame": oakChair,
  "armchair-black-leather": ph("modern_arm_chair_01", { part: "fabric" }),
  "armchair-slipcover": make(M.sofa({ w: 0.92, d: 0.9, h: 0.86, seats: 1, arm: "round", fabric: C.linen("#e6dfd1"), skirt: true, pillows: [pillow(SEA)] })),
  "armchair-rattan": make(M.rattanChair(chalk)),
  "armchair-tub": make(M.tubChair({ w: 0.82, d: 0.8, h: 0.76, fabric: cream, base: C.OAK })),
  "armchair-lounge": ph("mid_century_lounge_chair", { part: "fabric" }),
  "armchair-velvet-tub": make(M.tubChair({ w: 0.8, d: 0.78, h: 0.76, fabric: rust, base: C.WALNUT })),
  "armchair-french": ph("ArmChair_01", { part: "fabric" }),
  "armchair-green": ph("GreenChair_01", { part: "fabric" }),
  "armchair-rocking": ph("Rockingchair_01", { part: "wood" }),
  "daybed-linen": daybed,
  "daybed-quilted": ph("vintage_day_bed", { part: "fabric" }),
  "daybed-carved": ph("chinese_sofa", { part: "wood" }),
  "ottoman-round-boucle": make(M.ottoman(0.6, 0.6, 0.42, cream, "none", C.OAK, true)),
  "ottoman-linen": make(M.ottoman(0.75, 0.55, 0.42, oat, "taper")),
  "ottoman-leather": ph("Ottoman_01", { part: "fabric" }),
  "ottoman-knit": make(M.ottoman(0.55, 0.55, 0.38, C.knit("#c9a98a"), "none", C.OAK, true)),
  "ottoman-corduroy": make(M.ottoman(0.7, 0.55, 0.42, C.corduroy("#5f7d78"), "splay", C.WALNUT)),

  "coffee-table-original": made("coffee_table"),
  "coffee-table-marble": make(M.table({ w: 1.2, d: 0.65, h: 0.36, top: C.MARBLE, base: "slab", thick: 0.05 })),
  "coffee-table-oval": make(M.table({ w: 1.15, d: 0.65, h: 0.42, shape: "oval", top: C.PALE_OAK, base: "splay", thick: 0.028 })),
  "coffee-table-steel": make(M.table({ w: 1.15, d: 0.6, h: 0.42, top: C.RUSTIC, base: "sled", baseCover: C.BLACK_METAL, shelf: C.RUSTIC })),
  "coffee-table-farmhouse": make(M.table({ w: 1.2, d: 0.65, h: 0.45, top: C.OAK, base: "turned", baseCover: C.paint("#eeeae0"), shelf: C.OAK })),
  "coffee-table-whitewash": make(M.table({ w: 1.15, d: 0.65, h: 0.42, top: C.WHITEWASH, base: "legs", shelf: C.RATTAN })),
  "coffee-table-pebble": make(M.table({ w: 1.1, d: 0.7, h: 0.38, shape: "pebble", top: C.OAK, base: "drum", thick: 0.05 })),
  "coffee-table-inlaid": ph("modern_coffee_table_01", { part: "wood", turns: 1 }),
  "coffee-table-classic": make(M.table({ w: 1.15, d: 0.65, h: 0.46, top: C.DARK_WOOD, base: "turned" })),
  "coffee-table-round-marble": ph("coffee_table_round_01", { part: "stone" }),
  "coffee-table-geometric": ph("modern_coffee_table_02", { part: "wood" }),
  "coffee-table-cube": ph("industrial_coffee_table", { part: "wood", tris: 9000 }),
  "coffee-table-tea": ph("chinese_tea_table", { part: "wood" }),
  "coffee-table-lacquer": ph("CoffeeTable_01", { part: "wood" }),
  "coffee-table-trunk": ph("treasure_chest", { part: "wood", tris: 12000 }),
  "side-table-drum": fluted,
  "side-table-oak": ph("side_table_01", { part: "wood" }),
  "side-table-hairpin": make(M.table({ w: 0.45, d: 0.45, h: 0.52, shape: "round", top: C.RUSTIC, base: "hairpin", baseCover: C.BLACK_METAL })),
  "side-table-painted": ph("painted_wooden_stool", { part: "wood" }),
  "side-table-mushroom": make(M.table({ w: 0.45, d: 0.45, h: 0.5, shape: "round", top: C.OAK, base: "pedestal", thick: 0.045 })),
  "side-table-walnut": make(M.table({ w: 0.5, d: 0.5, h: 0.52, shape: "round", top: C.WALNUT, base: "splay" })),
  "side-table-tall": ph("side_table_tall_01", { part: "wood" }),
  "side-table-brass": make(M.table({ w: 0.45, d: 0.45, h: 0.55, shape: "round", top: C.GREEN_MARBLE, base: "pedestal", baseCover: C.BRASS, thick: 0.02 })),
  "console-slab": make(M.table({ w: 1.3, d: 0.35, h: 0.78, top: C.BLACK_OAK, base: "slab", thick: 0.05 })),
  "console-oak": make(M.table({ w: 1.2, d: 0.35, h: 0.78, top: C.OAK, base: "legs", thick: 0.028 })),
  "console-steel": make(M.table({ w: 1.3, d: 0.36, h: 0.8, top: C.RUSTIC, base: "sled", baseCover: C.BLACK_METAL, shelf: C.RUSTIC })),
  "console-farmhouse": make(M.table({ w: 1.3, d: 0.38, h: 0.8, top: C.OAK, base: "turned", baseCover: C.paint("#c9d2cd"), shelf: C.OAK })),
  "console-altar": ph("chinese_console_table", { part: "wood" }),
  "console-carved": ph("ClassicConsole_01", { part: "wood" }),
  "console-walnut": ph("small_wooden_table_01", { part: "wood" }),

  "tv-unit-original": made("tv_unit"),
  "tv-unit-gloss": tvUnit("black", 1.8, 0.42, 0.42),
  "tv-unit-pale": tvUnit("pale", 1.6, 0.42, 0.5),
  "tv-unit-steel": tvUnit("steel", 1.6, 0.42, 0.52),
  "tv-unit-shaker": tvUnit("painted", 1.6, 0.45, 0.55),
  "tv-unit-cane": tvUnit("cane", 1.6, 0.42, 0.52),
  "tv-unit-reeded": tvUnit("reeded", 1.7, 0.42, 0.48),
  "tv-unit-slatted": tvUnit("walnut", 1.7, 0.42, 0.5),
  "tv-unit-classic": tvUnit("classic", 1.6, 0.46, 0.58),
  "bookcase-original": made("bookcase"),
  "bookcase-black": make(M.shelves({ w: 0.95, d: 0.32, h: 1.95, board: C.BLACK_OAK, frame: C.BLACK_METAL, metalFrame: true })),
  "bookcase-cubes": make(M.cabinet({ w: 1.12, d: 0.35, h: 1.5, body: C.PALE_OAK, leg: "plinth", columns: Array.from({ length: 3 }, () => Array.from({ length: 4 }, (): [M.Front, number] => ["open", 1])), dressed: true })),
  "bookcase-steel": ph("steel_frame_shelves_01", { part: "wood" }),
  "bookcase-painted": make(M.shelves({ w: 0.95, d: 0.34, h: 1.95, board: C.paint("#e9e4d8"), frame: C.paint("#8f9c86") })),
  "bookcase-driftwood": make(M.shelves({ w: 0.9, d: 0.3, h: 1.8, board: C.WHITEWASH, frame: C.WHITEWASH })),
  "bookcase-arched": make(M.shelves({ w: 0.9, d: 0.34, h: 2, board: C.OAK, frame: C.OAK, arched: true, count: 4 })),
  "bookcase-drawers": ph("drawer_cabinet", { part: "wood", tris: 12000 }),
  "bookcase-classic": make(M.cabinet({ w: 0.95, d: 0.36, h: 2.05, body: C.DARK_WOOD, leg: "plinth", cornice: true, knob: "knob", columns: [["shaker", "open", "open", "open", "open"], ["shaker", "open", "open", "open", "open"]].map((c) => c.map((f, i): [M.Front, number] => [f as M.Front, i ? 1 : 1.6])), dressed: true })),
  "bookcase-studio": ph("steel_frame_shelves_03", { part: "wood" }),
  "cabinet-glass-black": make(M.cabinet({ w: 1, d: 0.42, h: 1.95, body: C.paint("#26282a"), leg: "metal", legCover: C.BLACK_METAL, columns: [[["slab", 0.5], ["glass", 1.5]], [["slab", 0.5], ["glass", 1.5]]], knob: "bar" })),
  "cabinet-glass-oak": make(M.cabinet({ w: 1, d: 0.42, h: 1.9, body: C.OAK, leg: "taper", columns: [[["reeded", 0.55], ["glass", 1.4]], [["reeded", 0.55], ["glass", 1.4]]] })),
  "cabinet-dresser-blue": ph("painted_wooden_cabinet_02", { part: "wood" }),
  "cabinet-dresser-classic": ph("vintage_cabinet_01", { part: "wood", tris: 16000 }),
  "cabinet-armoire": ph("GothicCabinet_01", { part: "wood" }),
  "cabinet-lacquer": ph("chinese_cabinet", { part: "wood" }),
  "cabinet-worn": ph("painted_wooden_cabinet", { part: "wood" }),
  "cabinet-walnut": make(unit("walnut", 1, 0.42, 1.45, (f) => [[[f, 1]], [[f, 1]]])),
  "piano-black": piano(1.48, 0.6, 1.2, C.paint("#17181a")),
  "piano-walnut": piano(1.46, 0.58, 1.12, C.WALNUT),

  "dining-4-original": made("dining_set_4"),
  "dining-4-modern": four.modern,
  "dining-4-wishbone": four.wishbone,
  "dining-4-steel": four.steel,
  "dining-4-farmhouse": four.farmhouse,
  "dining-4-cane": four.cane,
  "dining-4-boucle": four.boucle,
  "dining-4-walnut": four.walnut,
  "dining-4-classic": four.classic,
  "dining-6-original": made("dining_set_6"),
  "dining-6-modern": six.modern,
  "dining-6-wishbone": six.wishbone,
  "dining-6-steel": six.steel,
  "dining-6-farmhouse": six.farmhouse,
  "dining-6-cane": six.cane,
  "dining-6-boucle": six.boucle,
  "dining-6-walnut": six.walnut,
  "dining-6-classic": six.classic,
  "dining-8-marble": long({ top: C.MARBLE, base: "slab", thick: 0.04 }, "shell-black"),
  "dining-8-oak": long({ top: C.OAK, base: "slab", thick: 0.045 }, "cane"),
  "dining-8-farmhouse": long({ top: C.RUSTIC, base: "trestle", thick: 0.05 }, "spindle"),
  "dining-8-classic": long({ top: C.DARK_WOOD, base: "turned" }, "buttoned"),
  "dining-round-white": round({ top: C.body("#f1efea", 0.35), base: "pedestal" }, "shell-white"),
  "dining-round-oak": round({ top: C.OAK, base: "drum" }, "boucle"),
  "dining-round-rattan": round({ top: C.WHITEWASH, base: "splay" }, "cane"),
  "dining-round-walnut": round({ top: C.WALNUT, base: "splay" }, "padded-walnut"),
  "dining-round-classic": round({ top: C.DARK_WOOD, base: "pedestal" }, "buttoned", 1.9),
  "dining-table-oak": make(M.table({ w: 1.8, d: 0.9, h: 0.75, top: C.OAK, base: "legs" })),
  "dining-table-marble": make(M.table({ w: 2, d: 1, h: 0.75, shape: "oval", top: C.MARBLE, base: "drum" })),
  "dining-table-refectory": make(M.table({ w: 2, d: 0.9, h: 0.76, top: C.RUSTIC, base: "trestle", thick: 0.055 })),
  "dining-table-blue": ph("painted_wooden_table", { part: "wood" }),
  "dining-table-pedestal": ph("round_wooden_table_01", { part: "wood" }),
  "dining-table-teak": make(M.table({ w: 1.35, d: 0.8, h: 0.74, top: C.WALNUT, base: "splay" })),
  "chair-shell-black": make(chair("shell-black")),
  "chair-wishbone": make(chair("wishbone")),
  "chair-metal": make(chair("metal")),
  "chair-painted-white": ph("painted_wooden_chair_01", { part: "wood" }),
  "chair-painted-blue": make(chair("painted-blue")),
  "chair-cane": make(chair("cane")),
  "chair-boucle": make(chair("boucle")),
  "chair-padded-walnut": make(chair("padded-walnut")),
  "chair-buttoned": ph("dining_chair_02", { part: "fabric", tris: 7000 }),
  "chair-shell-white": make(chair("shell-white")),
  "chair-gothic": ph("gallinera_chair", { part: "wood" }),
  "bar-stool-black": make(M.barStool({ seat: black, frame: C.BLACK_METAL, back: true })),
  "bar-stool-oak": make(M.barStool({ seat: cream, frame: C.OAK, round: true })),
  "bar-stool-factory": ph("metal_stool_01", { part: "metal" }),
  "bar-stool-green": ph("metal_stool_03", { part: "metal" }),
  "bar-stool-wood": ph("bar_chair_round_01", { part: "wood", tris: 7000 }),
  "bar-stool-cane": make(M.barStool({ h: 0.68, seat: C.RATTAN, frame: C.PALE_OAK, round: true })),
  "bar-stool-velvet": make(M.barStool({ seat: teal, frame: C.BRASS, back: true })),
  "bench-oak": make(M.bench(1.2, 0.35, 0.45, C.OAK, C.OAK)),
  "bench-boucle": make(M.bench(1.2, 0.42, 0.46, cream, C.OAK, "bun")),
  "bench-leather": make(M.bench(1.2, 0.42, 0.45, tan, C.BLACK_METAL, "metal")),
  "bench-settle": ph("painted_wooden_bench", { part: "wood" }),
  "bench-hall": make(M.bench(1.2, 0.36, 0.46, C.WHITEWASH, C.WHITEWASH, "block")),
  "sideboard-original": made("sideboard"),
  "sideboard-reeded-black": sideboard("reededBlack", 1.7, 0.45, 0.76),
  "sideboard-pale": sideboard("pale", 1.6, 0.43, 0.78),
  "sideboard-steel": sideboard("steel", 1.6, 0.45, 0.82),
  "sideboard-shaker": sideboard("painted", 1.6, 0.46, 0.86, { body: C.paint("#8f9c86") }),
  "sideboard-cane": make(unit("cane", 1.6, 0.43, 0.8, doors(4))),
  "sideboard-arch": make(unit("reeded", 1.6, 0.45, 0.78, doors(4))),
  "sideboard-walnut": ph("modern_wooden_cabinet", { part: "wood", tris: 12000 }),
  "sideboard-walnut-compact": make(unit("walnut", 1.6, 0.44, 0.76, doors(3))),
  "sideboard-classic": sideboard("classic", 1.6, 0.48, 0.9),
  "sideboard-reclaimed": ph("WoodenTable_03", { part: "wood" }),

  "cooker-white": ph("electric_stove", { part: "body" }),
  "cooker-range": cooker(1, 0.62, 0.92, "#25282a"),
  "cooker-range-cream": cooker(1, 0.62, 0.92, "#ece4d0"),
  "fridge-original": made("fridge"),
  "fridge-retro-cream": fridge(0.65, 0.68, 1.75, "#efe6cf", true),
  "fridge-retro-mint": fridge(0.65, 0.68, 1.75, "#a9cbbb", true),
  "fridge-black": fridge(0.9, 0.7, 1.85, "#2a2c2e", false),

  "bed-double-original": made("bed_double"),
  "bed-double-gothic": ph("GothicBed_01", { part: "wood", tris: 14000 }),
  "bed-single-original": made("bed_single"),
  ...Object.fromEntries(Object.keys(bedLooks).flatMap((look) => [
    [`bed-double-${look}`, bed(look, 1.45, 2.05)],
    ...(look === "winged" ? [] : [[`bed-single-${look}`, bed(look, 0.95, 2)]]),
  ])),
  "bunk-white": bunk(1, 2.06, 1.65, C.paint("#f0ede5")),
  "bunk-oak": bunk(1, 2.06, 1.65, C.OAK),
  "cot-oak": cot(0.72, 1.3, 0.92, C.PALE_OAK),
  "cot-white": cot(0.72, 1.3, 0.92, C.paint("#f0ede5")),
  "bedside-original": made("bedside_table"),
  "bedside-black": make(unit("black", 0.45, 0.4, 0.46, drawers(2))),
  "bedside-pale": bedside("pale", 0.55),
  "bedside-steel": bedside("steel", 0.55),
  "bedside-painted": ph("painted_wooden_nightstand", { part: "wood" }),
  "bedside-cane": make(unit("cane", 0.45, 0.4, 0.55, doors(1))),
  "bedside-reeded": make(unit("reeded", 0.45, 0.4, 0.52, drawers(2))),
  "bedside-walnut": bedside("walnut", 0.55),
  "bedside-classic": ph("ClassicNightstand_01", { part: "wood" }),
  "wardrobe-reeded": wardrobe("reeded", 1.2, 0.6, 2.1),
  "wardrobe-white": wardrobe("black", 1.2, 0.6, 2.15, { body: C.paint("#eceae5"), legCover: C.dark() }, 2),
  "wardrobe-black": wardrobe("black", 1.2, 0.6, 2.1, {}, 2),
  "wardrobe-pale": wardrobe("pale", 1.2, 0.58, 2, { knob: "knob", knobCover: C.PALE_OAK }, 2),
  "wardrobe-steel": wardrobe("steel", 1.2, 0.6, 2.05, {}, 2),
  "wardrobe-painted": wardrobe("painted", 1.2, 0.6, 2.1, {}, 2, true),
  "wardrobe-sage": wardrobe("painted", 1.2, 0.6, 2.1, { body: C.paint("#8f9c86"), cornice: true }, 2, true),
  "wardrobe-cane": wardrobe("cane", 1.2, 0.58, 2.05, {}, 2),
  "wardrobe-soft": wardrobe("painted", 1.2, 0.6, 2.1, { body: C.paint("#e6dac8"), top: undefined, leg: "bun", knob: "knob" }, 3),
  "wardrobe-walnut": wardrobe("walnut", 1.2, 0.6, 1.95, {}, 2),
  "wardrobe-classic": wardrobe("classic", 1.25, 0.62, 2.15, {}, 2, true),
  "chest-original": made("chest_of_drawers"),
  "chest-black": make(unit("black", 1, 0.45, 0.82, drawers(4))),
  "chest-pale": chest("pale", 0.9, 0.45, 0.86, { knob: "knob", knobCover: C.PALE_OAK }),
  "chest-steel": chest("steel", 0.9, 0.45, 0.86),
  "chest-painted": chest("painted", 0.95, 0.46, 0.9, { body: C.paint("#dfe3dd") }),
  "chest-whitewash": chest("cane", 0.9, 0.45, 0.86),
  "chest-reeded": make(unit("reeded", 0.95, 0.45, 0.84, drawers(3))),
  "chest-walnut": make(unit("walnut", 0.9, 0.45, 0.88, () => drawers(4)("slab"), { knob: "knob" })),
  "chest-carved": ph("GothicCommode_01", { part: "wood" }),
  "chest-apothecary": make(unit("classic", 1.18, 0.47, 0.64, () => drawers(3, 4)("slab"))),
  "dressing-white": dressing(1.1, 0.45, 1.4, "painted", "round", C.BRASS),
  "dressing-oak": dressing(1.1, 0.45, 1.45, "reeded", "arch", C.OAK),
  "dressing-classic": dressing(1.1, 0.46, 1.45, "classic", "arch", C.DARK_WOOD),
  "dressing-walnut": dressing(1.1, 0.45, 1.4, "walnut", "round", C.WALNUT),
  "desk-original": made("desk"),
  "desk-white": desk(1.3, 1.1, deskTop(1.3, C.body("#efeee9", 0.4), "sled", C.BLACK_METAL), "shell-black"),
  "desk-pale": desk(1.2, 1.1, deskTop(1.2, C.PALE_OAK, "splay"), "wishbone"),
  "desk-steel": desk(1.4, 1.1, deskTop(1.4, C.RUSTIC, "sled", C.BLACK_METAL), "metal"),
  "desk-farmhouse": desk(1.2, 1.1, deskTop(1.2, C.OAK, "turned", C.paint("#e9e4d8")), "spindle"),
  "desk-walnut": desk(1.3, 1.1, deskTop(1.3, C.WALNUT, "splay"), "padded-walnut"),
  "desk-pedestal": desk(1.4, 1.15, (k) => {
    k.box([1.4, 0.035, 0.6], C.DARK_WOOD, [0, 0.7425, 0], undefined, 0.01);
    k.box([1.16, 0.004, 0.42], C.leather("#3f5a45"), [0, 0.761, 0], undefined, 0);
    for (const s of [-1, 1]) k.placed([s * 0.5, 0, 0], 0, () => unit("classic", 0.38, 0.56, 0.725, () => drawers(3)("slab"), { cornice: false, leg: "plinth", legCover: undefined })(k));
    k.box([0.62, 0.09, 0.02], C.DARK_WOOD, [0, 0.68, 0.24]);
  }, "buttoned"),
  "basin-original": made("basin"),
  "basin-black": vanity(0.7, 0.46, 0.86, "reededBlack", C.MARBLE, false),
  "basin-painted": vanity(0.7, 0.48, 0.86, "painted", C.MARBLE, false),
  "basin-pale": vanity(0.7, 0.46, 0.9, "pale", C.PALE_OAK, true),

  "basin-pedestal": make(B.pedestal(0.58, 0.46, 0.86)),
  "basin-wall": make(B.wallBasin(0.55, 0.42, 0.86)),
  "basin-concrete": make(B.wallBasin(0.7, 0.42, 0.86, C.plaster("#a19e98"), 12)),
  "basin-walnut": stand(0.75, 0.47, 0.92, "walnut", C.WALNUT, 1, "square"),
  "basin-sage": stand(0.7, 0.48, 0.86, "sage", C.MARBLE_SLAB, 1, "let-in"),
  "double-basin-oak": stand(1.4, 0.5, 0.92, "oak", C.OAK, 2, "round"),
  "double-basin-black": stand(1.4, 0.5, 0.86, "reededBlack", C.MARBLE_SLAB, 2, "let-in"),
  "double-basin-painted": stand(1.4, 0.52, 0.86, "painted", C.MARBLE_SLAB, 2, "let-in"),
  "double-basin-walnut": stand(1.4, 0.5, 0.92, "walnut", C.WALNUT, 2, "round"),
  "double-basin-green": stand(1.4, 0.5, 0.86, "forest", C.MARBLE_SLAB, 2, "let-in"),

  "bath-white": make(B.builtInBath(1.7, 0.75, 0.56, C.ceramic("#f4f2ed", 0.25), "plain")),
  "bath-framed": make(B.builtInBath(1.7, 0.75, 0.58, C.paint("#8a978c"), "framed")),
  "bath-boards": make(B.builtInBath(1.7, 0.75, 0.57, C.paint("#eeebe3"), "boards")),
  "bath-oak": make(B.builtInBath(1.7, 0.75, 0.56, C.PALE_OAK, "boards")),
  "bath-walnut": make(B.builtInBath(1.7, 0.75, 0.56, C.WALNUT, "boards")),
  "bath-marble": make(B.builtInBath(1.7, 0.78, 0.56, C.MARBLE_SLAB, "slab")),
  "bath-concrete": make(B.builtInBath(1.7, 0.78, 0.56, C.plaster("#9b9892"), "slab")),
  "bath-screen": make(B.builtInBath(1.7, 0.75, 0.56, C.ceramic("#f4f2ed", 0.25), "plain", true)),
  "tub-oval": make(B.freeBath(1.7, 0.85, 0.58, "oval", C.ceramic("#f7f6f2", 0.14))),
  "tub-slipper": make(B.freeBath(1.7, 0.82, 0.72, "slipper", C.ceramic("#f7f6f2", 0.14))),
  "tub-claw": make(B.freeBath(1.7, 0.85, 0.68, "clawfoot", C.ceramic("#f5f3ee", 0.16))),
  "tub-square": make(B.freeBath(1.7, 0.85, 0.56, "square", C.ceramic("#f7f6f2", 0.16))),
  "tub-black": make(B.freeBath(1.7, 0.85, 0.58, "oval", C.ceramic("#262729", 0.45))),
  "tub-green": make(B.freeBath(1.7, 0.85, 0.68, "clawfoot", C.ceramic("#4b6555", 0.3))),
  "tub-stone": make(B.freeBath(1.7, 0.88, 0.56, "oval", C.plaster("#cfc5b4"), C.plaster("#ddd5c7"))),
  "tub-copper": make(B.freeBath(1.68, 0.84, 0.66, "slipper", { ...C.metal("#b87350", 0.3), part: "stone" }, { ...C.metal("#d3a489", 0.3), part: "stone" })),
  "shower-clear": make(B.shower(0.9, 0.9, 2, { frame: C.CHROME, glass: "clear", tray: C.ceramic("#f4f3ef", 0.3) })),
  "shower-grid": make(B.shower(0.9, 0.9, 2, { frame: { ...C.BLACK_METAL, part: "dark" }, glass: "grid", tray: C.dark("#3b3c3d", 0.6) })),
  "shower-fluted": make(B.shower(0.9, 0.9, 2, { frame: C.BRASS, glass: "fluted", tray: C.ceramic("#efece5", 0.3) })),
  "shower-open": make(B.shower(1.3, 0.9, 2, { frame: C.BLACK_METAL, glass: "clear", tray: C.plaster("#a8a49c"), open: true })),
  "shower-framed": make(B.shower(0.9, 0.9, 2, { frame: C.BRASS, glass: "clear", tray: C.MARBLE_SLAB })),
  "toilet-original": made("toilet"),
  "toilet-wall": make(B.toilet(0.42, 0.68, 1, "wall")),
  "toilet-close": make(B.toilet(0.4, 0.68, 0.8, "close")),
  "toilet-high": make(B.toilet(0.48, 0.7, 2, "high", C.DARK_WOOD)),
  "toilet-black": make(B.toilet(0.42, 0.68, 1, "wall", C.ceramic("#242526", 0.3), C.plaster("#6a6a68"))),
  "toilet-walnut": make(B.toilet(0.42, 0.68, 1, "box", undefined, C.WALNUT)),
  "towels-ladder": make(B.towelRail(0.5, 0.12, 1.1, "ladder", C.CHROME, [towel("#f3f0e9"), towel("#a9bcc4")])),
  "towels-black": make(B.towelRail(0.5, 0.12, 1.1, "flat", C.BLACK_METAL, [towel("#e9e6df"), towel("#6c6e6d")])),
  "towels-bar": make(B.towelRail(0.65, 0.1, 0.6, "bar", C.BRASS, [towel("#efe8da"), towel("#b98d6f")])),
  "towels-pegs": make(B.towelRail(0.7, 0.1, 0.7, "pegs", C.BRASS, [towel("#f1eee6"), towel("#9dab90")], C.OAK)),
  "bathcab-mirror": make(B.mirrorCabinet(0.7, 0.14, 0.7, C.ceramic("#ecebe7"), "doors")),
  "bathcab-oak": make(B.mirrorCabinet(0.6, 0.15, 0.75, C.PALE_OAK, "shelf")),
  "bathcab-black": make(B.mirrorCabinet(0.5, 0.13, 0.75, C.BLACK_METAL, "framed")),
  "bathcab-painted": make(B.mirrorCabinet(0.6, 0.15, 0.75, C.paint("#dfe0d8"), "shelf")),
  "bathcab-walnut": make(B.mirrorCabinet(0.6, 0.14, 0.7, C.WALNUT, "framed")),
  "washer-plain": make(B.washer(0.6, 0.6, 0.85, C.body("#f2f2f0"))),
  "washer-graphite": make(B.washer(0.6, 0.6, 0.85, C.body("#55585b", 0.4))),
  "washer-dryer": make(B.washer(0.6, 0.6, 0.85, C.body("#f2f2f0"), true)),
  "washer-stack": make(B.laundryStack(0.6, 0.62, 1.7, C.body("#f2f2f0"))),

  "kettle-steel": make(B.kettle(0.22, 0.24, C.STEEL, "modern")),
  "kettle-black": make(B.kettle(0.26, 0.24, C.body("#26272a", 0.5), "gooseneck", C.WALNUT)),
  "kettle-cream": make(B.kettle(0.24, 0.25, C.body("#ece3cf", 0.25), "whistling", C.OAK)),
  "kettle-green": make(B.kettle(0.24, 0.25, C.body("#54705f", 0.25), "whistling", C.OAK)),
  "kettle-vintage": ph("vintage_electric_kettle", { part: "metal", tris: 7000 }),
  "toaster-steel": make(B.toaster(0.3, 0.18, 0.19, C.STEEL, 0.02)),
  "toaster-cream": make(B.toaster(0.3, 0.19, 0.2, C.body("#ece3cf", 0.25), 0.05)),
  "toaster-blue": make(B.toaster(0.3, 0.19, 0.2, C.body("#a9c2c9", 0.25), 0.05)),
  "boards-oak": make(B.boards(0.42, 0.16, 0.4, C.OAK, C.PALE_OAK)),
  "boards-walnut": make(B.boards(0.42, 0.16, 0.4, C.WALNUT, C.MARBLE_SLAB)),
  "boards-worn": ph("wooden_cutting_board", { part: "wood", tris: 3000 }),
  "utensils-white": make(B.utensils(0.058, 0.33, C.ceramic("#f1ede4"), C.OAK)),
  "utensils-black": make(B.utensils(0.058, 0.33, C.ceramic("#2b2c2d", 0.6), C.WALNUT)),
  "utensils-terracotta": make(B.utensils(0.058, 0.33, C.ceramic("#b9714f", 0.8), C.PALE_OAK)),
  "fruit-apples": make(B.fruitBowl(0.15, 0.17, C.ceramic("#e9e2d4"), ["#a33a2c", "#8fa04a", "#b5492f"])),
  "fruit-lemons": make(B.fruitBowl(0.15, 0.17, C.ceramic("#dfe5e4"), ["#e5c23c", "#dcb52f"])),
  "fruit-oranges": make(B.fruitBowl(0.15, 0.17, C.OAK, ["#d9822b", "#cf7423"])),
  "jars-glass": make(B.jars(0.34, 0.24, C.PALE_OAK, ["#d9c08f", "#efe6d2", "#7a4b2c"])),
  "jars-pottery": make(B.jars(0.36, 0.22, C.OAK, ["#ece6d9", "#ece6d9", "#ece6d9"], false)),
  "knives-oak": make(B.knifeBlock(0.14, 0.2, 0.26, C.WALNUT)),
  "coffee-steel": make(B.coffeeMachine(0.3, 0.34, 0.3, C.STEEL)),
  "mixer-red": make(B.mixer(0.38, 0.24, 0.36, C.body("#98322c", 0.22))),
  "mixer-cream": make(B.mixer(0.38, 0.24, 0.36, C.body("#ece3cf", 0.22))),
  "microwave-black": make(B.microwave(0.46, 0.34, 0.27, C.body("#3c3e40", 0.35))),
  "pot-enamel": ph("pot_enamel_01", { part: "ceramic", tris: 6000 }),
  "ornament-soap": make(B.soapTray(0.24, 0.1, C.MARBLE_SLAB, C.ceramic("#4c5a51"), C.ceramic("#d8cbb4"))),
  "ornament-towels": make(B.towelPile(0.3, 0.2, [towel("#f1eee6"), towel("#c9b79c"), towel("#f1eee6")])),

  "plant-original": made("plant"),
  "plant-fig": make(M.plant("fig", 1.55, C.ceramic("#e9e6df", 0.6), 0.17)),
  "plant-olive": make(M.plant("olive", 1.45, C.plaster("#cfc4b2"), 0.17)),
  "plant-rubber": make(M.plant("rubber", 1.2, C.plaster("#5e605f"), 0.16)),
  "plant-clay": ph("potted_plant_01", { part: "leaf", tris: 24000 }),
  "plant-palm": make(M.plant("palm", 1.45, C.JUTE, 0.18, true)),
  "plant-philodendron": ph("potted_plant_02", { part: "leaf", tris: 20000 }),
  "plant-snake": make(M.plant("snake", 0.9, C.ceramic("#d9d2c4", 0.6), 0.15)),
  "coat-stand-black": coatStand(C.paint("#232425")),
  "coat-stand-oak": coatStand(C.OAK),
  "divider-slatted": divider("slats", C.OAK),
  "divider-cane": divider("cane", C.PALE_OAK),
  "divider-painted": ph("chinese_screen_panels", { part: "wood" }),
  "clock-grandfather": ph("vintage_grandfather_clock_01", { part: "wood" }),
  "basket-woven": ph("wicker_basket_02", { part: "wood", tris: 8000 }),
  "basket-wicker": ph("wicker_basket_01", { part: "wood", tris: 8000 }),
  "basket-jute": jute,

  "floor-lamp-arc": make(M.floorLamp("arc", C.BLACK_METAL, C.metal("#222324", 0.5), 1.8)),
  "floor-lamp-tripod": make(M.floorLamp("tripod", C.PALE_OAK, shadeCream, 1.55)),
  "floor-lamp-column": make(M.floorLamp("column", C.BRONZE, shadeCream, 1.6)),
  "floor-lamp-reader": make(M.floorLamp("reader", C.BLACK_METAL, C.BLACK_METAL, 1.5)),
  "floor-lamp-lantern": make(M.floorLamp("lantern", C.dark("#8d7a5f", 0.8), C.glow("#f8e9cf"), 1.35)),
  "floor-lamp-walnut": make(M.floorLamp("tripod", C.WALNUT, C.glow("#f3e2c0"), 1.5)),
  "floor-lamp-brass": make(M.floorLamp("column", C.BRASS, C.glow("#f5e6cc"), 1.65)),
  "table-lamp-mushroom": make(M.tableLamp("mushroom", C.ceramic("#efe6d6"), C.glow("#fbead0"), 0.38)),
  "table-lamp-ceramic": make(M.tableLamp("ceramic", C.ceramic("#cfc3b0", 0.7), shadeCream, 0.5)),
  "table-lamp-pipe": ph("industrial_pipe_lamp", { part: "metal" }),
  "table-lamp-jar": make(M.tableLamp("jar", C.ceramic("#9a8468", 0.7), shadeCream, 0.52)),
  "table-lamp-blue": make(M.tableLamp("ceramic", C.ceramic("#6f97a8", 0.12), shadeCream, 0.5)),
  "table-lamp-brass": make(M.tableLamp("stick", C.BRASS, C.glow("#f3e2c0"), 0.48)),
  "table-lamp-green": make(M.tableLamp("jar", C.ceramic("#3f5a45", 0.15), C.glow("#f3e2c0"), 0.55)),
  "table-lamp-task": make(M.tableLamp("task", C.BLACK_METAL, C.BLACK_METAL, 0.48)),
  "pendant-ring": make(M.pendant("ring", C.BLACK_METAL, C.GLOW, 0.8, 0.9)),
  "pendant-paper": make(M.pendant("paper", C.dark("#d6cbb7", 0.9), C.glow("#fbf1df"), 0.55, 0.9)),
  "pendant-linen": make(M.pendant("drum", C.BRASS, C.linen("#e6dac5"), 0.5, 0.8)),
  "pendant-factory": ph("hanging_industrial_lamp", { part: "metal" }),
  "pendant-dome": make(M.pendant("dome", C.dark(), C.body("#5f7466", 0.3), 0.42, 0.85)),
  "pendant-basket": make(M.pendant("basket", C.dark("#4a3a28", 0.8), C.RATTAN, 0.55, 0.95)),
  "pendant-globe": ph("modern_ceiling_lamp_01", { part: "glass" }),
  "pendant-sputnik": make(M.pendant("sputnik", C.BRASS, C.GLOW, 0.7, 0.85)),
  "chandelier-shades": ph("Chandelier_01", { part: "metal", tris: 12000 }),
  "chandelier-candle": ph("Chandelier_03", { part: "metal", tris: 12000 }),
  "pendant-lantern": ph("lantern_chandelier_01", { part: "metal" }),
  "pendant-linear": make(M.pendant("linear", C.BLACK_METAL, C.GLOW, 1.2, 0.8)),
  "pendant-cluster": make(M.pendant("globes", C.BRASS, C.GLOW, 0.5, 1)),
  "ceiling-fan-black": ph("ceiling_fan", { part: "metal" }),
  "wall-light-updown": make(M.wallLight("updown", C.BLACK_METAL, C.GLOW)),
  "wall-light-shade": make(M.wallLight("shade", C.BRASS, shadeCream)),
  "wall-light-globe": make(M.wallLight("globe", C.BRASS, C.GLOW)),
  "wall-light-industrial": ph("industrial_wall_lamp", { part: "metal" }),
  "wall-light-swing": make(M.wallLight("swing", C.BLACK_METAL, C.BLACK_METAL)),

  "rug-abstract": rugs("abstract"),
  "rug-berber": rugs("berber", C.cotton("#efe8da")),
  "rug-wool": make(M.rug(2.4, 1.7, { ...C.boucle("#ded3c0"), size: 0.5 })),
  "rug-persian-blue": rugs("persian_blue", C.cotton("#e9dfcb")),
  "rug-persian-red": rugs("persian_red", C.cotton("#e2cfa8")),
  "rug-stripe": rugs("coastal_stripe"),
  "rug-flatweave": rugs("flatweave", C.cotton("#e2d6c0")),
  "rug-medallion": rugs("medallion"),
  "rug-shaggy": make(M.rug(2.4, 1.7, { ...C.teddy("#e8dfcf"), size: 0.6 }, { shag: true })),
  "rug-check": rugs("check"),
  "rug-jute-round": make(M.rug(1.8, 1.8, C.print("plaited"), { round: true })),
  "rug-round-boucle": make(M.rug(2, 2, { ...C.teddy("#ece4d6"), size: 0.6 }, { round: true, shag: true })),
  "mirror-round-black": make(M.mirror(0.8, 0.8, "round", C.BLACK_METAL)),
  "mirror-round-oak": make(M.mirror(0.75, 0.75, "round", C.OAK)),
  "mirror-arch": make(M.mirror(0.65, 1, "arch", C.BRASS)),
  "mirror-pebble": make(M.mirror(0.7, 0.9, "pebble", C.OAK)),
  "mirror-sunburst": make(M.mirror(0.9, 0.9, "sun", C.BRASS)),
  "mirror-gilt": ph("ornate_mirror_01", { part: "metal", tris: 6000 }),
  "mirror-tall": make(M.mirror(0.6, 1.6, "plain", C.OAK)),
  "art-blocks": make(M.picture(0.8, 0.8, "blocks", C.dark(), 0.05)),
  "art-lines": make(M.picture(0.6, 0.8, "lines", C.OAK)),
  "art-shapes": make(M.picture(0.9, 0.68, "shapes", C.OAK)),
  "art-map": make(M.picture(0.9, 0.68, "map", C.BLACK_METAL, 0.05)),
  "art-leaves": make(M.picture(0.6, 0.8, "leaves", C.RUSTIC)),
  "art-sea": make(M.picture(1, 0.75, "sea", C.WHITEWASH)),
  "art-sunburst": make(M.picture(0.6, 0.8, "sunburst", C.WALNUT, 0.04)),
  "art-landscape": make(M.picture(0.9, 0.69, "hills", C.BRASS, 0)),
  "art-town": ph("fancy_picture_frame_02", { part: "wood", tris: 8000 }),
  "art-hills": make(M.picture(1, 0.75, "hills", C.OAK)),
  "art-trio": trio,
  "shelf-oak": wallShelf(C.OAK, "books"),
  "shelf-black": wallShelf(C.BLACK_OAK, "plants"),
  "shelf-painted": ph("painted_wooden_shelves", { part: "wood" }),
  "clock-minimal": clock(0.32, C.body("#f7f5f0", 0.6), C.OAK, C.dark()),
  "clock-station": clock(0.4, C.body("#f3efe3", 0.6), C.BLACK_METAL, C.dark()),
  "clock-starburst": clock(0.55, C.body("#f1e6cc", 0.6), C.BRASS, C.dark(), true),
  "vase-white": ph("ceramic_vase_01", { part: "ceramic" }),
  "vase-stems": make(M.plant("stems", 0.62, C.ceramic("#d8cbb6", 0.7), 0.08)),
  "vase-milk-churn": ph("metal_jug", { part: "metal" }),
  "vase-brass": ph("brass_vase_02", { part: "metal" }),
  "vase-blue-white": ph("antique_ceramic_vase_01", { part: "ceramic" }),
  "vase-wide": ph("ceramic_vase_02", { part: "ceramic" }),
  "books-stack": stack,
  "books-row": make((k) => M.books(k, -0.21, 0.21, 0, 0, 0.25, 6)),
  "books-leather": ph("book_encyclopedia_set_01", { part: "dark", tris: 5000 }),
  "ornament-bowl": make((k) => k.turned([[0, 0], [0.06, 0], [0.13, 0.05], [0.18, 0.13], [0.17, 0.14], [0.115, 0.055], [0.05, 0.015], [0, 0.012]], C.OAK, [0, 0, 0], undefined, 36, [1, 1, 0.83])),
  "ornament-knot": loop,
  "ornament-elephant": ph("carved_wooden_elephant", { part: "wood" }),
  "ornament-horse": ph("horse_head", { part: "metal", tris: 6000 }),
  "ornament-clock": ph("mantel_clock_01", { part: "wood", tris: 8000 }),
  "ornament-bust": ph("marble_bust_01", { part: "stone", tris: 8000 }),
  "ornament-candle": ph("wooden_candlestick", { part: "wood" }),
  "ornament-shell": ph("lambis_shell", { part: "ceramic", tris: 5000 }),
  "ornament-chess": ph("chess_set", { part: "wood", tris: 14000 }),
  "ornament-candles": candles,
  "ornament-lantern": ph("wooden_lantern_01", { part: "wood" }),
  "small-plant-trailing": make(M.plant("trailing", 0.25, C.ceramic("#e2dccf", 0.6), 0.1)),
  "small-plant-succulent": ph("potted_plant_04", { part: "leaf" }),
  "small-plant-snake": make(M.plant("snake", 0.36, C.ceramic("#b9785a", 0.8), 0.075)),
};
