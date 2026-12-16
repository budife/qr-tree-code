import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildPlot } from '../plot';
import { buildQr } from '../qr';
import { cellForPlot } from '../constants';
import { moduleToWorld, QUIET_ZONE } from '../qr';
import type { Palette } from '../palette';

const palette: Palette = {
  id: 'summer',
  label: 'Summer',
  leaf: ['#4a8f3c', '#5aa048', '#3d7a33'],
  qrLeaf: ['#2c5c28', '#356b2f'],
  bark: '#6b4a2f',
  barkDark: '#4a3220',
  slab: '#2b2b2b',
  moduleDark: '#101010',
  moduleLight: '#e8e8e8',
  hedge: ['#2f6b3a', '#3a7d45', '#275a31'],
  ground: '#1a1a1a',
};

function tilePosition(mesh: THREE.InstancedMesh, i: number): [number, number, number] {
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(i, m);
  const pos = new THREE.Vector3();
  pos.setFromMatrixPosition(m);
  return [pos.x, pos.y, pos.z];
}

describe('plot tile layout', () => {
  it('places every tile at its module position', () => {
    const qr = buildQr('https://example.com');
    const cell = cellForPlot(qr);
    const plot = buildPlot(qr, palette, cell);
    const plotUnits = qr.plot * cell;

    for (let py = 0; py < qr.plot; py++) {
      for (let px = 0; px < qr.plot; px++) {
        const i = py * qr.plot + px;
        const [x, , z] = tilePosition(plot.tiles, i);
        const expected = moduleToWorld(px, py, qr.plot, cell);
        // moduleToWorld centres each module; tiles are offset by half a cell.
        expect(Math.abs(x - expected.x)).toBeLessThan(cell * 0.1);
        expect(Math.abs(z - expected.z)).toBeLessThan(cell * 0.1);
      }
    }
    expect(plotUnits).toBeCloseTo(37 * cell, 9);
  });

  it('setQr rewrites the pattern for a new matrix with the same size', () => {
    const qrA = buildQr('https://example.com');
    const qrB = buildQr('https://qr.budd.my.id');
    expect(qrA.plot).toBe(qrB.plot);
    expect(qrA.dark).not.toEqual(qrB.dark);

    const cell = cellForPlot(qrA);
    const plot = buildPlot(qrA, palette, cell);

    // Recolouring alone must not move or recolour tiles for the old pattern.
    plot.applyPalette(palette);

    plot.setQr(qrB, palette);

    const qx = (i: number) => {
      const py = Math.floor(i / qrB.plot);
      const px = i % qrB.plot;
      const mx = px - QUIET_ZONE;
      const my = py - QUIET_ZONE;
      const inside = mx >= 0 && my >= 0 && mx < qrB.size && my < qrB.size;
      return inside ? qrB.dark[my * qrB.size + mx] : false;
    };

    let darkMismatches = 0;
    for (let i = 0; i < qrB.plot * qrB.plot; i++) {
      const [x, y, z] = tilePosition(plot.tiles, i);
      const py = Math.floor(i / qrB.plot);
      const px = i % qrB.plot;
      const expected = moduleToWorld(px, py, qrB.plot, cell);
      if (Math.abs(x - expected.x) > cell * 0.01 || Math.abs(z - expected.z) > cell * 0.01) darkMismatches++;
      // y encodes the flag: dark tiles sit -0.06, light -0.14.
      const expectedY = qx(i) ? -0.06 : -0.14;
      expect(Math.abs(y - expectedY)).toBeLessThan(0.01);
    }
    expect(darkMismatches).toBe(0);
  });

  it('keeps the ground world size fixed when the QR version grows', () => {
    const sizes = ['https://a.co', 'https://example.com/some/longer/path/with/extra/segments'].map((t) => {
      const qr = buildQr(t);
      return qr.plot * cellForPlot(qr);
    });
    expect(sizes[1]).toBeCloseTo(sizes[0], 9);
  });
});