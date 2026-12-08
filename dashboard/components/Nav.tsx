"use client";

import { FlaskConical } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

type Props = { lang: "tr" | "en"; labels: { overview: string; runs: string; run: string; models: string; compare: string } };

export default function Nav({ lang, labels }: Props) {
  const path = usePathname();
  const router = useRouter();
  const links = [
    { href: "/", label: labels.overview },
    { href: "/runs", label: labels.runs },
    { href: "/run", label: labels.run },
    { href: "/models", label: labels.models },
    { href: "/compare", label: labels.compare },
  ];
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

  const setLang = (l: "tr" | "en") => {
    document.cookie = `lang=${l}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex min-h-12 items-center gap-2 font-semibold tracking-tight">
          <FlaskConical aria-hidden size={18} />
          <span>agent-eval</span>
        </Link>
        <nav aria-label="Primary" className="flex gap-1 overflow-x-auto">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={active(l.href) ? "page" : undefined}
              className={`flex min-h-10 items-center rounded-md px-3 text-sm font-medium transition-colors duration-150 ${
                active(l.href) ? "bg-surface-2 text-fg" : "text-muted hover:text-fg"
              }`}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div role="group" aria-label="Language" className="ml-auto flex rounded-md border border-line p-0.5 text-xs font-medium">
          {(["tr", "en"] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLang(l)}
              aria-pressed={lang === l}
              className={`min-h-8 min-w-9 rounded px-2 uppercase ${lang === l ? "bg-fg text-bg" : "text-muted hover:text-fg"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}
