import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.join(__dirname, '..');
const css = readFileSync(path.join(root, 'styles/fonts.css'), 'utf8');

describe('self-hosted fonts', () => {
  const files = [...css.matchAll(/url\('\/fonts\/([^']+)'\)/g)].map((match) => match[1]);

  it('declares Mukta and Noto Sans Devanagari with font-display: swap', () => {
    expect(css).toContain("font-family: 'Mukta'");
    expect(css).toContain("font-family: 'Noto Sans Devanagari'");
    const faces = css.match(/@font-face/g)?.length ?? 0;
    expect(css.match(/^\s+font-display: swap;/gm)?.length).toBe(faces);
  });

  it('points only at woff2 files that exist in public/fonts', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(file.endsWith('.woff2')).toBe(true);
      expect(existsSync(path.join(root, 'public/fonts', file))).toBe(true);
    }
  });

  it('never loads a font from another host', () => {
    expect(css).not.toMatch(/https?:\/\//);
  });
});
