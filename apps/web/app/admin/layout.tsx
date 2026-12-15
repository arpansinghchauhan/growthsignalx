import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AuthProvider } from '../../components/admin/auth-provider';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}
