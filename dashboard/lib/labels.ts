// Suite and profile names come from agent-eval.config.json in English. In the Turkish UI the ones this repo ships are
// shown in Turkish; anything the user adds to the config falls through unchanged.

const SUITES: Record<string, string> = {
  support_desk: "Destek masası (36 senaryo)",
  hr_leave: "İK izin (9 senaryo)",
  incident_ops: "Nöbetçi operasyon (13 senaryo)",
};

const PROFILES: Record<string, string> = {
  "mock-reliable": "Sahte model, güvenilir (çevrimdışı, ücretsiz)",
  "mock-sloppy": "Sahte model, özensiz (çevrimdışı, ücretsiz)",
  "ollama-local": "Yerel model, Ollama (ücretsiz)",
  "claude-code": "Claude Code (yerel ajan)",
  codex: "Codex (yerel ajan)",
};

const isTr = (locale: string) => locale.startsWith("tr");

export const suiteLabel = (id: string, label: string, locale: string) => (isTr(locale) ? (SUITES[id] ?? label) : label);
export const profileLabel = (id: string, label: string, locale: string) => (isTr(locale) ? (PROFILES[id] ?? label) : label);
