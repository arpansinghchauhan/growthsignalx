import type { Config } from 'tailwindcss';

// Colours, radii and fonts point at the CSS variables in styles/tokens.css; no value lives here.
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './themes/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: 'var(--ink)', 2: 'var(--ink-2)' },
        paper: 'var(--paper)',
        surface: 'var(--surface)',
        line: 'var(--line)',
        primary: {
          DEFAULT: 'var(--primary)',
          ink: 'var(--primary-ink)',
          soft: 'var(--primary-soft)',
        },
        accent: { DEFAULT: 'var(--accent)', soft: 'var(--accent-soft)' },
        open: { DEFAULT: 'var(--open)', bg: 'var(--open-bg)' },
        closing: { DEFAULT: 'var(--closing)', bg: 'var(--closing-bg)' },
        closed: { DEFAULT: 'var(--closed)', bg: 'var(--closed-bg)' },
        alert: { DEFAULT: 'var(--alert)', bg: 'var(--alert-bg)' },
        focus: 'var(--focus)',
      },
      borderRadius: {
        card: 'var(--radius-card)',
        ctl: 'var(--radius-ctl)',
        chip: 'var(--radius-chip)',
      },
      boxShadow: { card: 'var(--shadow-card)' },
      fontFamily: { head: 'var(--font-head)', body: 'var(--font-body)' },
      maxWidth: { page: 'var(--max-width)', reading: 'var(--reading-width)' },
    },
  },
};

export default config;
