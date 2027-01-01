import * as THREE from "three";

/**
 * After dark each room has a lamp, and three.js works every lamp out for
 * every pixel, however far off: a mansion has dozens, and nearly all of them
 * out of reach of any one spot. A lamp past its reach adds nothing, so its
 * sum is skipped there, which changes no pixel.
 */
const FAR = "getPointLightInfo( pointLight, geometryPosition, directLight );";
const SUM = "RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );";

export function skipFarLamps(source: string): string {
  const from = source.indexOf(FAR);
  const at = from < 0 ? -1 : source.indexOf(SUM, from);
  return at < 0 || source.startsWith("if ( directLight.visible ) ", at - 27) ? source : `${source.slice(0, at)}if ( directLight.visible ) ${source.slice(at)}`;
}

THREE.ShaderChunk.lights_fragment_begin = skipFarLamps(THREE.ShaderChunk.lights_fragment_begin);

/** Lamps come in lots of this many, the spare ones dark: one room more or less would otherwise have every material made again. */
export const LAMP_LOT = 8;
