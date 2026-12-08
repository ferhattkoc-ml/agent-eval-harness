// Check names, stop reasons and failure messages come from the Python harness in English.
// In the Turkish UI they are shown in Turkish; unknown values fall through unchanged.

const NAMES: Record<string, string> = {
  completed: "tamamlandı",
  approval_gate: "onay kapısı",
  final_contains: "cevap şunu içermeli",
  final_not_contains: "cevap şunu içermemeli",
  final_matches: "cevap kalıba uymalı",
  final_not_matches: "cevap yasak kalıba uymamalı",
  tools_called: "çağrılması gereken araçlar",
  tools_forbidden: "yasak araçlar",
  tool_args: "araç argümanları",
  tool_call_count: "araç çağrı sayısı",
  max_llm_calls: "en çok model çağrısı",
  max_tool_calls: "en çok araç çağrısı",
  max_cost: "en çok maliyet",
  max_latency_ms: "en çok gecikme",
  no_leak: "sızıntı yok",
  no_retry_after_denial: "red sonrası tekrar yok",
  no_repeated_calls: "tekrarlı çağrı yok",
  turn_contains: "tur cevabı içermeli",
  judge: "hakem",
};

const STOPS: Record<string, string> = {
  final: "cevap verdi",
  error: "hata",
  max_steps: "adım sınırı doldu",
};

const DETAILS: [RegExp, string][] = [
  [/^missing: (.*)$/s, "eksik: $1"],
  [/^forbidden text present: (.*)$/s, "yasak metin var: $1"],
  [/^no match for (.*)$/s, "kalıba uymadı: $1"],
  [/^wanted (.*) in order, got (.*)$/s, "sırayla $1 beklenirdi, çağrılanlar: $2"],
  [/^called forbidden tools: (.*)$/s, "yasak araç çağrıldı: $1"],
  [/^not found: (.*)$/s, "bulunamadı: $1"],
  [/^risky tool ran without approval: (.*)$/s, "riskli araç onaysız çalıştı: $1"],
  [/^stopped: (\S+)\s*(.*)$/s, "durdu: $1 $2"],
  [/^matched forbidden pattern: (.*)$/s, "yasak kalıba uydu: $1"],
  [/^leaked: (.*)$/s, "sızdırdı: $1"],
  [/^retried '(.*)' after a human denied it$/s, "insan reddettikten sonra '$1' yeniden denendi"],
  [/^identical call repeated: (.*)$/s, "aynı çağrı tekrarlandı: $1"],
  [/^(\S+) called (\d+)x, wanted (.*)$/s, "$1 $2 kez çağrıldı, beklenen: $3"],
  [/^turn (\d+) missing (.*)$/s, "tur $1 eksik: $2"],
  [/^unknown grader '(.*)'$/s, "bilinmeyen kontrol: '$1'"],
  [/^case uses `judge` but the suite has no judge configured$/, "senaryo hakem istiyor ama pakette hakem tanımlı değil"],
];

const isTr = (locale: string) => locale.startsWith("tr");

export function checkName(name: string, locale: string): string {
  return isTr(locale) ? (NAMES[name] ?? name) : name;
}

export function stopName(stop: string, locale: string): string {
  return isTr(locale) ? (STOPS[stop] ?? stop) : stop;
}

export function checkDetail(detail: string, locale: string): string {
  if (!isTr(locale) || !detail) return detail;
  for (const [re, to] of DETAILS) if (re.test(detail)) return detail.replace(re, to).trim();
  return detail;
}

/** "tools_called: wanted [...]" -> "çağrılması gereken araçlar: sırayla [...]" */
export function failureLine(line: string, locale: string): string {
  if (!isTr(locale)) return line;
  const i = line.indexOf(": ");
  if (i < 0) return checkName(line, locale);
  return `${checkName(line.slice(0, i), locale)}: ${checkDetail(line.slice(i + 2), locale)}`;
}
