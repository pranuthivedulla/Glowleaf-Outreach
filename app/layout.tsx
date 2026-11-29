import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Glowleaf creator outreach",
  description: "Upload a campaign roster; every creator is confirmed or accounted for.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header>
          <strong>Glowleaf</strong> creator outreach
          <nav>
            <a href="/">Upload</a>
            <a href="/summary">Runs</a>
          </nav>
        </header>
        <main>{children}</main>
        <footer>
          Fees are decided in code, never by the model. No fee above a creator&rsquo;s approved maximum is ever sent.
        </footer>
      </body>
    </html>
  );
}
