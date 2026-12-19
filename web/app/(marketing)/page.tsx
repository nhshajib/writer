import { Reveal } from "@/components/interactions";
import { PressLink } from "@/components/interactions";
import type { Metadata } from "next";
import "@fontsource-variable/fraunces/full.css";
import Link from "next/link";
import "./home.css";
import { Logo } from "@/components/Logo";
import { HomeHeader } from "@/components/home/HomeHeader";
import { TypingDemo } from "@/components/home/TypingDemo";
import { JsonLd } from "@/components/seo/JsonLd";
import { pageMeta, SITE_URL } from "@/lib/seo";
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

const QUESTIONS: [string, string][] = [
  ["Does TypeWit write for me?", "No. It only types text you’ve written and approved."],
  ["Why does the demo backspace?", "Drafting (Pro) adds brief typos and false starts, then corrects them. Try Natural or Steady to see the free rhythms."],
  ["What happens to my formatting?", "TypeWit keeps headings, bold, italics, lists and links."],
  ["Can I change the text mid-session?", "Yes. Pause, edit the remaining text, then resume."],
  ["Can it stop overnight?", "Yes. Set writing hours in your time zone and schedule longer breaks."],
];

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

const ICON = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: 1.7, "aria-hidden": true } as const;

export default function Home() {
  return (
    <div className="hw" id="top">
      <HomeHeader />
      <main id="main" tabIndex={-1}>
        <div className="hw-hero wrap">
          <div className="opening">
            <h1><span>An auto typer</span> <span>for Google Docs</span> <span>and Word.</span></h1>
            <div className="intro">
              <p className="deck">Choose how long TypeWit takes to type your draft, from minutes to a week.</p>
              <div className="actions">
                <PressLink className="primary" href="/signup/">Start free</PressLink>
                <a className="quiet" href="#pricing">See pricing</a>
              </div>
            </div>
          </div>
          <TypingDemo />
        </div>

        <div className="wrap">
          <section className="hw-steps" id="how" aria-labelledby="how-title"><Reveal>
            <h2 id="how-title">How it works</h2>
            <ol role="list">
              <li><span className="number" aria-hidden="true">1.</span><div><h3>Paste your text</h3><p>You can also import a .docx, .md or .txt file.</p></div></li>
              <li><span className="number" aria-hidden="true">2.</span><div><h3>Choose a document</h3><p>Set the duration and choose a typing rhythm.</p></div></li>
              <li><span className="number" aria-hidden="true">3.</span><div><h3>Let TypeWit type</h3><p>Your words appear a few at a time, with pauses in between.</p></div></li>
            </ol>
          </Reveal></section>
        </div>

        <section className="platforms" aria-label="Where TypeWit runs">
          <div className="hw-app-inner wrap">
            <Reveal className="hw-app" index={0}>
              <svg className="hw-icon cloud" {...ICON} width={28} height={28}><path d="M6.25 18.8A5.25 5.25 0 0 1 5 8.44a7.25 7.25 0 0 1 14 1.1 4.75 4.75 0 0 1-.5 9.26Z" /></svg>
              <div><h3><Link href="/google-docs-auto-typer/">Google Docs</Link></h3><p>TypeWit runs in the cloud. You can close the tab or turn off your computer.</p></div>
            </Reveal>
            <Reveal className="hw-app" index={1}>
              <svg className="hw-icon laptop" {...ICON} width={28} height={28}><rect x="4" y="4" width="16" height="12.75" rx="1.6" /><path d="M4 16.75 1.5 19.5H22.5L20 16.75" /></svg>
              <div><h3><Link href="/word-auto-typer/">Microsoft Word</Link></h3><p>Keep the document open while the Word add-in types.</p></div>
            </Reveal>
          </div>
        </section>

        <div className="wrap">
          <section className="prices" id="pricing" aria-labelledby="plans-title">
            <div className="hw-section-head"><h2 id="plans-title">Plans</h2><Link className="quiet" href="/pricing/">Compare plans</Link></div>
            <div className="hw-plans">
              <Reveal className="hw-plan" index={0}><h3>Free</h3><p className="hw-price"><span>$0</span></p><div className="features"><p>250 words a day</p><p>Up to 60 minutes per session</p><p>No card needed</p></div></Reveal>
              <Reveal className="hw-plan" index={1}><h3>Day Pass</h3><p className="hw-price"><span>{DAY_PASS_PRICE}</span> <span className="per">for 24 hours</span></p><div className="features"><p>Unlimited words</p><p>Longer sessions</p></div></Reveal>
              <Reveal className="hw-plan" index={2}><h3>Pro</h3><p className="hw-price"><span>{PRO_PRICE.month.amount}</span> <span className="per">a month</span></p><p className="yearly">or {PRO_PRICE.year.amount} a month, billed {PRO_PRICE.year.total} yearly</p><div className="features"><p>Unlimited words for up to a week</p><p>3 sessions at once</p><p>3-day free trial</p></div></Reveal>
            </div>
          </section>

          <section className="hw-faq" id="questions" aria-labelledby="questions-title"><Reveal>
            <h2 id="questions-title">Questions</h2>
            <div className="questions">
              {QUESTIONS.map(([q, a]) => (
                <details key={q}>
                  <summary>{q}<span><svg className="hw-icon plus" {...ICON}><path d="M4 12h16m-8-8v16" /></svg><svg className="hw-icon minus" {...ICON}><path d="M4 12h16" /></svg></span></summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </Reveal></section>
        </div>
      </main>

      <footer>
        <div className="wrap foot-inner">
          <div className="foot-brand"><a className="hw-brand" href="#top" aria-label="TypeWit home"><span className="mark-space" aria-hidden="true"><Logo className="mark" /></span>TypeWit</a><p className="foot-line">TypeWit is an auto typer for Google Docs and Word.</p></div>
          <div className="groups">
            <nav aria-label="Product"><h3>Product</h3><a href="#how">How it works</a><Link href="/pricing/">Pricing</Link><Link href="/google-docs-auto-typer/">Google Docs</Link><Link href="/word-auto-typer/">Word</Link><Link href="/login/">Sign in</Link></nav>
            <nav aria-label="Help"><h3>Help</h3><Link href="/guides/">Guides</Link><Link href="/faq/">FAQ</Link><Link href="/support/">Support</Link><Link href="/about/">About</Link><a href={FACEBOOK_URL} rel="me noopener" target="_blank">Facebook</a></nav>
            <nav aria-label="Policies"><h3>Policies</h3><Link href="/privacy/">Privacy</Link><Link href="/terms/">Terms</Link><Link href="/cookies/">Cookies</Link><Link href="/responsible-use/">Responsible use</Link></nav>
          </div>
        </div>
      </footer>
      <JsonLd data={STRUCTURED_DATA} />
    </div>
  );
}
