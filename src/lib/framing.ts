export interface Viewport {
  width: number;
  height: number;
  /** CSS pixels of the viewport covered by the control dock. */
  dockPx: number;
  /** CSS pixels reserved at the top by the floating controls. */
  topPx?: number;
  margin?: number;
}

export interface Framing {
  /** Camera half-height needed to fit the content between the top UI and the dock. */
  half: number;
  /** Upward camera shift so the usable strip is centred. */
  shift: number;
}

/**
 * Breathing room around the content, as a fraction of its extent. Slightly
 * above 1 keeps a visible margin without wasting the usable strip.
 */
export const FIT_MARGIN = 1.1;

/**
 * Fits content into the strip between the top controls and the dock. The
 * result scales linearly with the content extent, so a taller tree or a denser
 * QR is framed from further away instead of growing on screen.
 *
 * `halfW` is horizontal, `halfV` vertical; both are in world units.
 */
export function fitView(halfW: number, halfV: number, viewport: Viewport): Framing {
  const { width, height, dockPx, topPx = 0, margin = FIT_MARGIN } = viewport;
  const dock = Math.min(dockPx + 26, height * 0.5);
  const top = Math.min(Math.max(topPx, 0) + 14, height * 0.4);
  // The usable strip is the space *between* the top UI and the dock.
  // Don't artificially inflate it — if the window is short the content shrinks,
  // preserving the UI clearance instead of spilling over it.
  const usable = Math.max(height - dock - top, 50);
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  const half = Math.max(halfV * (height / usable), halfW / aspect) * margin;
  return { half, shift: ((dock - top) * half) / height };
}

export type Vec3 = [number, number, number];

export interface IsoExtent {
  halfW: number;
  halfV: number;
  /** World point that projects to the centre of the measured content. */
  center: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Screen-space right/up axes for a camera orbiting the origin at these angles. */
export function isoAxes(elevation: number, azimuth: number): { right: Vec3; up: Vec3 } {
  const forward: Vec3 = [
    -Math.cos(elevation) * Math.sin(azimuth),
    -Math.sin(elevation),
    -Math.cos(elevation) * Math.cos(azimuth),
  ];
  // right = forward x worldUp, which is always horizontal.
  const rightLen = Math.hypot(forward[2], forward[0]) || 1;
  const right: Vec3 = [-forward[2] / rightLen, 0, forward[0] / rightLen];
  const up: Vec3 = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  return { right, up };
}

/** The plot slab's eight corners: the exact footprint of the QR base. */
export function baseCorners(halfBase: number, depth: number): Vec3[] {
  const h = Math.max(halfBase, 0);
  const d = Math.max(depth, 0);
  return [
    [-h, -d, -h], [h, -d, -h], [-h, -d, h], [h, -d, h],
    [-h, 0, -h], [h, 0, -h], [-h, 0, h], [h, 0, h],
  ];
}

/**
 * Measures a point cloud's extent in screen space at the isometric angle.
 *
 * Camera framing must cover the real silhouette — the canopy's leaves, not a
 * cylinder around them — otherwise a tall or wide crown is clipped, and an
 * over-generous stand-in shrinks the tree. The measured midpoint is returned
 * so the camera can target the content's centre rather than the plot alone.
 */
export function measureIsoExtent(
  points: readonly Vec3[],
  elevation: number,
  azimuth: number,
  pad = 0,
): IsoExtent {
  const { right, up } = isoAxes(elevation, azimuth);

  let wMin = Infinity;
  let wMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const p of points) {
    const w = dot(p, right);
    const v = dot(p, up);
    wMin = Math.min(wMin, w);
    wMax = Math.max(wMax, w);
    vMin = Math.min(vMin, v);
    vMax = Math.max(vMax, v);
  }

  if (!Number.isFinite(wMin)) {
    return { halfW: 0, halfV: 0, center: [0, 0, 0] };
  }

  const wMid = (wMin + wMax) / 2;
  const vMid = (vMin + vMax) / 2;
  return {
    halfW: (wMax - wMin) / 2 + pad,
    halfV: (vMax - vMin) / 2 + pad,
    center: [
      right[0] * wMid + up[0] * vMid,
      right[1] * wMid + up[1] * vMid,
      right[2] * wMid + up[2] * vMid,
    ],
  };
}
