import type { Metadata, Viewport } from "next";
import { Fira_Code, Fira_Sans } from "next/font/google";
import ApprovalPanel from "@/components/ApprovalPanel";
import Nav from "@/components/Nav";
import { useT } from "@/lib/i18n";
import "./globals.css";

const sans = Fira_Sans({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600"], variable: "--font-fira-sans", display: "swap" });
const mono = Fira_Code({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600"], variable: "--font-fira-code", display: "swap" });

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await useT();
  return { title: "agent-eval dashboard", description: t.appDesc };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { lang, t } = await useT();
  return (
    <html lang={lang} className={`${sans.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
          {t.skip}
        </a>
        <Nav lang={lang} labels={t.nav} />
        <main id="main" className="fade-in mx-auto max-w-6xl px-4 py-6 sm:px-6">
          {children}
        </main>
        <ApprovalPanel text={t.approval} />
      </body>
    </html>
  );
}
