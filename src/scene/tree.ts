import * as THREE from 'three';
import { makeRng, lerp, clamp01, type Rng } from './rng';
import type { Species } from './species';

export interface Branch {
  start: THREE.Vector3;
  end: THREE.Vector3;
  radius: number;
  depth: number;
}

export interface TreeModel {
  branches: Branch[];
  /** Resting positions of every leaf while the canopy is grown. */
  leaves: THREE.Vector3[];
  /** Per-leaf size, so each species keeps its own foliage texture. */
  leafScales: number[];
  /** Height of the woody skeleton. */
  height: number;
  /** Top of the foliage, which sits above the branch tips. */
  canopyTop: number;
  /** Furthest leaf from the trunk axis. */
  canopyRadius: number;
}

export interface GrowOptions {
  height: number;
  leafCount: number;
  species: Species;
}

/**
 * Grows a branch skeleton, then scatters leaves around the terminal tips.
 * Everything is driven by `rng`, so the same URL always yields the same tree.
 */
export function growTree(seed: number, opts: GrowOptions): TreeModel {
  if (opts.species.id === 'palm') return growPalm(seed, opts);
  if (opts.species.leader) return growConifer(seed, opts);
  const sp = opts.species;
  const rng = makeRng(seed);
  const branches: Branch[] = [];

  const trunkLen = opts.height * sp.trunkFraction;

  const grow = (
    start: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    depth: number,
    onAxis: boolean,
  ) => {
    const end = start.clone().addScaledVector(dir, length);
    branches.push({ start: start.clone(), end, radius, depth });

    if (depth >= sp.maxDepth || length < 0.3) return;

    const children = depth === 0 ? 3 : rng() < sp.forkChance ? 3 : 2;

    for (let i = 0; i < children; i++) {
      // Conifers keep ONE central leader running straight up, and only along the
      // main axis. Letting every branch spawn its own leader turns the tree into
      // an upward broom instead of a fir.
      const isLeader = sp.leader && onAxis && i === 0;

      const angle = isLeader
        ? lerp(0.05, 0.16, rng())
        : lerp(sp.spread[0], sp.spread[1], rng()) * (depth === 0 ? 0.62 : 1);

      // The first two rings are spaced evenly around the compass. Left purely to
      // chance the trunk throws all its weight to one side and the tree leans.
      const axis =
        depth <= 1
          ? tiltAxis((i / children) * Math.PI * 2 + rng() * 0.5 + depth * 1.1)
          : new THREE.Vector3(rng() * 2 - 1, rng() * 0.35, rng() * 2 - 1).normalize();

      const next = dir.clone().applyAxisAngle(axis, angle);
      const floor = depth < 3 ? sp.upBiasLow : sp.upBiasHigh;
      if (isLeader) next.y = Math.max(next.y, 0.85);
      else next.y = Math.max(next.y, floor);
      next.normalize();

      const decay = isLeader
        ? lerp(0.78, 0.88, rng())
        : lerp(sp.lengthDecay[0], sp.lengthDecay[1], rng());

      grow(end, next, length * decay, radius * sp.radiusDecay, depth + 1, isLeader);
    }
  };

  grow(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(rng() * 0.1 - 0.05, 1, rng() * 0.1 - 0.05).normalize(),
    trunkLen,
    opts.height * sp.trunkRadius,
    0,
    true,
  );

  const height = branches.reduce((m, b) => Math.max(m, b.end.y), 0);
  const { leaves, leafScales } = scatterLeaves(branches, opts.leafCount, height, sp, rng);

  return { branches, leaves, leafScales, height, ...canopyBounds(leaves, leafScales, height) };
}

/**
 * A conifer is a straight leader hung with whorls of side branches that shorten
 * toward the top. Modelling that directly gives far better control of the cone
 * than tuning the broadleaf recursion into submission.
 */
