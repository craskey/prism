import { describe, expect, it } from 'vitest';
import { fitScale } from '../fit';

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
