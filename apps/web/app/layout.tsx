import type { ReactNode } from 'react';
import '../styles/globals.css';

// One weight of each family is preloaded (Feature006 §5.3); the rest load when used.
const PRELOAD = [
  '/fonts/mukta-devanagari-700-normal.woff2',
  '/fonts/noto-sans-devanagari-devanagari-400-normal.woff2',
];

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="hi">
      <head>
        {PRELOAD.map((href) => (
          <link key={href} rel="preload" as="font" type="font/woff2" href={href} crossOrigin="" />
        ))}
      </head>
      <body>{children}</body>
    </html>
  );
}
