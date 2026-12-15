import { cleanup, render, screen } from '@testing-library/react';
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

  it('keeps the two catalogues in step', () => {
    expect(Object.keys(en.home)).toEqual(Object.keys(hi.home));
  });
});