function growConifer(seed: number, opts: GrowOptions): TreeModel {
  const sp = opts.species;
  const rng = makeRng(seed);
  const branches: Branch[] = [];

  const height = opts.height;
  const trunkR = opts.height * sp.trunkRadius;
  const whorls = 11;
  const canopyBase = height * 0.16;
  const baseSpan = height * 0.34;

  // Trunk, in segments so it can taper.
  const segs = whorls + 1;
  for (let i = 0; i < segs; i++) {
    const y0 = (height * i) / segs;
    const y1 = (height * (i + 1)) / segs;
    const lean = 0.04 * height;
    branches.push({
      start: new THREE.Vector3(Math.sin(i * 0.7) * lean * 0.06, y0, 0),
      end: new THREE.Vector3(Math.sin((i + 1) * 0.7) * lean * 0.06, y1, 0),
      radius: trunkR * (1 - (i / segs) * 0.75),
      depth: i === 0 ? 0 : 1,
    });
  }

  for (let w = 0; w < whorls; w++) {
    const f = w / (whorls - 1);
    const y = canopyBase + (height - canopyBase) * f;
    // Span shrinks toward the tip; that ratio is the cone.
    const span = baseSpan * (1 - f * 0.92) + 0.4;
    const arms = 5 + Math.floor(rng() * 3);
    const twist = rng() * Math.PI * 2;

    for (let a = 0; a < arms; a++) {
      const az = twist + (a / arms) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const len = span * lerp(0.8, 1.15, rng());
      const droop = len * lerp(0.18, 0.42, rng());
      const start = new THREE.Vector3(0, y, 0);
      const end = new THREE.Vector3(
        Math.cos(az) * len,
        y - droop,
        Math.sin(az) * len,
      );
      branches.push({ start, end, radius: trunkR * 0.3 * (1 - f * 0.6), depth: 2 });

      // One short forward fork keeps the whorl from looking like spokes.
      if (rng() < 0.75) {
        const mid = start.clone().lerp(end, 0.55);
        const tip = end
          .clone()
          .add(new THREE.Vector3(Math.cos(az + 0.5) * len * 0.4, -droop * 0.4, Math.sin(az + 0.5) * len * 0.4));
        branches.push({ start: mid, end: tip, radius: trunkR * 0.2 * (1 - f * 0.6), depth: 3 });
      }
    }
  }

  const treeHeight = branches.reduce((m, b) => Math.max(m, b.end.y), 0);
  const { leaves, leafScales } = scatterLeaves(branches, opts.leafCount, treeHeight, sp, rng);
  return {
    branches,
    leaves,
    leafScales,
    height: treeHeight,
    ...canopyBounds(leaves, leafScales, treeHeight),
  };
}

/**
 * Oil palm (Elaeis guineensis): single ringed trunk, crown of arching fronds.
 *
 * A frond is a petiole (bare stalk) followed by a rachis that curves from
 * steeply upright at the base to drooping at the tip. Pinnae (leaflets) run in
 * pairs down the rachis, swept forward toward the tip and drooping more as they
 * approach it. Each leaflet is drawn as a run of small cubes, which keeps the
 * voxel look while still reading as a feather rather than a solid sheet.
 */
