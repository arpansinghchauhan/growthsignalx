import { fitScale } from '../render/pdf-renderer';

describe('fitScale', () => {
  it('keeps the scale for an ordinary A4 page at 170 DPI', () => {
    const scale = 170 / 72;
    expect(fitScale(595, 842, scale, 25_000_000)).toBe(scale);
  });

  it('shrinks a huge MediaBox so the image stays within the pixel cap', () => {
    const scale = fitScale(14_400, 14_400, 170 / 72, 25_000_000);
    const pixels = 14_400 * scale * (14_400 * scale);
    expect(scale).toBeLessThan(170 / 72);
    expect(pixels).toBeLessThanOrEqual(25_000_000 * 1.0001);
  });

  it('keeps the scale when the page size is not a finite number', () => {
    expect(fitScale(Number.NaN, 842, 2, 1000)).toBe(2);
  });
});
