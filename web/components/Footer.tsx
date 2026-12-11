import Link from "next/link";
import { Logo, Wordmark } from "@/components/Logo";
import { Icon } from "@/components/Icons";
import { FACEBOOK_URL } from "@/lib/site";
import { ThemeToggle } from "@/components/ThemeToggle";

export function Footer({compact=false}:{compact?:boolean}) {
  if(compact) return <footer className="site-footer home-footer"><div className="home-footer-base"><span>© {new Date().getFullYear()} TypeWit</span><nav aria-label="Resources and legal"><Link href="/about/">About</Link><Link href="/support/">Support</Link><Link href="/privacy/">Privacy</Link><Link href="/terms/">Terms</Link><Link href="/cookies/">Cookies</Link><Link href="/subprocessors/">Service providers</Link><Link href="/responsible-use/">Responsible use</Link><a href={FACEBOOK_URL} rel="me noopener" target="_blank">Facebook</a></nav><ThemeToggle /></div></footer>;

  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-top">
          <div className="footer-brand">
            <Link href="/" className="brand" aria-label="TypeWit home"><Logo /><Wordmark /></Link>
            <p className="footer-about">Your approved text, entered into Google Docs and Microsoft Word on your schedule.</p>
          </div>
          <Link href="/signup/" className="btn footer-start">Start for free <Icon.arrowRight /></Link>
        </div>
        {/* Product pages are in the header menu on every page, so the footer keeps only company, help and legal links. */}
        <nav aria-label="Company and legal" className="footer-links">
          <Link href="/about/">About</Link>
          <Link href="/support/">Support</Link>
          <Link href="/responsible-use/">Responsible use</Link>
          <Link href="/privacy/">Privacy</Link>
          <Link href="/terms/">Terms</Link>
          <Link href="/cookies/">Cookies</Link>
          <Link href="/subprocessors/">Service providers</Link>
          <a href={FACEBOOK_URL} rel="me noopener" target="_blank">Facebook</a>
        </nav>
        <div className="footer-base">
          <span>© {new Date().getFullYear()} TypeWit · Payments handled by Stripe</span>
          <ThemeToggle />
          <span>For authorized testing and document workflows. Academic cheating and false claims of authorship are prohibited.</span>
        </div>
      </div>
    </footer>
  );
}
