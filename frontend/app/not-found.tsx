import Link from "next/link";

export default function NotFound() {
  return (
    <main className="container section-block" id="main-content">
      <p className="eyebrow">404 · Page not found</p>
      <h1>We couldn’t find that page.</h1>
      <p className="hero-copy">The link may be outdated, or the page may have moved.</p>
      <Link className="button button-primary" href="/">
        Return to the IT Club home page
      </Link>
    </main>
  );
}