import type { ReactNode } from 'react';
import { SiteHeader } from '@/ui/components';

export default function ShopLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="shell">{children}</main>
    </>
  );
}
