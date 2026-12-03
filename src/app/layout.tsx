import { Layers3, CircleUserRound, Bot } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "NIVASH CHEATS — Access Keys",
  description: "Time-limited access keys for NIVASH CHEATS.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  await headers();
  return (
    <html lang="en">
      <body>
        <div className="container">
          <header>
            <nav aria-label="Primary">
              <Link href="/" className="wordmark"><Layers3 aria-hidden="true" />NIVASH CHEATS</Link>
              <Link href="/pricing">Pricing</Link>
              <Link href="/setup">Setup</Link>
              <Link href="/faq">FAQ</Link>
              <Link href="/account" className="account-link"><CircleUserRound size={16} />Account</Link>
            </nav>
          </header>
          <main>{children}</main>
          <footer>
            <div>
              <Link href="/terms">Terms</Link>
              <Link href="/refund">Refunds</Link>
              <Link href="/privacy">Privacy</Link>
              <Link href="/login">Sign in</Link>
            </div>
            <p>Not affiliated with or endorsed by the game&apos;s publisher.</p>
          </footer>
        </div>
        <Link href="/assistant" className="fab-assistant" aria-label="AI Support Assistant" title="AI Support Assistant">
          <Bot size={22} aria-hidden="true" />
        </Link>
      </body>
    </html>
  );
}


