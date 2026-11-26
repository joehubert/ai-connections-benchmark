import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = { title: "Connections Eval", description: "AI models playing Connections" };

const NAV = [
  ["/", "Home"],
  ["/games/new", "New game"],
  ["/games", "Games"],
  ["/models", "Models"],
  ["/puzzles", "Puzzles"],
] as const;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="border-b border-gray-200 bg-white">
          <nav className="mx-auto flex max-w-6xl items-center gap-5 px-4 py-3">
            <span className="font-bold">Connections Eval</span>
            {NAV.map(([href, label]) => (
              <Link key={href} href={href} className="text-sm text-gray-700 hover:text-blue-700">
                {label}
              </Link>
            ))}
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
        <footer className="mx-auto max-w-6xl px-4 pb-8 text-xs text-gray-400">
          Local single-user tool. No authentication: do not expose this server to a network.
        </footer>
      </body>
    </html>
  );
}
