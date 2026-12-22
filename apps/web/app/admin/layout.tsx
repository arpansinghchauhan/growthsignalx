import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AuthProvider } from '../../components/admin/auth-provider';
import { readWebConfig } from '../../lib/config';
import { isAdminHost } from '../../lib/edition-routing';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * `proxy.ts` already answers 404 for /admin on any other host; this repeats the check where the
 * pages render, so a request that somehow skipped the proxy still cannot reach the admin pages.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const host = (await headers()).get('host') ?? '';
  if (!isAdminHost(host, readWebConfig().adminHost)) notFound();
  return <AuthProvider>{children}</AuthProvider>;
}
