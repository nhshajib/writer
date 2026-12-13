import type { Metadata } from "next";
import { ADMIN_PATH } from "@/lib/admin";
import { privateMeta } from "@/lib/seo";

// Deliberately not linked from anywhere. Access is checked by the server (functions/admin).
export const metadata: Metadata = privateMeta(ADMIN_PATH, "Private", "Private.");
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
