import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nivash Touch Macro — Access Keys",
  description: "Time-limited access keys for the Nivash Touch Macro & Overlay Android app.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  await headers();
  return (
    <html lang="en">
      <body>
        <div className="container">
          <header>
            <nav aria-label="Primary">
              <Link href="/">Nivash Macro</Link>
              <Link href="/pricing">Pricing</Link>
              <Link href="/setup">Setup</Link>
              <Link href="/faq">FAQ</Link>
              <Link href="/account">Account</Link>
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
      </body>
    </html>
  );
}
