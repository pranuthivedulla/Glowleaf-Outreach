import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glowleaf creator outreach",
  description: "Upload a campaign roster; every creator is confirmed or accounted for.",
};

/** Glowleaf's own mark: a leaf, drawn here rather than borrowed from anywhere. */
function Mark() {
  return (
    <svg className="mark" width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#e3f7ee" />
      <path
        d="M23.5 8.5c0 7.2-4.2 12.2-10.4 12.2-1.2 0-2.3-.2-3.2-.5C9.4 13.7 14.3 9 21 8.6c.9-.1 1.7-.1 2.5-.1Z"
        fill="#0e9f6e"
      />
      <path
        d="M8.5 24c1.4-5 4.6-8.8 9.2-11"
        stroke="#077a53"
        strokeWidth="1.8"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header>
          <Mark />
          <span className="wordmark">
            glow<span>leaf</span>
          </span>
          <nav>
            <a href="/">Upload</a>
            <a href="/summary">Runs</a>
          </nav>
        </header>
        <main>{children}</main>
        <footer>
          Fees are decided in code, never by the model. No fee above a creator&rsquo;s approved maximum is
          ever sent, and a creator who asks not to be contacted again never is.
        </footer>
      </body>
    </html>
  );
}
