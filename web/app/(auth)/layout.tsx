"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { AuthFooter } from "@/components/auth/AuthChrome";
import { Logo, Wordmark } from "@/components/Logo";

/**
 * One focused, card-free shell for sign-in, sign-up and password reset, so the three read as one flow.
 * Sign-in renders its own header (it swaps the artwork for a back button); the others get it here.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname().replace(/\/$/, "");
  return (
    <div className="signin-page">
      <main id="main" tabIndex={-1} className="signin-main">
        {pathname === "/login" ? children : (
          <div className="signin-flow">
            <header className="signin-header">
              <Link href="/" className="signin-brand" aria-label="TypeWit home"><Logo /><Wordmark /></Link>
            </header>
            <section className="signin-content">{children}</section>
          </div>
        )}
      </main>
      <AuthFooter fullNames />
    </div>
  );
}
