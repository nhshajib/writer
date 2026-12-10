import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/Icons";
import { LivePreview } from "@/components/marketing/LivePreview";
import { JsonLd } from "@/components/seo/JsonLd";
import { pageMeta, SITE_URL } from "@/lib/seo";
import { GUIDES } from "@/lib/search-content";
import { DAY_PASS_PRICE, FACEBOOK_URL, PRO_PRICE, SAASHUB_URL, SUPPORT_EMAIL } from "@/lib/site";
import { ORGANIZATION_ID, SOFTWARE } from "@/lib/structured-data";

const HOME_TITLE = "TypeWit — Auto Typer for Google Docs & Word";
const HOME_DESCRIPTION = "TypeWit enters your approved text into Google Docs and Word, keeping supported formatting. Try 250 words a day free, or a $3.99 Day Pass for 24 hours.";

export const metadata: Metadata = {
  ...pageMeta(
    "/",
    "Auto Typer for Google Docs & Word",
    HOME_DESCRIPTION,
    { openGraph: { title: HOME_TITLE }, twitter: { title: HOME_TITLE } },
  ),
  title: { absolute: HOME_TITLE },
};

/** The guides most visitors start with, by task. */
const FEATURED_GUIDES = ["choose-google-docs-auto-typer", "paste-text-keep-formatting-google-docs", "auto-type-text-microsoft-word"]
  .map((slug) => GUIDES.find((g) => g.slug === slug)!);

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": ORGANIZATION_ID,
      name: "TypeWit",
      alternateName: ["Typewit", "Type Wit"],
      legalName: "Typewit Organization",
      address: { "@type": "PostalAddress", addressCountry: "BD" },
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/brand/mark-512.png`,
      email: SUPPORT_EMAIL,
      sameAs: [FACEBOOK_URL, SAASHUB_URL],
      description: "Operator of TypeWit, the scheduled text-entry app for Google Docs and Microsoft Word.",
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: "TypeWit",
      alternateName: ["Typewit", "Type Wit", "typewit.com"],
      url: `${SITE_URL}/`,
      inLanguage: "en",
      description: HOME_DESCRIPTION,
      publisher: { "@id": ORGANIZATION_ID },
    },
    SOFTWARE,
  ],
};

export default function Home() {
  return (
    <>
      <section className="home-hero" aria-labelledby="hero-title">
        <div className="home-copy">
          <h1 id="hero-title" className="home-eyebrow">TypeWit: auto typer for Google Docs and Word</h1>
          <p className="home-slogan">
            <span>Your words.</span>
            <br />Entered at<br className="desktop-break" /> your pace.
          </p>
          <p className="home-description">
            TypeWit is an auto typer for Google Docs and Word. Enter your approved
            draft gradually, keeping supported headings, bold, italic, bullets and highlights.
          </p>
          <div className="home-actions">
            <Link href="/signup/" className="btn btn-primary" id="hero-cta">
              <Icon.arrowRight />Get started free
            </Link>
            <Link href="/how-it-works/" className="btn btn-secondary">
              See how it works
            </Link>
          </div>
          <ul className="home-benefits">
            <li>250 words daily</li>
            <li>No card needed</li>
            <li>Pause anytime</li>
          </ul>
        </div>
        <div className="home-visual">
                              <LivePreview />
                  </div>
      </section>

      <div className="home-more">

        <section className="home-providers" aria-labelledby="where-title">
          <h2 id="where-title">Works where you write</h2>
          <div className="home-cards">
            <Link href="/google-docs-auto-typer/" className="home-card">
              <h3>Google Docs auto typer</h3>
              <p>Runs in the cloud. Close the tab and it keeps going.</p>
              <span>Google Docs details <Icon.arrowRight /></span>
            </Link>
            <Link href="/word-auto-typer/" className="home-card">
              <h3>Microsoft Word auto typer</h3>
              <p>An add-in for Word. Runs while your document is open.</p>
              <span>Word details <Icon.arrowRight /></span>
            </Link>
          </div>
        </section>

        
        <section className="home-guides" aria-labelledby="guides-title">
          <h2 id="guides-title">Guides</h2>
          <ul>
            {FEATURED_GUIDES.map((g) => <li key={g.slug}><Link href={`/guides/${g.slug}/`}>{g.title}</Link></li>)}
          </ul>
          <Link href="/guides/">All guides <Icon.arrowRight /></Link>
        </section>

              </div>
      <JsonLd data={STRUCTURED_DATA} />
    </>
  );
}
