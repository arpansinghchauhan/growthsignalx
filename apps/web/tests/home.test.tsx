import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import HomePage from '../app/(public)/page';
import RootLayout from '../app/layout';
import en from '../i18n/en.json';
import hi from '../i18n/hi.json';

afterEach(cleanup);

describe('home page', () => {
  it('shows the Hindi catalogue text', () => {
    render(<HomePage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(hi.home.title);
    expect(screen.getByText(hi.home.status)).toBeTruthy();
  });

  it('declares the page language as Hindi', () => {
    expect(RootLayout({ children: null }).props.lang).toBe('hi');
  });

  it('preloads one weight of each font family', () => {
    const html = renderToStaticMarkup(RootLayout({ children: null }));
    expect(html).toContain('href="/fonts/mukta-devanagari-700-normal.woff2"');
    expect(html).toContain('href="/fonts/noto-sans-devanagari-devanagari-400-normal.woff2"');
  });

  it('styles the page with token-backed classes only', () => {
    const { container } = render(<HomePage />);
    expect(container.innerHTML).toMatch(/bg-surface/);
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('keeps the two catalogues in step', () => {
    expect(Object.keys(en.home)).toEqual(Object.keys(hi.home));
  });
});
