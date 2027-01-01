import { describe, expect, it } from 'vitest';
import { clampZoom, fitScale, pinchFactor } from '../fit';

const room = { width: 1000, height: 500 };

describe('viewer size', () => {
  it('shows a small capture at its real size, never larger', () => {
    expect(fitScale({ width: 200, height: 100 }, room)).toBe(1);
  });

  it('shrinks a wide capture to the width', () => {
    expect(fitScale({ width: 2000, height: 400 }, room)).toBe(0.5);
  });

  it('shrinks a slightly tall capture so all of it shows', () => {
    expect(fitScale({ width: 800, height: 625 }, room)).toBe(0.8);
  });

  it('fits only the width of a long page, so its text stays readable', () => {
    expect(fitScale({ width: 2000, height: 8000 }, room)).toBe(0.5);
  });

  it('treats a capture as a long page only above 1.5 windows', () => {
    expect(fitScale({ width: 1000, height: 750 }, room)).toBeCloseTo(500 / 750);
    expect(fitScale({ width: 1000, height: 751 }, room)).toBe(1);
  });
});

describe('viewer zoom', () => {
  it('stays between 1 and 8', () => {
    expect(clampZoom(0.5)).toBe(1);
    expect(clampZoom(2)).toBe(2);
    expect(clampZoom(20)).toBe(8);
  });

  it('comes back to exactly 1 after zooming in and out', () => {
    for (let steps = 1; steps <= 9; steps++) {
      let zoom = 1;
      for (let i = 0; i < steps; i++) zoom = clampZoom(zoom * 1.25);
      for (let i = 0; i < steps; i++) zoom = clampZoom(zoom / 1.25);
      expect(zoom).toBe(1);
    }
  });

  it('adds up the tiny steps of a slow pinch', () => {
    let zoom = 1;
    for (let i = 0; i < 100; i++) zoom = clampZoom(zoom * pinchFactor(-0.3));
    expect(zoom).toBeCloseTo(1.35, 2); // 1.003, a hundred times
  });

  it('zooms in when fingers spread, out when they close, and limits a mouse wheel notch', () => {
    expect(pinchFactor(-4)).toBe(1.04);
    expect(pinchFactor(0)).toBe(1);
    expect(pinchFactor(4)).toBe(0.96);
    expect(pinchFactor(-120)).toBe(1.25);
    expect(pinchFactor(120)).toBe(0.75);
  });
});
