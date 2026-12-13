import type { Metadata } from "next";
import { privateMeta } from "@/lib/seo";

// Deliberately not linked from anywhere. Access is checked by the server (functions/admin).
export const metadata: Metadata = privateMeta("/app/admin/", "Admin", "Private.");
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
