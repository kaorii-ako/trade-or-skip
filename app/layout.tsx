import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'Trade or Skip', description: 'Practice reading charts: trade or skip, then see what happened.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