function growPalm(seed: number, opts: GrowOptions): TreeModel {
  const sp = opts.species;
  const rng = makeRng(seed);
  const branches: Branch[] = [];
  const leaves: THREE.Vector3[] = [];
  const leafScales: number[] = [];

  const height = opts.height;
  const trunkR = opts.height * sp.trunkRadius;

  // --- trunk: near-straight, gently tapering, flared at the base ----------
  // The trunk stops where the crown begins; fronds sprout from that point.
  const crownAt = height * 0.9;
  const trunkSegs = 12;
  const sway = 0.03 * height;

  const trunkAt = (t: number) =>
    new THREE.Vector3(
      Math.sin(t * 1.5) * sway * t,
      crownAt * t,
      Math.cos(t * 1.1) * sway * 0.4 * t,
    );

  for (let i = 0; i < trunkSegs; i++) {
    const t0 = i / trunkSegs;
    const t1 = (i + 1) / trunkSegs;
    // Alternating radius gives the stepped leaf-scar rings a palm trunk has.
    const ring = i % 2 === 0 ? 1.08 : 0.94;
    const r0 = trunkR * (1 - 0.22 * t0) * (i === 0 ? 1.5 : 1) * ring;
    const r1 = trunkR * (1 - 0.22 * t1) * ring;
    branches.push({
      start: trunkAt(t0),
      end: trunkAt(t1),
      radius: (r0 + r1) * 0.5,
      depth: i === 0 ? 0 : 1,
    });
  }

  // --- fronds: petiole + arching rachis ----------------------------------
  const frondCount = 12 + Math.floor(rng() * 3); // 12-14 fronds
  const frondLen = height * lerp(0.35, 0.45, rng());
  const rachisSegs = 5;
  const petiole = 0.16; // bare fraction at the base of each frond
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  /** Per-frond frame, kept so pinnae can reuse the exact curve. */
  interface Frond {
    az: number;
    age: number;
    /** Curve samples from the crown out to the tip. */
    pts: THREE.Vector3[];
  }
  const fronds: Frond[] = [];
  const rachisBranches: Branch[] = [];

  for (let f = 0; f < frondCount; f++) {
    const age = f / Math.max(frondCount - 1, 1); // 0 = youngest, 1 = oldest
    const az = f * goldenAngle + (rng() - 0.5) * 0.22;
    // A small per-frond ring offset and height jitter keep the crown from
    // reading as a mathematically symmetric starburst.
    const ring = 0.05 * height * rng();
    const root = trunkAt(0.9).add(
      new THREE.Vector3(
        Math.cos(az) * ring,
        0.02 * height * (1 - age) + 0.01 * height * rng(),
        Math.sin(az) * ring,
      ),
    );

    // Elevation of the rachis, measured from horizontal: young fronds point up
    // and stop just below horizontal, old ones arch over and hang down.
    // Young fronds leave the crown pointing up and only level off; old fronds
    // arch over and hang their tips well below the crown.
    const elevStart = lerp(0.95, 0.45, age) + (rng() - 0.5) * 0.2;
    const elevEnd = lerp(-0.15, -1.85, age) - 0.2 * rng();
    const step = frondLen / rachisSegs;

    const pts: THREE.Vector3[] = [root.clone()];
    const dirs: THREE.Vector3[] = [];
    for (let s = 0; s <= rachisSegs; s++) {
      const t = s / rachisSegs;
      // The arc eases in, so the frond leaves the crown steep and turns over
      // gradually instead of kinking at the tip.
      const elev = elevStart + (elevEnd - elevStart) * Math.pow(t, 1.15);
      const dir = new THREE.Vector3(
        Math.cos(az) * Math.cos(elev),
        Math.sin(elev),
        Math.sin(az) * Math.cos(elev),
      ).normalize();
      dirs.push(dir);
      if (s === rachisSegs) break;
      pts.push(pts[s].clone().addScaledVector(dir, step));
    }

    // The rachis only gets geometry past the bare petiole; the visible stalk
    // is what sells the frond silhouette at a glance.
    const petiolePts = Math.max(1, Math.round(rachisSegs * petiole));
    for (let s = petiolePts; s < rachisSegs; s++) {
      const t = s / rachisSegs;
      const b: Branch = {
        start: pts[s].clone(),
        end: pts[s + 1].clone(),
        radius: trunkR * 0.1 * (1 - t * 0.55),
        depth: 2,
      };
      branches.push(b);
      rachisBranches.push(b);
    }

    fronds.push({ az, age, pts });
  }

  // --- pinnae: paired leaflets in a forward-swept V ----------------------
  // Budget the leaves exactly: pairs of leaflets, each a short run of cubes,
  // spread over the fronds. The leftover is spread one cube at a time so the
  // canopy instance buffer never comes up short or over.
  const cubesPerLeaflet = 4;
  const frondPairs = Math.max(2, Math.floor(opts.leafCount / (cubesPerLeaflet * 2 * frondCount)));
  let budget = opts.leafCount - frondPairs * cubesPerLeaflet * 2 * frondCount;
  let frondIndex = 0;

  for (const frond of fronds) {
    const { az, age, pts } = frond;
    const lateral = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)).normalize();
    // Hand the remainder to the first fronds so no single one looks bare.
    const extra = frondIndex < budget ? 1 : 0;
    if (frondIndex < budget) budget -= 1;
    frondIndex += 1;
    const leaflets = Math.max(1, frondPairs + extra);
    const span = 1 - petiole;

    for (let p = 0; p < leaflets; p++) {
      const u = 0.08 + (p / (leaflets - 1)) * 0.92; // along the rachis
      const t = petiole + u * span; // along the whole frond
      const seg = Math.min(rachisSegs - 1, Math.floor(t * rachisSegs));
      const local = t * rachisSegs - seg;
      const origin = pts[seg].clone().lerp(pts[seg + 1], local);
      const along = pts[seg + 1].clone().sub(pts[seg]).normalize();

      // Leaflets are longest around the middle of the rachis.
      const shape = Math.sin(Math.PI * Math.pow(u, 0.85));
      const len = lerp(0.2, 0.3, shape) * frondLen * lerp(0.9, 1.1, rng());

      for (const side of [-1, 1]) {
        // Leaflets stand out sideways from the rachis, angled a little toward
        // the tip. Sweeping them mostly forward is what made an earlier pass
        // read as a solid strip instead of a feather.
        const sweep = lerp(0.22, 0.62, u);
        const dir = lateral
          .clone()
          .multiplyScalar(side * Math.cos(sweep))
          .addScaledVector(along, Math.sin(sweep))
          .normalize();
        // The whole frond droops, and each leaflet droops along its own length.
        const droop = (0.05 + 0.42 * u) * (0.5 + 0.5 * age) * len;

        for (let c = 0; c < cubesPerLeaflet; c++) {
          // Even steps, tip included, so the leaflet is a continuous barb.
          const f = 0.18 + (c / (cubesPerLeaflet - 1)) * 0.82;
          const at = origin.clone().addScaledVector(dir, len * f);
          at.y -= droop * f * f;
          leaves.push(at);
          leafScales.push(lerp(0.34, 0.2, f) * lerp(0.88, 1.12, rng()));
        }
      }
    }
  }

  // Exact-count guard: trim any overshoot, then top up from the rachis stubs
  // so the canopy instance buffer always matches `opts.leafCount`.
  if (leaves.length > opts.leafCount) {
    leaves.length = opts.leafCount;
    leafScales.length = opts.leafCount;
  }
  while (leaves.length < opts.leafCount && rachisBranches.length > 0) {
    const r = rachisBranches[Math.floor(rng() * rachisBranches.length)];
    const at = r.start.clone().lerp(r.end, rng());
    const side = leaves.length % 2 === 0 ? 1 : -1;
    leaves.push(
      new THREE.Vector3(
        at.x + Math.cos(rng() * Math.PI * 2) * side * 0.12,
        at.y - 0.1,
        at.z + Math.sin(rng() * Math.PI * 2) * side * 0.12,
      ),
    );
    leafScales.push(0.22);
  }

  const treeHeight = branches.reduce((m, b) => Math.max(m, b.end.y), 0);
  return {
    branches,
    leaves,
    leafScales,
    height: treeHeight,
    ...canopyBounds(leaves, leafScales, treeHeight),
  };
}

