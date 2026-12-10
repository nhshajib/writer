import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/newsreader/opsz.css";
import "./globals.css";
import { MobileViewport } from "@/components/MobileViewport";
import { SignInPreferenceTracker } from "@/components/auth/SignInPreferenceTracker";
import { RecoveryRedirect } from "@/components/RecoveryRedirect";
import { ErrorReporting } from "@/components/ErrorReporting";
import { PUBLIC_ROBOTS, SITE_URL } from "@/lib/seo";
import { THEME_SCRIPT } from "@/lib/themeScript";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  robots: PUBLIC_ROBOTS,
  appleWebApp: { capable: true, title: "TypeWit", statusBarStyle: "default" },
  title: {
    default: "TypeWit — Auto Typer for Google Docs & Word",
    template: "%s · TypeWit",
  },
  description:
    "TypeWit enters your approved text into Google Docs and Word, keeping supported formatting. Try 250 words a day free, or a $3.99 Day Pass for 24 hours.",
  // Google Search Console ownership check: set NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION to the code from its
  // "HTML tag" method (the content="…" value) in the hosting settings, then rebuild.
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? { verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION } }
    : {}),
  twitter: { card: "summary_large_image", images: [`${SITE_URL}/twitter-image.png`] },
  openGraph: {
    title: "TypeWit — Auto Typer for Google Docs & Word",
    description: "TypeWit enters your approved text into Google Docs and Word, keeping supported formatting. Try 250 words a day free, or a $3.99 Day Pass for 24 hours.",
    url: SITE_URL,
    siteName: "TypeWit",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the layout reach the screen edges on iPhone; safe-area padding keeps content clear.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbf9f5" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1620" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Search Console verification for the Vercel test copy (writer-one-gilt.vercel.app), so it can be removed from Google search. Keep after verification. */}
        <meta name="google-site-verification" content="7zR3nvdoPhwU-n6OqOB-VX-p48ylFJrn4YRWIIs2T20" />
        {/* Apply a Light or Dark choice before the first paint, so the page doesn't flash. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a href="#main" className="skip-link">Skip to main content</a>
        <MobileViewport /><RecoveryRedirect /><ErrorReporting /><SignInPreferenceTracker />
        {children}
      </body>
    </html>
  );
}
