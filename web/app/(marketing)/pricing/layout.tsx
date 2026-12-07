import { Breadcrumbs } from "@/components/seo/Breadcrumbs";
import type { Metadata } from "next";
import { JsonLd } from "@/components/seo/JsonLd";
import { pageMeta } from "@/lib/seo";
import { PAGE_UPDATED } from "@/lib/search-content";
import { SOFTWARE, webPage } from "@/lib/structured-data";

const TITLE = "Try the Auto Typer Free | TypeWit Plans";
const DESCRIPTION = "Try the TypeWit auto typer free: 250 words a day with formatted paste. Compare a $3.99 Day Pass for 24 hours and Pro at $6.99/month or $60/year.";
export const metadata: Metadata = pageMeta("/pricing/", TITLE, DESCRIPTION);

/** The plans, with prices and billing periods, on the page that shows them. */
const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [{ ...webPage({ path: "/pricing/", name: TITLE, description: DESCRIPTION, published: "2026-10-16", updated: PAGE_UPDATED["/pricing/"] }), mainEntity: { "@id": SOFTWARE["@id"] } }, SOFTWARE],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <><div className="container"><Breadcrumbs items={[{ name: "Pricing", path: "/pricing/" }]} /></div>{children}<JsonLd data={STRUCTURED_DATA} /></>;
}
