import type { Metadata } from 'next';
import './globals.css';
import { Navigation } from './navigation';

export const metadata: Metadata = {
  title: 'Kavyr',
  description:
    'Infrastructure, on demand. Deploy releases and process images in the Kavyr workspace.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <Navigation>{children}</Navigation>
      </body>
    </html>
  );
}
