import type { Metadata } from "next";
import { NOINDEX } from "@/lib/seo";

// Personal unsubscribe links from marketing emails: never indexed.
export const metadata: Metadata = { title: "Unsubscribe", robots: NOINDEX };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
