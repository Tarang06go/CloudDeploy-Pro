import type { Metadata } from 'next';
import './globals.css';
import { Navigation } from './navigation';

export const metadata: Metadata = {
  title: 'CloudDeploy Pro',
  description: 'Unified Deployment & Compute Platform',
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