/**
 * Scatters leaves along the outer branches, then forces the result into the
 * species silhouette.
 *
 * Sampling along whole branches rather than only at their tips is what keeps a
 * canopy looking full: tip-only clustering leaves visible gaps once the branch
 * structure gets sparse, as it does on a conifer or a birch.
 */
function scatterLeaves(
  branches: Branch[],
  count: number,
  height: number,
  sp: Species,
  rng: Rng,
) {
  const minDepth = sp.leafFromDepth;
  const outer = branches.filter((b) => b.depth >= minDepth);
  const pool = outer.length > 0 ? outer : branches;

  const leaves: THREE.Vector3[] = [];
  const leafScales: number[] = [];

  for (let i = 0; i < count; i++) {
    const branch = pool[Math.floor(rng() * pool.length)];
    // Conifer arms need cover right back to the trunk, or the whorls read as
    // bare spokes; broadleaves keep their inner branches showing.
    const along = lerp(sp.leafAlong[0], sp.leafAlong[1], rng());
    const bx = branch.start.x + (branch.end.x - branch.start.x) * along;
    const by = branch.start.y + (branch.end.y - branch.start.y) * along;
    const bz = branch.start.z + (branch.end.z - branch.start.z) * along;

    const r = lerp(sp.cluster[0], sp.cluster[1], rng());
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const sinPhi = Math.sin(phi);

    // Willows hang: the vertical offset is stretched and pulled downward.
    const vertical = r * Math.cos(phi) * sp.clusterYScale;
    const drop = sp.clusterYScale > 1 ? -Math.abs(vertical) * 0.55 : 0;

    leaves.push(
      new THREE.Vector3(
        bx + r * sinPhi * Math.cos(theta),
        by + vertical + drop,
        bz + r * sinPhi * Math.sin(theta),
      ),
    );
    leafScales.push(lerp(sp.leafSize[0], sp.leafSize[1], rng()));
  }

  applyTaper(leaves, sp.taper, height);
  return { leaves, leafScales };
}

