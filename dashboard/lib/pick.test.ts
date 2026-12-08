import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProfileView } from "./config.ts";
import { AGENT_DEFAULT, defaultPick, fixable, OTHER, resolvePick, siblingsOf } from "./pick.ts";

const base: ProfileView = {
  id: "x", label: "X", kind: "api", provider: "anthropic", model: "m-small", agent: null, key_env: "K", key_set: true,
  price_in: 0.0001, price_out: 0.0005, priced: true, problem: null, price_checked: null, price_source: null, price_note: null,
  agent_models: [], reasoning: null,
};
const small = { ...base, id: "small" };
const big = { ...base, id: "big", model: "m-big", price_in: 0.002, price_out: 0.01 };
const unpriced = { ...base, id: "u", model: "m-new", price_in: null, price_out: null, priced: false };
const other = { ...base, id: "o", provider: "openai", model: "g-1" };
const all = [small, big, unpriced, other];
const pick = (sel = "", model = "", pin = "", pout = "") => ({ sel, model, pin, pout });

test("siblings are the priced models of the same provider only", () => {
  assert.deepEqual(siblingsOf(small, all).map((p) => p.model), ["m-small", "m-big"]);
  assert.deepEqual(siblingsOf({ ...base, kind: "agent" }, all), []);
});

test("keeping the profile's own model sends no override", () => {
  const r = resolvePick(small, pick(), all, true);
  assert.equal(r.override, null);
  assert.equal(r.model, "m-small");
  assert.equal(r.ok, true);
});

test("picking a sibling sends its model and its prices (per 1,000 tokens)", () => {
  const r = resolvePick(small, pick("m-big"), all, true);
  assert.deepEqual(r.override, { model: "m-big", price_in: 0.002, price_out: 0.01 });
});

test("another model: prices are typed per 1M tokens and stored per 1,000", () => {
  const r = resolvePick(small, pick(OTHER, "deepseek-v4-pro", "1.32", "3.96"), all, true);
  assert.equal(r.ok, true);
  assert.equal(r.pin, 0.00132);
  assert.equal(r.pout, 0.00396);
  assert.deepEqual(r.override, { model: "deepseek-v4-pro", price_in: 0.00132, price_out: 0.00396 });
});

test("another model without prices is refused while a cost limit applies, accepted when none does", () => {
  assert.equal(resolvePick(small, pick(OTHER, "new-model"), all, true).ok, false);
  assert.equal(resolvePick(small, pick(OTHER, "new-model", "1"), all, true).ok, false); // one price is not enough
  assert.equal(resolvePick(small, pick(OTHER, "new-model"), all, false).ok, true);
});

test("a model name with shell characters or spaces is not accepted", () => {
  for (const bad of ["x; rm -rf /", "a b", "", "$(id)", "a".repeat(101)]) assert.equal(resolvePick(small, pick(OTHER, bad, "1", "1"), all, true).ok, false, bad);
  assert.equal(resolvePick(small, pick(OTHER, "org/model:free@v1+x", "1", "1"), all, true).ok, true);
});

test("negative or non-numeric prices count as missing", () => {
  assert.equal(resolvePick(small, pick(OTHER, "m", "-1", "1"), all, true).ok, false);
  assert.equal(resolvePick(small, pick(OTHER, "m", "abc", "1"), all, true).ok, false);
});

test("a profile with no model name starts in 'another model' and is not complete until named", () => {
  const setMe = { ...base, id: "or", model: "SET_ME", price_in: null, price_out: null, priced: false, problem: "model name is not set" };
  assert.equal(fixable(setMe), true);
  assert.equal(defaultPick(setMe).sel, OTHER);
  assert.equal(resolvePick(setMe, defaultPick(setMe), [setMe], false).ok, false);
  assert.equal(resolvePick(setMe, pick(OTHER, "some/model", "1", "2"), [setMe], true).ok, true);
});

test("agents: own default, a listed model, or a typed one; never priced", () => {
  const codex = { ...base, id: "codex", kind: "agent" as const, provider: null, agent: "codex", model: "gpt-5.6-luna", agent_models: ["gpt-5.6-luna", "gpt-6-luna"] };
  assert.equal(resolvePick(codex, pick(), [codex], true).override, null);
  assert.equal(resolvePick(codex, pick(), [codex], true).model, "gpt-5.6-luna");
  assert.deepEqual(resolvePick(codex, pick(AGENT_DEFAULT), [codex], true).override, { model: "" }); // clears the profile's pinned model
  assert.deepEqual(resolvePick(codex, pick("gpt-6-luna"), [codex], true).override, { model: "gpt-6-luna" });
  assert.equal(resolvePick(codex, pick(OTHER, "bad name"), [codex], true).ok, false);
  assert.equal(resolvePick(codex, pick("gpt-6-luna"), [codex], true).pin, null);
});

test("mock models have nothing to choose", () => {
  const mock = { ...base, kind: "mock" as const, model: null, priced: false };
  assert.deepEqual(resolvePick(mock, pick(), [mock], true), { model: "", pin: null, pout: null, override: null, ok: true });
});
