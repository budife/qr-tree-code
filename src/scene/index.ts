import * as THREE from 'three';
import { buildQr, type QrMatrix } from './qr';
import { buildPlot, type PlotMeshes } from './plot';
import { buildCanopy, type Canopy } from './canopy';
import { buildMotes, type Motes } from './motes';
import { buildWeather, type Weather, type WeatherType } from './weather';
import { HEDGE_RING_WORLD, ISO_AZIMUTH, ISO_ELEVATION, TOP_ELEVATION, cellForPlot } from './constants';
import { clamp01, lerp, easeInOutCubic } from './rng';
import { shouldRenderFrame, shouldUpdateCamera } from '../lib/frame';
import { fitView, measureIsoExtent, type Vec3 } from '../lib/framing';
import { baseCorners } from '../lib/framing';
import type { Palette } from './palette';
import { SPECIES, type Species, type SpeciesId } from './species';

export type ViewMode = 'tree' | 'code';

/** Seconds for a full canopy <-> code transition. */
const MORPH_SECONDS = 0.95;

export class QrTreeScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  private key: THREE.DirectionalLight;
  private ambient: THREE.AmbientLight;
  private hemi: THREE.HemisphereLight;

  private plot!: PlotMeshes;
  private canopy!: Canopy;
  private motes!: Motes;
  private weather!: Weather;
  /** Survives rebuilds, so changing species or link keeps the chosen weather. */
  private weatherType: WeatherType = 'clear';
  private qr!: QrMatrix;
  private prevPlotSize = 0;
  private world = new THREE.Group();
  private target = new THREE.Vector3();
  private offset = new THREE.Vector3();
  private forward = new THREE.Vector3();
  private screenUp = new THREE.Vector3();

  private palette: Palette;
  private species: Species;
  private morph = 0;
  private morphTarget = 0;
  private lastTime = 0;
  private elapsed = 0;
  private raf = 0;
  private frame = 0;
  private disposed = false;
  private dirty = true;
  private lastCameraMorph = -1;

  private isoHalfW = 20;
  private isoHalfV = 20;
  private isoCenter = new THREE.Vector3();
  private rimUnits = 40;
  /** Height of the control dock in CSS px, reported by the UI. */
  private dockPx = 200;
  /** Height of the top floating controls in CSS px, reported by the UI. */
  private topPx = 64;

  private canvas: HTMLCanvasElement;

  constructor(
    canvas: HTMLCanvasElement,
    text: string,
    palette: Palette,
    species: Species = SPECIES.oak,
  ) {
    this.canvas = canvas;
    this.palette = palette;
    this.species = species;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // Verified by pixel-diff: the scene renders byte-identically with shadows
    // on or off, so the 2048x2048 shadow pass would only cost a full extra
    // depth render every frame. Nothing casts that reads, so it stays off.
    this.renderer.shadowMap.enabled = false;
    this.scene.background = new THREE.Color(palette.ground);

    this.ambient = new THREE.AmbientLight(0xffffff, 0.62);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xd8cfbe, 0.5);
    this.key = new THREE.DirectionalLight(0xfff6e6, 1.15);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0006;
    this.scene.add(this.ambient, this.hemi, this.key, this.key.target);

    this.scene.add(this.world);
    this.build(text);
    this.prevPlotSize = this.qr.plot;
    this.resize();
    this.lastTime = performance.now();
    this.loop();

    if (import.meta.env.DEV) {
      (window as unknown as { __qrTree?: QrTreeScene }).__qrTree = this;
    }
  }

  // ---------------------------------------------------------------- build

  private build(text: string) {
    this.qr = buildQr(text);
    const cell = cellForPlot(this.qr);

    // Build plot only on first run or if QR size changed
    if (!this.plot || this.qr.plot !== this.prevPlotSize) {
      if (this.plot) {
        // Dispose old plot if size changed
        this.world.remove(this.plot.group);
        this.plot.group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          mesh.geometry?.dispose();
          const mat = mesh.material as THREE.Material | undefined;
          mat?.dispose();
        });
      }
      this.plot = buildPlot(this.qr, this.palette, cell);
      this.world.add(this.plot.group);
      this.prevPlotSize = this.qr.plot;
    } else {
      // Same module count — rewrite tile positions and colours for the new
      // matrix. Recolouring alone would keep the old dark/light pattern.
      this.plot.setQr(this.qr, this.palette);
    }

    this.canopy = buildCanopy(this.qr, this.palette, this.species, cell);
    this.motes = buildMotes(this.qr, this.palette, cell);
    this.weather = buildWeather(this.qr, cell);
    this.weather.setType(this.weatherType);
    this.world.add(this.canopy.group, this.motes.points, this.weather.group);

    const rim = this.qr.plot * cell + HEDGE_RING_WORLD * 2;
    this.rimUnits = rim;
    this.measureIsoFraming();

    const shadowExtent = rim * 0.8;
    const cam = this.key.shadow.camera;
    cam.left = -shadowExtent;
    cam.right = shadowExtent;
    cam.top = shadowExtent;
    cam.bottom = -shadowExtent;
    cam.near = 1;
    cam.far = 400;
    cam.updateProjectionMatrix();

    this.canopy.setMorph(this.morph, 0);
    // A new link changes the QR version and therefore the scene's extent.
    // Invalidate the cached framing even though the view angle did not move.
    this.lastCameraMorph = -1;
    this.dirty = true;
  }

  /**
   * Measures the scene's screen-space extent at the isometric angle by
   * projecting the plot slab corners and the real foliage points onto the
   * camera's own screen axes.
   *
   * Using actual leaf positions (not a stand-in cylinder) keeps tall crowns
   * from being clipped while avoiding the dead space a conservative box adds.
   * The measured midpoint is the camera target so the crown and base balance.
   */
  private measureIsoFraming() {
    const { leaves, leafScales, branches } = this.canopy.model;
    const points: Vec3[] = baseCorners(this.rimUnits / 2, 0.9);
    const maxLeaf = leafScales.reduce((m, s) => Math.max(m, s), 0.5);
    const pad = maxLeaf * 0.5;

    for (let i = 0; i < leaves.length; i++) {
      const l = leaves[i];
      points.push(
        [l.x - pad, l.y - pad, l.z - pad],
        [l.x + pad, l.y + pad, l.z + pad],
      );
    }
    // Bare twigs can poke past the foliage, so the branch tips count too.
    for (const b of branches) {
      points.push([b.end.x, b.end.y, b.end.z]);
    }

    const extent = measureIsoExtent(points, ISO_ELEVATION, ISO_AZIMUTH, pad);

    this.isoHalfW = extent.halfW;
    this.isoHalfV = extent.halfV;
    this.isoCenter.set(extent.center[0], extent.center[1], extent.center[2]);
  }

  private teardown() {
    this.world.remove(this.canopy.group, this.motes.points, this.weather.group);
    this.canopy.dispose();
    this.motes.dispose();
    this.weather.dispose();
    // Plot is intentionally kept — it is the static QR base plane.
  }

  // ----------------------------------------------------------------- api

  setText(text: string) {
    if (text === this.qr.text) return;
    this.teardown();
    this.build(text);
    this.updateCamera(true);
  }

  setSpecies(species: SpeciesId | Species) {
    const next = typeof species === 'string' ? SPECIES[species] : species;
    if (next.id === this.species.id) return;
    this.species = next;
    const text = this.qr.text;
    this.teardown();
    this.build(text);
    this.updateCamera(true);
  }

  /** The UI measures its own dock so the code is always framed clear of it. */
  setDockHeight(px: number) {
    const next = Math.max(0, px);
    if (Math.abs(next - this.dockPx) < 1) return;
    this.dockPx = next;
    this.dirty = true;
    this.updateCamera(true);
  }

  /** Reserve the top area occupied by the floating weather/action pill. */
  setTopClearance(px: number) {
    const next = Math.max(0, px);
    if (Math.abs(next - this.topPx) < 1) return;
    this.topPx = next;
    this.dirty = true;
    this.updateCamera(true);
  }

  setPalette(palette: Palette) {
    this.palette = palette;
    this.dirty = true;
    (this.scene.background as THREE.Color).set(palette.ground);
    this.plot.applyPalette(palette);
    this.canopy.applyPalette(palette);
    this.motes.applyPalette(palette);
    // The loop stops repainting leaves once the code has settled, so a palette
    // change in code view must push the new colours through explicitly.
    this.canopy.setMorph(this.morph, this.elapsed);
  }

  setMode(mode: ViewMode) {
    this.morphTarget = mode === 'code' ? 1 : 0;
    this.dirty = true;
  }

  setWeather(type: WeatherType) {
    this.weatherType = type;
    this.weather.setType(type);
    this.dirty = true;
  }

  setRain(active: boolean) {
    this.weather.setRain(active);
    this.dirty = true;
  }

  toggleMode() {
    this.morphTarget = this.morphTarget > 0.5 ? 0 : 1;
    this.dirty = true;
    return this.morphTarget > 0.5 ? 'code' : 'tree';
  }

  get mode(): ViewMode {
    return this.morphTarget > 0.5 ? 'code' : 'tree';
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.dirty = true;
    this.updateCamera(true);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.teardown();
    this.renderer.dispose();
  }

  // -------------------------------------------------------------- camera

  /**
   * Frames the crown in the iso view and, in the top-down view, fits the whole
   * plot into the area *above* the control dock so no UI ever covers a module.
   */
  private updateCamera(force = false) {
    if (!shouldUpdateCamera({ morph: this.morph, lastMorph: this.lastCameraMorph, force })) return;
    this.lastCameraMorph = this.morph;

    // The camera runs on an eased copy of the morph so the swing eases in and
    // out instead of starting and stopping dead.
    const t = easeInOutCubic(this.morph);
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    const aspect = w / h;
    const viewport = { width: w, height: h, dockPx: this.dockPx, topPx: this.topPx };

    // Both framings use one fit, so a denser QR (larger rim) is simply framed
    // from further away instead of growing on screen. The iso fit includes the
    // canopy height; the top-down fit only needs the plot footprint.
    const fit = (halfW: number, halfV: number, topPx = this.topPx) =>
      fitView(halfW, halfV, { ...viewport, topPx });

    const isoFit = fit(this.isoHalfW, this.isoHalfV);
    const halfRim = this.rimUnits / 2;
    const topFit = fit(halfRim, halfRim, 0);

    const half = lerp(isoFit.half, topFit.half, t);
    const shift = lerp(isoFit.shift, topFit.shift, t);

    this.camera.left = -half * aspect;
    this.camera.right = half * aspect;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.near = -600;
    this.camera.far = 600;
    this.camera.updateProjectionMatrix();

    const azimuth = lerp(ISO_AZIMUTH, 0, t);
    const elevation = lerp(ISO_ELEVATION, TOP_ELEVATION, t);
    const r = 220;

    this.offset.set(
      r * Math.cos(elevation) * Math.sin(azimuth),
      r * Math.sin(elevation),
      r * Math.cos(elevation) * Math.cos(azimuth),
    );

    // Screen-up in world space, so the dock shift works at any camera angle.
    this.forward.copy(this.offset).normalize().negate();
    this.screenUp
      .set(0, 1, 0)
      .addScaledVector(this.forward, -this.forward.y)
      .normalize();

    // Aim at the content's midpoint, easing to the plot centre for the code
    // view, then slide up by the dock offset.
    this.target
      .copy(this.isoCenter)
      .multiplyScalar(1 - t)
      .addScaledVector(this.screenUp, -shift);
    this.camera.position.copy(this.target).add(this.offset);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);

    if (force) this.camera.updateMatrixWorld();

    // Flatten the lighting as the code resolves so no shadow crosses a module.
    // Blown-out light modules and near-black dark ones is exactly what a
    // scanner's binariser wants, so push the ambient hard at the end.
    this.key.intensity = lerp(1.15, 0.14, t);
    this.ambient.intensity = lerp(0.62, 2.45, t);
    this.hemi.intensity = lerp(0.5, 0.18, t);
    this.key.position.set(-60, 120, 70).add(this.target);
    this.key.target.position.copy(this.target);
    this.key.target.updateMatrixWorld();
  }

  // ---------------------------------------------------------------- loop

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    this.elapsed += dt;
    const time = this.elapsed;

    if (this.morph !== this.morphTarget) {
      const step = dt / MORPH_SECONDS;
      const dir = Math.sign(this.morphTarget - this.morph);
      this.morph = clamp01(
        dir > 0 ? Math.min(this.morph + step, this.morphTarget)
                : Math.max(this.morph - step, this.morphTarget),
      );
    }

    // Idle sway only matters while the canopy is up; skip work once settled.
    const idle = this.morph < 0.999;
    if (idle || this.frame < 2) this.canopy.setMorph(this.morph, time);
    this.motes.update(dt, time, 1 - this.morph);
    this.weather.update(dt, time, 1 - this.morph);

    if (shouldRenderFrame({
      morph: this.morph,
      morphTarget: this.morphTarget,
      dirty: this.dirty,
      frame: this.frame,
    })) {
      this.updateCamera();
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
    }
    this.frame++;
  };
}
