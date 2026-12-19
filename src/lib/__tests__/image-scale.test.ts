import { describe, expect, it } from 'vitest';
import { imageScale } from '../captures';

// A PNG header with an optional pHYs chunk (pixels per metre, unit = 1 for metre).
function png(ppm?: number) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const chunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
  const be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const ihdr = chunk('IHDR', [...be(10), ...be(10), 8, 6, 0, 0, 0]);
  const phys = ppm ? chunk('pHYs', [...be(ppm), ...be(ppm), 1]) : [];
  return new Blob([new Uint8Array([...sig, ...ihdr, ...phys, ...chunk('IDAT', [0])])], { type: 'image/png' });
}

describe('imageScale', () => {
  it('reads retina from a 144 DPI PNG (macOS) and a 192 DPI PNG (Windows)', async () => {
    expect(await imageScale(png(5669))).toBe(2);
    expect(await imageScale(png(7559))).toBe(2);
  });
  it('treats 72/96 DPI or no resolution as 1×', async () => {
    expect(await imageScale(png(2835))).toBe(1);
    expect(await imageScale(png(3780))).toBe(1);
    expect(await imageScale(png())).toBe(1);
  });
  it('treats non-PNG images as 1×', async () => {
    expect(await imageScale(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }))).toBe(1);
  });
});
