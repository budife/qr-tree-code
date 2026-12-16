import { describe, it, expect } from 'vitest';
import { fitView, FIT_MARGIN, measureIsoExtent, isoAxes, baseCorners, type Vec3 } from '../framing';
import { buildQr } from '../../scene/qr';
import { HEDGE_RING, ISO_AZIMUTH, ISO_ELEVATION, cellForPlot } from '../../scene/constants';

const viewport = { width: 420, height: 800, dockPx: 200 };

describe('fitView', () => {
  it('zooms out in step with a denser QR so it keeps the same on-screen size', () => {
    const small = fitView(20, 20, viewport);
    const large = fitView(40, 40, viewport);
    expect(large.half / small.half).toBeCloseTo(2);
    expect(large.shift / small.shift).toBeCloseTo(2);
  });

  it('keeps the content clear of the dock', () => {
    const fit = fitView(20, 20, viewport);
    expect(fit.shift).toBeGreaterThan(0);
    expect(fit.shift).toBeLessThan(fit.half);
  });

  it('frames real short and long payloads at the same scale', () => {
    const scale = (text: string) => {
      const qr = buildQr(text);
      const rim = (qr.plot + HEDGE_RING * 2) * cellForPlot(qr);
      return fitView(rim / 2, rim / 2, viewport).half / rim;
    };
    expect(scale('https://a.co')).toBeCloseTo(scale('https://example.com/a/very/long/path/with/many/segments'), 6);
  });

  it('reserves the top strip as well as the dock', () => {
    // Use a wide viewport so the vertical fit is the binding constraint.
    const wide = { width: 1600, height: 800, dockPx: 200 };
    const withTop = fitView(20, 20, { ...wide, topPx: 120 });
    const withoutTop = fitView(20, 20, wide);
    // The frame must pull back and the content must move down into the strip.
    expect(withTop.half).toBeGreaterThan(withoutTop.half);
    expect(withTop.shift).toBeLessThan(withoutTop.shift);
  });

  it('uses a modest margin instead of the old huge one', () => {
    const fit = fitView(20, 20, viewport);
    expect(FIT_MARGIN).toBeGreaterThan(1);
    expect(FIT_MARGIN).toBeLessThan(2);
    expect(fit.half).toBeLessThan((20 * 800 / 600) * 2);
  });

  it('fits a wide viewport without over-zooming vertically', () => {
    const wide = fitView(1000, 1000, { width: 2400, height: 800, dockPx: 200 });
    const tall = fitView(1000, 1000, { width: 800, height: 800, dockPx: 200 });
    expect(wide.half).toBeLessThanOrEqual(tall.half * 1.001);
  });
});

describe('isoAxes', () => {
  it('returns orthonormal screen axes that tilt the world up', () => {
    const { right, up } = isoAxes(ISO_ELEVATION, ISO_AZIMUTH);
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
    expect(Math.abs(dot(right, up))).toBeLessThan(1e-9);
    expect(Math.hypot(...right)).toBeCloseTo(1, 9);
    expect(Math.hypot(...up)).toBeCloseTo(1, 9);
    // The screen-up axis carries world height, scaled by the camera elevation.
    expect(up[1]).toBeCloseTo(Math.cos(ISO_ELEVATION), 9);
  });
});

describe('measureIsoExtent', () => {
  it('grows with the height of the foliage points', () => {
    const flat: Vec3[] = [[0, 0, 0], [1, 0, 1]];
    const tall: Vec3[] = [[0, 0, 0], [0, 20, 0], [1, 0, 1]];
    const flatExt = measureIsoExtent(flat, ISO_ELEVATION, ISO_AZIMUTH);
    const tallExt = measureIsoExtent(tall, ISO_ELEVATION, ISO_AZIMUTH);
    expect(tallExt.halfV).toBeGreaterThan(flatExt.halfV);
    expect(tallExt.center[1]).toBeGreaterThan(flatExt.center[1]);
  });

  it('keeps the centre of the content above the base plane when there is foliage', () => {
    const points: Vec3[] = [[0, 0, 0], [0, 20, 0], [1, 0, 1]];
    const ext = measureIsoExtent(points, ISO_ELEVATION, ISO_AZIMUTH);
    expect(ext.center[1]).toBeGreaterThan(0);
    expect(ext.center[1]).toBeLessThan(20);
  });

  it('fits the plot slab exactly around its corners', () => {
    const corners = baseCorners(10, 0.9);
    const ext = measureIsoExtent(corners, ISO_ELEVATION, ISO_AZIMUTH);
    expect(ext.halfW).toBeGreaterThan(10);
    expect(ext.halfV).toBeGreaterThan(0);
    expect(ext.center[1]).toBeLessThanOrEqual(0);
  });

  it('adds padding to both halves and leaves the centre unchanged', () => {
    const points: Vec3[] = [[0, 0, 0], [4, 2, 1]];
    const a = measureIsoExtent(points, ISO_ELEVATION, ISO_AZIMUTH, 0.5);
    const b = measureIsoExtent(points, ISO_ELEVATION, ISO_AZIMUTH);
    expect(a.halfW - b.halfW).toBeCloseTo(0.5);
    expect(a.halfV - b.halfV).toBeCloseTo(0.5);
    expect(a.center).toEqual(b.center);
  });
});
