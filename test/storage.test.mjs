// Tests for campaign backup files.
import test from "node:test";
import assert from "node:assert/strict";
import { makeBackup, readBackup, backupFileName, freeName } from "../js/storage.js";
import * as R from "../js/rules.js";

function sample() {
  const player = R.newPlayer({ name: "Varra", level: 2, cost: "{R}{G}", power: 3, toughness: 2, keywords: ["Haste"] }, ["Shock", "Sol Ring", "Wastes"], ["Rancor"], R.CLASSIC_CRITS);
  return {
    campaign: { name: "The Globe", premise: "Ravnica" }, player, table: [], log: [{ who: "gm", text: "Olá 🌳" }],
    cards: { Shock: { name: "Shock", url: "https://scryfall.com/card/x" } },
    test: { id: "T1", spec: { color: "R", dc: 7 }, t: { revealed: ["Forest"] } },
    chat: { messages: [{ role: "user", content: [] }], held: [], partial: [] },
  };
}
const docs = { campaign_log: "log", world_state: "world", characters: "hero" };

test("a backup brings back the whole campaign, open test included", () => {
  const state = sample();
  assert.deepEqual(readBackup(makeBackup("The Globe", state, docs)), { name: "The Globe", state, docs });
});

test("files that are not usable backups are refused with a clear reason", () => {
  const edit = (fn) => { const b = JSON.parse(makeBackup("The Globe", sample(), docs)); fn(b); return JSON.stringify(b); };
  for (const text of ["", "hello", "null", "[]", "{}"]) assert.throws(() => readBackup(text), /not a campaign backup/);
  assert.throws(() => readBackup(edit((b) => { b.format = 2; })), /newer version/);
  assert.throws(() => readBackup(edit((b) => { delete b.state.player.grimoire; })), /damaged/);
  assert.throws(() => readBackup(edit((b) => { b.state = null; })), /damaged/);
  assert.throws(() => readBackup(edit((b) => { b.state.chat = {}; })), /damaged/);
});

test("card links that do not lead to Scryfall are dropped", () => {
  const state = sample();
  state.cards.Shock.url = "javascript:alert(1)";
  assert.equal(readBackup(makeBackup("x", state, docs)).state.cards.Shock.url, undefined);
});

test("backup names: safe file names, and no clash with existing campaigns", () => {
  assert.equal(backupFileName("A Fúria / de: Krenko!", "2026-12-17"), "A-Fúria-de-Krenko-backup-2026-12-17.json");
  assert.equal(backupFileName("///", "2026-12-17"), "campaign-backup-2026-12-17.json");
  assert.equal(freeName("A", []), "A");
  assert.equal(freeName("A", ["A", "A (restored)"]), "A (restored 2)");
});
