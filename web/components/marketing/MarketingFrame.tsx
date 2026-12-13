"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";

export function MarketingFrame({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const home = path === "/";
  const router = useRouter();
  useEffect(() => {
    if (!home) return;
    // Old homepage anchors that now live on their own pages. #how, #pricing and
    // #questions are real sections on the homepage again.
    const follow = () => {
      const target: Record<string, string> = {
        "#features": "/how-it-works/#features",
        "#faq": "#questions",
      };
      const next = target[window.location.hash];
      if (next) router.replace(next);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [home, router]);
  // The homepage brings its own header, main and footer.
  if (home) return <>{children}</>;
  return (
    <div className="marketing-shell">
      <div className="marketing-frame">
        <Header />
        <main id="main" tabIndex={-1}>{children}</main>
        <Footer />
      </div>
    </div>
  );
}
