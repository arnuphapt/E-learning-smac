import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { Toaster } from '@/components/ui/sonner';
import './globals.css';

// Self-hosted from Google Fonts, so the build never needs the network. Licences: app/fonts/OFL-*.txt
// One call per subset (a call takes one unicode-range); app/globals.css joins them and holds the fallback faces.
const plexSansThaiLatin = localFont({
  src: [
    { path: './fonts/ibm-plex-sans-thai-latin-400.woff2', weight: '400' },
    { path: './fonts/ibm-plex-sans-thai-latin-500.woff2', weight: '500' },
    { path: './fonts/ibm-plex-sans-thai-latin-600.woff2', weight: '600' },
    { path: './fonts/ibm-plex-sans-thai-latin-700.woff2', weight: '700' },
  ],
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
  variable: '--font-plex-sans-thai-latin',
  adjustFontFallback: false,
});

const plexSansThaiThai = localFont({
  src: [
    { path: './fonts/ibm-plex-sans-thai-thai-400.woff2', weight: '400' },
    { path: './fonts/ibm-plex-sans-thai-thai-500.woff2', weight: '500' },
    { path: './fonts/ibm-plex-sans-thai-thai-600.woff2', weight: '600' },
    { path: './fonts/ibm-plex-sans-thai-thai-700.woff2', weight: '700' },
  ],
  declarations: [{ prop: 'unicode-range', value: 'U+02D7, U+0303, U+0331, U+0E01-0E5B, U+200C-200D, U+25CC' }],
  variable: '--font-plex-sans-thai-thai',
  adjustFontFallback: false,
});

const plexSans = localFont({
  src: './fonts/ibm-plex-sans-latin.woff2',
  weight: '400 700',
  fallback: ['IBM Plex Sans Fallback'],
  preload: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
  variable: '--font-plex-sans',
  adjustFontFallback: false,
});

const plexMono = localFont({
  src: [
    { path: './fonts/ibm-plex-mono-latin-400.woff2', weight: '400' },
    { path: './fonts/ibm-plex-mono-latin-600.woff2', weight: '600' },
  ],
  fallback: ['IBM Plex Mono Fallback'],
  preload: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
  variable: '--font-plex-mono',
  adjustFontFallback: false,
});

const notoSerifThaiLatin = localFont({
  src: './fonts/noto-serif-thai-latin.woff2',
  weight: '400 600',
  preload: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
  variable: '--font-noto-serif-thai-latin',
  adjustFontFallback: false,
});

const notoSerifThaiThai = localFont({
  src: './fonts/noto-serif-thai-thai.woff2',
  weight: '400 600',
  preload: false,
  declarations: [{ prop: 'unicode-range', value: 'U+02D7, U+0303, U+0331, U+0E01-0E5B, U+200C-200D, U+25CC' }],
  variable: '--font-noto-serif-thai-thai',
  adjustFontFallback: false,
});

const fontVariables = [plexSansThaiLatin, plexSansThaiThai, plexSans, plexMono, notoSerifThaiLatin, notoSerifThaiThai]
  .map((font) => font.variable)
  .join(' ');

export const metadata: Metadata = {
  title: 'Digital Learning Space',
  description: 'พื้นที่เรียนรู้ดิจิทัลเกี่ยวกับสาระสำคัญทางการพยาบาล',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th" className={fontVariables}>
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
