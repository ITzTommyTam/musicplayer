import type { Metadata, Viewport } from 'next';
import {
  Bricolage_Grotesque,
  JetBrains_Mono,
  Plus_Jakarta_Sans,
} from 'next/font/google';
import './globals.css';

const bricolage = Bricolage_Grotesque({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Wave — Minimalist Hi-Res Audio',
  description:
    'Minimalist lossless FLAC music player with continuous playback, spinning vinyl visuals, fluid ambient motion, and instant search.',
  openGraph: {
    title: 'Wave — Minimalist Hi-Res Audio',
    description:
      'Minimalist lossless FLAC music player with continuous playback, spinning vinyl visuals, fluid ambient motion, and instant search.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Wave — Minimalist Hi-Res Audio',
    description:
      'Minimalist lossless FLAC music player with continuous playback, spinning vinyl visuals, fluid ambient motion, and instant search.',
  },
};

export const viewport: Viewport = {
  themeColor: '#07070A',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${bricolage.variable} ${jakarta.variable} ${jetbrainsMono.variable} dark`}
    >
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#07070A] font-sans text-zinc-100 antialiased selection:bg-amber-300/20 selection:text-amber-100 overflow-x-hidden"
      >
        {children}
      </body>
    </html>
  );
}
