import {
  EMPTY_APP_BRANDING,
  getAppBrandingSafe,
} from "busabase-core/domains/settings/logic/app-branding-store";
import type { Metadata } from "next";

import { headers } from "next/headers";
import { getDb } from "~/db";
import { getBusabaseAppLL, getBusabaseLocaleFromRequestHeaders } from "~/lib/i18n";
import { Providers } from "./providers";
import "./global.css";

export async function generateMetadata(): Promise<Metadata> {
  const headerList = await headers();
  const locale = getBusabaseLocaleFromRequestHeaders(headerList);
  const LL = getBusabaseAppLL(locale);

  // The root layout's metadata is already per-request (it reads `headers()`),
  // so the white-label name can simply be read from the DB here — no
  // client-side `document.title` hack needed, and the branded title is present
  // in the very first HTML byte (and in the busabase-desktop window title).
  // `getAppBrandingSafe` swallows a missing/unmigrated DB so a cold first boot
  // still renders the stock title instead of erroring the whole page.
  const branding = await (async () => {
    try {
      return await getAppBrandingSafe(await getDb());
    } catch {
      return EMPTY_APP_BRANDING;
    }
  })();

  return {
    title: branding.name || LL.seo.title(),
    description: branding.description || LL.seo.description(),
    icons: {
      icon: branding.logoUrl || "/icon.svg",
    },
  };
}

interface Props {
  children: React.ReactNode;
}

export default async function RootLayout({ children }: Props) {
  const headerList = await headers();
  const locale = getBusabaseLocaleFromRequestHeaders(headerList);

  return (
    <html
      lang={locale}
      style={{ "--font-inter": "Arial, sans-serif", "--font-fraunces": "Georgia, serif", "--font-noto-serif-sc": "serif" } as React.CSSProperties}
      suppressHydrationWarning
    >
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
