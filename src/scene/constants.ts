/** One QR module = one world unit. */
export const CELL = 0.45;
/** Base plot width in modules (the common 29-size QR gives 29+8=37). Used to normalise ground footprint. */
export const GROUND_MODULES = 37;
export const GROUND_UNITS = GROUND_MODULES * CELL;
/** Effective cell size for a given QR so the ground always occupies GROUND_UNITS world units. */
export function cellForPlot(qr: { plot: number }): number {
  return GROUND_UNITS / qr.plot;
}
/** Leaves packed into each dark module when the code is revealed (a 3x2 layer). */
export const LEAVES_PER_MODULE = 6;
/** Height of a settled module block. Uniform, so every top face lights equally. */
export const MODULE_HEIGHT = 0.34;
/** Extra rim outside the quiet zone where the hedge lives, in modules. */
export const HEDGE_RING = 2.4;
export const HEDGE_RING_WORLD = HEDGE_RING * CELL;

export const ISO_AZIMUTH = Math.PI / 4;
export const ISO_ELEVATION = 0.58;
export const TOP_ELEVATION = Math.PI / 2 - 0.0001;
