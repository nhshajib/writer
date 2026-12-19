import { PressLink } from "@/components/interactions";
import Link from "next/link";
import { Breadcrumbs } from "@/components/seo/Breadcrumbs";
export function InformationPage(
  { title, intro, path, crumb = title, children }: {
    title: string;
    /** Short breadcrumb label when the H1 is long. */
    crumb?: string;
    intro: string;
    path: string;
    children: React.ReactNode;
  },
) {
  return (
    <div className="information-page container">
      <Breadcrumbs items={[{ name: crumb, path }]} />
      <header className="information-heading">
        <h1>{title}</h1>
        <p>{intro}</p>
      </header>
      {children}
      <div className="information-end">
        <PressLink className="btn btn-primary" href="/signup/">
          Get started free
        </PressLink>
        <Link href="/pricing/">Compare plans →</Link>
      </div>
    </div>
  );
}
