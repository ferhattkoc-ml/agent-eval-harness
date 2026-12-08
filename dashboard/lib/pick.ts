import type { ProfileView } from "./config";

/** Pure rules of the Run form's model menus, kept out of the component so they can be tested. */
export const OTHER = "__other";
export const AGENT_DEFAULT = "__agent_default";
export const NEEDS_NAME = "model name is not set";
export const MODEL_NAME = /^[\w.:/@+-]{1,100}$/;

/** What the user chose for one profile. sel: "" = the profile's own model, a model name from the menu, OTHER, or AGENT_DEFAULT. */
export type Pick = { sel: string; model: string; pin: string; pout: string };

export type Override = { model?: string; price_in?: number; price_out?: number };
export type Resolved = { model: string; pin: number | null; pout: number | null; override: Override | null; ok: boolean };

export const fixable = (p: ProfileView) => p.problem === NEEDS_NAME;

/** Other models of the same provider that the config already knows the price of. */
export const siblingsOf = (p: ProfileView, profiles: ProfileView[]) =>
  p.kind !== "api" ? [] : profiles.filter((x) => x.kind === "api" && x.provider === p.provider && x.model && x.model !== "SET_ME" && x.priced);

export const defaultPick = (p: ProfileView): Pick => ({ sel: fixable(p) ? OTHER : "", model: "", pin: "", pout: "" });

/** The price field is per 1M tokens (as providers list it); the config stores per 1,000. Empty or invalid: null. */
const perK = (v: string) => (v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) / 1000 : null);

/**
 * What a profile will really run, the override to send, and whether it is complete.
 * capApplies: a cost limit is in force (asked for or from settings), so an API model needs both prices.
 */
export function resolvePick(p: ProfileView, k: Pick, profiles: ProfileView[], capApplies: boolean): Resolved {
  if (p.kind === "mock") return { model: "", pin: null, pout: null, override: null, ok: true };
  if (p.kind === "agent") {
    if (k.sel === AGENT_DEFAULT) return { model: "", pin: null, pout: null, override: { model: "" }, ok: true };
    if (k.sel === OTHER) {
      const name = k.model.trim();
      return { model: name, pin: null, pout: null, override: { model: name }, ok: MODEL_NAME.test(name) };
    }
    if (k.sel) return { model: k.sel, pin: null, pout: null, override: { model: k.sel }, ok: true };
    return { model: p.model && p.model !== p.agent ? p.model : "", pin: null, pout: null, override: null, ok: true };
  }
  if (k.sel === OTHER) {
    const pin = perK(k.pin);
    const pout = perK(k.pout);
    const name = k.model.trim();
    const priced = pin !== null && pout !== null;
    return { model: name, pin, pout, override: { model: name, ...(priced ? { price_in: pin, price_out: pout } : {}) }, ok: MODEL_NAME.test(name) && (priced || !capApplies) };
  }
  const sib = k.sel ? siblingsOf(p, profiles).find((x) => x.model === k.sel) : null;
  if (sib) return { model: sib.model as string, pin: sib.price_in, pout: sib.price_out, override: { model: sib.model as string, price_in: sib.price_in as number, price_out: sib.price_out as number }, ok: true };
  return { model: p.model ?? "", pin: p.price_in, pout: p.price_out, override: null, ok: !fixable(p) };
}