/**
 * Pulls the canopy in toward its axis with height, so `taper` alone decides the
 * silhouette: 0 leaves a broad crown, 1 gives a conifer's cone. Doing this as a
 * post-pass means the branch structure stays organic but the outline is exact.
 */
function applyTaper(leaves: THREE.Vector3[], taper: number, height: number) {
  if (taper <= 0.001 || leaves.length === 0) return;

  let base = Infinity;
  let maxR = 0;
  for (const l of leaves) {
    base = Math.min(base, l.y);
    maxR = Math.max(maxR, Math.hypot(l.x, l.z));
  }
  const span = Math.max(height - base, 0.001);
  if (maxR < 0.001) return;

  for (const l of leaves) {
    const ratio = clamp01((l.y - base) / span);
    const limit = maxR * (1 - taper * ratio);
    const radial = Math.hypot(l.x, l.z);
    if (radial > limit && radial > 0.001) {
      const k = limit / radial;
      l.x *= k;
      l.z *= k;
    }
  }
}

/** Extent of the foliage itself, which the camera has to frame — not the branches. */
function canopyBounds(leaves: THREE.Vector3[], leafScales: number[], fallback: number) {
  let canopyTop = fallback;
  let canopyRadius = 0;
  for (let i = 0; i < leaves.length; i++) {
    const half = (leafScales[i] ?? 0.5) * 0.5;
    canopyTop = Math.max(canopyTop, leaves[i].y + half);
    canopyRadius = Math.max(canopyRadius, Math.hypot(leaves[i].x, leaves[i].z) + half);
  }
  return { canopyTop, canopyRadius };
}

/** A horizontal axis at `azimuth`, for tilting a near-vertical branch evenly. */
function tiltAxis(azimuth: number) {
  return new THREE.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
}

/** Builds the per-branch instance matrix for a unit-height cylinder on +Y. */
const UP = new THREE.Vector3(0, 1, 0);
export function branchMatrix(branch: Branch, out: THREE.Matrix4): THREE.Matrix4 {
  const dir = branch.end.clone().sub(branch.start);
  const len = dir.length();
  const mid = branch.start.clone().addScaledVector(dir, 0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());

  return out.compose(mid, quat, new THREE.Vector3(branch.radius, len, branch.radius));
}
