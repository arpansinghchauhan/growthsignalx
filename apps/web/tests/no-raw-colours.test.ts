import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', '.next', 'coverage', 'test-results', 'public', 'tests']);
// Hex codes and colour functions; `rgb(var(--x))` style references are not raw values.
const RAW_COLOUR =
  /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(\s*[\d.]|\b(?:color-mix|color)\(/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(css|ts|tsx|mts)$/.test(entry.name) ? [full] : [];
  });
}

describe('design tokens', () => {
  it('keeps raw colours in styles/tokens.css only', () => {
    const offenders = sourceFiles(root)
      .filter((file) => path.relative(root, file).replaceAll('\\', '/') !== 'styles/tokens.css')
      .filter((file) => RAW_COLOUR.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(root, file));
    expect(offenders).toEqual([]);
  });

  it('the scan recognises raw colours (it is not blind)', () => {
    for (const sample of [
      '#fff',
      'color: #0E5C57;',
      'rgb(1 2 3)',
      'rgba(0,0,0,.5)',
      'hsl(10 20% 30%)',
      'lab(50% 40 59)',
      'lch(50% 40 59)',
      'color-mix(in srgb, red 50%, blue)',
      'color(display-p3 1 0 0)',
    ])
      expect(RAW_COLOUR.test(sample)).toBe(true);
    expect(RAW_COLOUR.test('var(--ink)')).toBe(false);
  });

  it('defines every token of Feature006 §5.2', () => {
    const css = readFileSync(path.join(root, 'styles/tokens.css'), 'utf8');
    for (const name of [
      'ink',
      'ink-2',
      'paper',
      'surface',
      'line',
      'primary',
      'primary-ink',
      'primary-soft',
      'accent',
      'accent-soft',
      'open',
      'open-bg',
      'closing',
      'closing-bg',
      'closed',
      'closed-bg',
      'alert',
      'alert-bg',
      'focus',
      'radius-card',
      'radius-ctl',
      'font-head',
      'font-body',
    ]) {
      expect(css).toContain(`--${name}:`);
    }
  });
});
