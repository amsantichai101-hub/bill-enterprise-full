import './globals.css';
import type { Metadata, Viewport } from 'next';
import { Anuphan, Inter } from 'next/font/google';
import AppHeader from '@/components/AppHeader';
import { getServerSession } from '@/lib/server/session';

const anuphanThai = Anuphan({
  subsets: ['thai'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-apple-thai-only',
  display: 'swap',
  adjustFontFallback: false,
});

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-apple-latin',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'We Bill — แชร์บิลอัจฉริยะ พร้อมสแกนจ่ายและแนบสลิป',
    template: '%s | We Bill',
  },
  description:
    'We Bill แอปหารบิลสไตล์เรียบหรู เน้นมือถือ ลงทะเบียนชื่อเล่น แจ้งเตือน Push สแกน PromptPay QR และแนบสลิปอัปเดตอัตโนมัติ',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'We Bill',
  },
};

export const viewport: Viewport = {
  themeColor: '#f5f7fc',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession();

  return (
    <html lang="th" className={`${anuphanThai.variable} ${inter.variable}`}>
      <body>
        <div className="ambient-glow no-print" aria-hidden="true">
          <span className="glow-orb orb-1" />
          <span className="glow-orb orb-2" />
          <span className="glow-orb orb-3" />
        </div>
        <AppHeader session={session} />
        <div className="app-content-frame">{children}</div>
      </body>
    </html>
  );
}
