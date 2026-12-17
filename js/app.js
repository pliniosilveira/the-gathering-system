import * as R from "./rules.js";
import * as SF from "./scryfall.js";
import { LocalStore, DOCS, fetchPublicDoc, makeBackup, backupFileName, readBackup, freeName } from "./storage.js";
import { recentStory, GameMaster, spokenText, storyParts, storyText, MODELS, buildSystem, tableState, describeApiError, extractCharacter } from "./gm.js";

/* ================= helpers ================= */

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "style") for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
    else if (["value", "checked", "disabled", "selected", "hidden", "type"].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const $ = (id) => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);

const PRICES = { // $ per million tokens: input, output, cache read
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
};

const SAMPLE = {
  name: "Varra of the Rubblebelt", level: 2, cost: "{R}{G}", power: 3, toughness: 2, keywords: "Haste", art: "Zhur-Taa Goblin",
  grimoire: `Mountain
Forest
Stomping Ground
Gruul Turf
Skarrg, the Rage Pits
Sol Ring
Wastes
Shock
Pelt Collector
Rancor
Zhur-Taa Goblin
Burning-Tree Emissary
Domri's Ambush
Swiftfoot Boots
Rhythm of the Wild
Mayhem Devil
Gruul Spellbreaker
Treasure Nabber
Bolt Bend
Ghor-Clan Rampager`,
  reserve: `Conqueror's Flail
Impulsive Pilferer
Swashbuckler Extraordinaire`,
  premise: "Ravnica, the Tenth District. My character is a Gruul runner who does odd jobs in the city. A guild clerk has hired them to recover a stolen Guild Globe before the guild finds out it is gone.",
};

/* ================= settings ================= */

const settings = Object.assign(
  { model: "claude-opus-5-5", effort: "medium" },
  JSON.parse(localStorage.getItem("tgs.settings") || "{}"),
);
for (const k of ["storage", "googleClientId", "googleApiKey"]) delete settings[k]; // left over from the removed Google Drive mode
function saveSettings() { localStorage.setItem("tgs.settings", JSON.stringify(settings)); }
function apiKey() { return sessionStorage.getItem("tgs.key") || localStorage.getItem("tgs.key") || ""; }
function setKey(k, remember) {
  sessionStorage.setItem("tgs.key", k);
  if (remember) localStorage.setItem("tgs.key", k); else localStorage.removeItem("tgs.key");
}

/* ================= app state ================= */

const app = { store: null, id: null, state: null, gm: null, test: null, rulebook: null, guide: null, turnStarted: false, current: null, cost: 0, busy: false };
const getCard = (n) => (n && (app.state?.cards?.[n] || SF.cached(n))) || null;
const P = () => app.state.player;

async function resolveCard(name) {
  const known = getCard(name);
  if (known) { app.state.cards[known.name] = known; return known; }
  let card = null;
  try { card = await SF.lookup(name); } catch { card = null; }
  if (card) app.state.cards[card.name] = card;
  return card;
}

/* ================= setup screens ================= */

function paper(...kids) {
  const s = $("setup");
  s.replaceChildren(h("div", { class: "paper" }, ...kids));
  s.hidden = false;
  $("game").hidden = true;
  window.scrollTo(0, 0);
}

function field(label, input, hint, wide) {
  return h("label", { class: "field" + (wide ? " wide" : "") }, label, input, hint ? h("span", { class: "hint" }, hint) : null);
}

function viewConnect(message) {
  const key = h("input", { type: "password", value: apiKey(), placeholder: "sk-ant-…", autocomplete: "off", spellcheck: "false" });
  const remember = h("input", { type: "checkbox", checked: !!localStorage.getItem("tgs.key") });
  const model = h("select", {}, MODELS.map((m) => h("option", { value: m.id, selected: m.id === settings.model }, m.label)));
  const effort = h("select", {}, [["low", "Low: fastest, cheapest"], ["medium", "Medium (recommended)"], ["high", "High: most careful"]].map(([v, l]) => h("option", { value: v, selected: v === settings.effort }, l)));
  const err = h("div");
  const go = h("button", { class: "btn primary", type: "button" }, "Continue");
  go.addEventListener("click", async () => {
    err.replaceChildren();
    const k = key.value.trim();
    if (!k) { err.append(h("div", { class: "callout bad" }, "Paste your Claude API key first.")); return; }
    setKey(k, remember.checked);
    settings.model = model.value;
    settings.effort = effort.value;
    saveSettings();
    app.store = new LocalStore();
    viewCampaigns();
  });
  paper(
    h("h1", {}, "The Gathering System"),
    h("p", { class: "lead" }, "A tabletop role-playing game played with Magic cards. Claude is your Game Master. All you need is a Claude API key."),
    message ? h("div", { class: "callout bad" }, message) : null,
    h("h2", {}, "1. Your Game Master"),
    h("div", { class: "fields" },
      field("Claude API key", key, h("span", {}, "Create one at ", h("a", { href: "https://console.anthropic.com/settings/keys", target: "_blank", rel: "noopener" }, "console.anthropic.com"), ". Set a monthly spend limit there."), true),
      field("Model", model),
      field("Effort", effort)),
    h("label", { class: "field" }, h("span", {}, remember, " Remember the key on this device")),
    h("p", { class: "hint" }, "Your key stays in this browser and is sent only to api.anthropic.com. Without “remember”, it is forgotten when you close the tab."),
    h("h2", {}, "2. Campaign memory"),
    h("p", { class: "hint" }, "Campaigns are saved in this browser. To keep using Google Docs you already have, import them from a share link on the next screen."),
    err,
    h("div", { class: "btnrow" }, go),
    h("p", { class: "legal" }, "Unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Card images and data from Scryfall."),
  );
}

/** Saves a campaign as a file. `state` is the live one during play, so it works even when the browser cannot save. */
async function downloadBackup(id, name, state) {
  const docs = {};
  for (const k of Object.keys(DOCS)) docs[k] = await app.store.readDoc(id, k);
  const url = URL.createObjectURL(new Blob([makeBackup(name, state, docs)], { type: "application/json" }));
  const a = h("a", { href: url, download: backupFileName(name, today()) });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Adds the campaign in a backup file as a new one; it never replaces a campaign that is already here. */
async function restoreBackup(file) {
  const b = readBackup(await file.text());
  const name = freeName(b.name, (await app.store.listCampaigns()).map((c) => c.name));
  b.state.campaign.name = name;
  await app.store.createCampaign(name, b.state, b.docs);
  return name;
}

async function viewCampaigns(restored = null) {
  const list = h("div", { class: "list" }, h("p", { class: "hint" }, "Loading campaigns…"));
  const err = h("div");
  const fail = (what, e) => err.replaceChildren(h("div", { class: "callout bad" }, `${what}: ${e.message}`));
  const upload = h("input", { type: "file", accept: ".json,application/json", hidden: true });
  upload.addEventListener("change", async () => {
    const file = upload.files[0];
    upload.value = ""; // so the same file can be chosen again
    if (!file) return;
    try { viewCampaigns(await restoreBackup(file)); } catch (e) { fail("Could not restore", e); }
  });
  paper(
    h("h1", {}, "Your campaigns"),
    h("p", { class: "hint" }, `Stored in: ${app.store.label}. Clearing this site's data erases them, so download a backup now and then.`),
    restored ? h("div", { class: "callout good" }, `Restored “${restored}”.`) : null,
    list,
    err,
    h("div", { class: "btnrow" },
      h("button", { class: "btn primary", type: "button", onclick: () => viewNew() }, "New campaign"),
      h("button", { class: "btn", type: "button", onclick: () => viewImport() }, "Import existing campaign"),
      h("button", { class: "btn", type: "button", onclick: () => upload.click() }, "Restore from backup"), upload,
      h("button", { class: "btn", type: "button", onclick: () => viewConnect() }, "Back")),
  );
  try {
    const items = await app.store.listCampaigns();
    list.replaceChildren(...(items.length ? items.map((c) => h("div", { class: "item" },
      h("div", {}, h("b", {}, c.name), h("br"), h("small", {}, c.modified ? `Last played ${new Date(c.modified).toLocaleString()}` : "")),
      h("div", { class: "btnrow" },
        h("button", { class: "btn", type: "button", onclick: async () => {
          err.replaceChildren();
          try { await downloadBackup(c.id, c.name, await app.store.loadState(c.id)); } catch (e) { fail("Could not make the backup", e); }
        } }, "Download backup"),
        h("button", { class: "btn primary", type: "button", onclick: (e) => { e.target.disabled = true; openCampaign(c.id).catch((err) => { e.target.disabled = false; alertBox(err); }); } }, "Open")))) : [h("p", { class: "hint" }, "No campaigns yet.")]));
  } catch (e) {
    list.replaceChildren(h("div", { class: "callout bad" }, e.message));
  }
}

function alertBox(e) {
  const box = $("setup").querySelector(".paper");
  box?.append(h("div", { class: "callout bad" }, String(e.message || e)));
}

function parseList(text) {
  const out = [];
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    const n = m ? Math.min(20, Number(m[1])) : 1;
    for (let i = 0; i < n; i++) out.push((m ? m[2] : line).trim());
  }
  return out;
}

function viewNew(pre = SAMPLE, imported = null) {
  const inp = (v, extra) => h("input", { value: v ?? "", ...extra });
  const free = pre.critS && !(pre.critS === R.CLASSIC_CRITS.success && pre.critF === R.CLASSIC_CRITS.failure);
  const f = {
    campaign: inp(pre.campaign || "", { placeholder: "The Stolen Globe" }),
    premise: h("textarea", { placeholder: "Where and how the story starts." }, pre.premise || ""),
    name: inp(pre.name),
    level: h("select", {}, [1, 2, 3, 4, 5, 6, 7, 8].map((l) => h("option", { value: l, selected: l === pre.level }, `Level ${l}`))),
    cost: inp(pre.cost),
    power: inp(pre.power, { type: "number", min: 0 }),
    toughness: inp(pre.toughness, { type: "number", min: 1 }),
    maxHp: inp(pre.maxHp || R.SUGGESTED_HP, { type: "number", min: 1 }),
    keywords: inp(pre.keywords, { placeholder: "Haste" }),
    art: inp(pre.art, { placeholder: "A real card whose art shows your character" }),
    grimoire: h("textarea", { rows: 14, spellcheck: "false" }, pre.grimoire || ""),
    reserve: h("textarea", { rows: 5, spellcheck: "false" }, pre.reserve || ""),
    mode: h("select", {}, h("option", { value: "classic", selected: !free }, "Classic: Sol Ring and Wastes"), h("option", { value: "free", selected: !!free }, "Free: name your own two cards")),
    critS: inp(free ? pre.critS : "", { placeholder: "Critical Success card" }),
    critF: inp(free ? pre.critF : "", { placeholder: "Critical Failure card" }),
  };
  const freeBox = h("div", { class: "fields", hidden: !free }, field("Critical Success card", f.critS), field("Critical Failure card", f.critF));
  f.mode.addEventListener("change", () => { freeBox.hidden = f.mode.value !== "free"; });
  const levelHint = h("span", { class: "hint" });
  const syncLevel = () => {
    const i = R.levelInfo(Number(f.level.value));
    levelHint.textContent = `Level ${f.level.value}: mana cost adds up to ${f.level.value}, up to ${i.keywords} keyword(s), Grimoire budget ${i.budget}, no card above CMC ${i.cap}.`;
  };
  f.level.addEventListener("change", syncLevel);
  syncLevel();
  const report = h("div");
  const check = h("button", { class: "btn", type: "button" }, "Check character and Grimoire");
  const start = h("button", { class: "btn primary", type: "button", disabled: true }, "Start the campaign");
  let checked = null;
  for (const el of Object.values(f)) el.addEventListener("input", () => { start.disabled = true; checked = null; });

  check.addEventListener("click", async () => {
    check.disabled = true; check.textContent = "Looking up cards on Scryfall…";
    try { checked = await checkNew(f); } catch (e) { checked = { errors: [e.message] }; }
    check.disabled = false; check.textContent = "Check character and Grimoire";
    report.replaceChildren(checked.errors.length
      ? h("div", { class: "callout bad" }, h("b", {}, "Fix these first:"), h("ul", {}, checked.errors.map((e) => h("li", {}, e))))
      : h("div", { class: "callout good" }, `All good. Grimoire mana: ${checked.v.total} of ${checked.v.budget}; highest card CMC ${checked.v.max} (cap ${checked.v.cap}).`));
    start.disabled = !!checked.errors.length || !f.campaign.value.trim();
    if (!f.campaign.value.trim()) report.append(h("div", { class: "callout bad" }, "Give the campaign a name."));
  });
  start.addEventListener("click", async () => {
    start.disabled = true; start.textContent = "Creating the campaign…";
    try { await createCampaign(f, checked, imported, pre); } catch (e) {
      start.disabled = false; start.textContent = "Start the campaign";
      report.append(h("div", { class: "callout bad" }, e.message));
    }
  });

  paper(
    h("h1", {}, imported ? "Check your imported character" : "New campaign"),
    imported ? h("div", { class: "callout" }, h("b", {}, "Claude filled this in from your files. Check every field before you start."),
      pre.notes ? h("div", {}, `Claude's notes: ${pre.notes}`) : null,
      h("div", {}, `Your files stay as they are; the GM only adds new entries to them: ${Object.values(imported).filter((x) => x?.text).map((x) => x.label).join(", ")}.`)) : null,
    h("h2", {}, "The story"),
    h("div", { class: "fields" }, field("Campaign name", f.campaign), field("Critical cards", f.mode),
      field(imported ? "Story so far" : "Premise for the GM", f.premise, imported ? "A short summary for this table; the GM also reads your full campaign log." : "Plane, starting place, who your character is and why the story starts. Any language: the GM answers in yours.", true)),
    freeBox,
    h("h2", {}, "Your Character Card"),
    levelHint,
    h("div", { class: "fields" },
      field("Character name", f.name), field("Level", f.level), field("Mana cost", f.cost, "Like {R}{G} or {1}{B}"),
      field("Power", f.power), field("Toughness", f.toughness), field("Maximum Hit Points", f.maxHp, "Your choice. Around 10 is risky, 20 is sturdy"), field("Keywords", f.keywords, "Comma separated"),
      field("Art card (optional)", f.art, "Any real card; only its picture is used", true)),
    h("h2", {}, "Your Grimoire and Reserve"),
    h("p", { class: "hint" }, "One card per line, exact English names. “2 Mountain” works for basic lands. The sample is a Level 2 Red-Green deck you can keep."),
    h("div", { class: "fields" }, field("Grimoire (20 cards)", f.grimoire), field("Reserve (cards you own but did not bring)", f.reserve)),
    report,
    h("div", { class: "btnrow" }, check, start, h("button", { class: "btn", type: "button", onclick: () => viewCampaigns() }, "Back")),
  );
  if (imported) check.click();
}

/* ---------- import an existing campaign ---------- */

function viewImport() {
  const slots = {
    characters: { label: "Character sheet", required: true },
    campaign_log: { label: "Campaign log", required: true },
    world_state: { label: "World notes", required: false },
  };
  const picked = {};
  const err = h("div");
  const rows = Object.entries(slots).map(([key, slot]) => {
    const status = h("span", { class: "hint status", role: "status" }, slot.required ? "Required" : "Optional");
    const paste = h("textarea", { hidden: true, rows: 6, placeholder: `Paste your ${slot.label.toLowerCase()} here` });
    const clear = () => {
      delete picked[key];
      status.textContent = slot.required ? "Required" : "Optional";
      item.classList.remove("loaded");
    };
    const set = (text, how, link = null) => {
      if (!text.trim()) { clear(); return; }
      picked[key] = { text, link, label: slot.label };
      status.textContent = `✓ ${how} · ${text.length.toLocaleString()} characters`;
      item.classList.add("loaded");
    };
    paste.addEventListener("input", () => set(paste.value, "Pasted"));
    const linkIn = h("input", { placeholder: "https://docs.google.com/document/d/…", spellcheck: "false" });
    const load = h("button", { class: "btn primary", type: "button" }, "Load");
    const loadLink = async () => {
      const url = linkIn.value.trim();
      if (!url) return;
      err.replaceChildren();
      load.disabled = true; load.textContent = "Loading…";
      try {
        const text = await fetchPublicDoc(url);
        set(text, "Loaded from Google Docs", url);
        if (!text.trim()) throw new Error("This doc is empty.");
      } catch (e) {
        if (picked[key]?.link) clear(); // the box now holds a different link, so the doc loaded before no longer counts
        err.append(h("div", { class: "callout bad" }, `${slot.label}: ${e.message}`));
      }
      load.disabled = false; load.textContent = "Load";
    };
    load.addEventListener("click", loadLink);
    linkIn.addEventListener("change", loadLink);
    const upload = h("input", { type: "file", accept: ".txt,.md,text/plain,text/markdown", hidden: true });
    upload.addEventListener("change", async () => { const file = upload.files[0]; if (file) set(await file.text(), `Uploaded ${file.name}`); });
    const item = h("div", { class: "item", style: { "flex-direction": "column", "align-items": "stretch" } },
      h("div", { style: { display: "flex", "justify-content": "space-between", gap: "10px", "flex-wrap": "wrap", "align-items": "center" } },
        h("div", {}, h("b", {}, slot.label), h("br"), status),
        h("div", { class: "btnrow" },
          h("button", { class: "btn", type: "button", onclick: () => upload.click() }, "Upload a file"),
          h("button", { class: "btn", type: "button", onclick: () => { paste.hidden = !paste.hidden; } }, "Paste text"), upload)),
      h("div", { class: "linkrow" }, linkIn, load),
      paste);
    return item;
  });
  const read = h("button", { class: "btn primary", type: "button" }, "Read my files with Claude");
  read.addEventListener("click", async () => {
    err.replaceChildren();
    if (!picked.characters?.text?.trim() || !picked.campaign_log?.text?.trim()) {
      err.append(h("div", { class: "callout bad" }, "Add your character sheet and your campaign log first."));
      return;
    }
    read.disabled = true; read.textContent = "Claude is reading your files…";
    try {
      const extract = new URLSearchParams(location.search).has("fake-gm") ? (await import("../test/fake-gm.js")).fakeExtract : extractCharacter;
      const x = await extract({ apiKey: apiKey(), model: settings.model, characterText: picked.characters.text, logText: picked.campaign_log.text });
      // The Character Card is the character itself, never a Grimoire card, even if the notes list it with the deck.
      const self = new Set([x.name, x.art_card].filter(Boolean).map((n) => n.trim().toLowerCase()));
      const dropped = x.grimoire.filter((n) => self.has(n.trim().toLowerCase()));
      if (x.grimoire.length > 20 && dropped.length) {
        x.grimoire = x.grimoire.filter((n) => !self.has(n.trim().toLowerCase()));
        x.notes = `${x.notes ? x.notes + " " : ""}Removed ${dropped.join(", ")} from the Grimoire: that is your Character Card, which stays out of the deck.`;
      }
      viewNew({
        campaign: x.campaign_name, premise: x.story_so_far, name: x.name, level: x.level, cost: x.mana_cost, power: x.power, toughness: x.toughness,
        keywords: x.keywords.join(", "), art: x.art_card, grimoire: x.grimoire.join("\n"), reserve: x.reserve.join("\n"),
        critS: x.critical_success, critF: x.critical_failure, hp: x.hp, maxHp: x.max_hp || Math.max(R.SUGGESTED_HP, x.hp || 0), treasure: x.treasure, notes: x.notes,
      }, picked);
    } catch (e) {
      read.disabled = false; read.textContent = "Read my files with Claude";
      err.append(h("div", { class: "callout bad" }, describeApiError(e)));
    }
  });
  paper(
    h("h1", {}, "Import an existing campaign"),
    h("p", { class: "lead" }, "Bring the character sheet and campaign log you already keep. Claude reads them to set up your character, and the GM picks the story up where your log ends."),
    h("div", { class: "callout" }, h("b", {}, "Using Google Docs? "), "In each doc click ", h("b", {}, "Share → General access → Anyone with the link"), ", copy the link and paste it below. The page only reads your docs; it never changes them. After each scene the GM's new notes wait under ", h("b", {}, "Campaign memory"), ", ready to copy into your doc. Next session the page reads your docs again."),
    h("div", { class: "list" }, rows),
    err,
    h("div", { class: "btnrow" }, read, h("button", { class: "btn", type: "button", onclick: () => viewCampaigns() }, "Back")),
    h("p", { class: "hint" }, "Reading the files is one Claude request, a few cents at most."),
  );
}

async function checkNew(f) {
  const ch = {
    name: f.name.value, level: Number(f.level.value), cost: f.cost.value.trim(), power: f.power.value, toughness: f.toughness.value, maxHp: f.maxHp.value,
    keywords: f.keywords.value.split(",").map((s) => s.trim()).filter(Boolean), art: f.art.value.trim(),
  };
  const errors = R.validateCharacter(ch);
  const names = parseList(f.grimoire.value);
  const reserve = parseList(f.reserve.value);
  const free = f.mode.value === "free";
  const critIn = free ? { success: f.critS.value.trim(), failure: f.critF.value.trim() } : R.CLASSIC_CRITS;
  const { found, missing } = await SF.lookupMany([...names, ...reserve, ...(ch.art ? [ch.art] : []), critIn.success, critIn.failure].filter(Boolean));
  if (missing.length) errors.push(`Scryfall does not know: ${missing.join(", ")}. Check the spelling.`);
  const canon = (n) => found.get(n)?.name || n;
  const grimoire = names.map(canon);
  const crit = { success: canon(critIn.success), failure: canon(critIn.failure) };
  const cards = {};
  for (const c of found.values()) cards[c.name] = c;
  const v = R.validateGrimoire(grimoire, (n) => cards[n] || null, ch.level, crit);
  errors.push(...v.errors.filter((e) => !e.startsWith("Unknown card")));
  if (ch.art && !found.get(ch.art)) errors.push(`Art card "${ch.art}" was not found.`);
  return { errors, v, ch: { ...ch, art: ch.art ? canon(ch.art) : "" }, grimoire, reserve: reserve.map(canon), crit, cards };
}

function characterSheet(state) {
  const p = state.player;
  const all = [...p.grimoire, ...p.hand, ...p.graveyard, ...p.battlefield, ...(p.attached || []), ...p.exile, ...p.fatigueExile];
  return `# ${p.name}

Level ${p.level} Character Card. Mana cost ${p.cost}. ${p.power}/${p.toughness}. Maximum Hit Points ${R.maxHp(p)}. Keywords: ${p.keywords.join(", ") || "none"}.

Critical Success: ${p.crit.success}. Critical Failure: ${p.crit.failure}.

Grimoire (${all.length}): ${all.join("; ")}.

Reserve: ${p.reserve.join("; ") || "empty"}.

## Story notes

Written by the GM as the campaign goes on.`;
}

async function createCampaign(f, checked, imported, pre) {
  const name = f.campaign.value.trim();
  const player = R.newPlayer(checked.ch, checked.grimoire, checked.reserve, checked.crit);
  R.startingHand(player);
  if (imported) {
    player.hp = Math.min(player.maxHp, Math.max(1, Number(pre.hp) || player.maxHp));
    player.treasure = Math.max(0, Number(pre.treasure) || 0);
  }
  const state = {
    version: 1,
    campaign: { name, premise: f.premise.value.trim(), created: today() },
    player,
    cards: checked.cards,
    location: null,
    table: [],
    nextId: 1,
    combat: false,
    turn: 0,
    playerFirst: false,
    actions: [],
    log: [],
    pending: [],
    memoryQueue: [],
    chat: { messages: [], held: [] },
    protectedDocs: imported ? Object.keys(imported).filter((k) => imported[k]?.text) : [],
    sources: Object.fromEntries(Object.entries(imported || {}).filter(([, v]) => v?.link).map(([k, v]) => [k, v.link])),
    unsynced: {},
  };
  const docs = {
    campaign_log: imported?.campaign_log?.text || `# ${name}\n\n## Premise\n\n${state.campaign.premise}`,
    world_state: imported?.world_state?.text || "Nothing recorded yet.",
    characters: imported?.characters?.text || characterSheet(state),
  };
  const { id } = await app.store.createCampaign(name, state, docs);
  await enterGame(id, state, docs, imported ? "imported" : "fresh");
}

async function openCampaign(id) {
  const state = await app.store.loadState(id);
  if (!state) throw new Error("This campaign has no saved state.");
  const docs = {};
  for (const k of Object.keys(DOCS)) {
    try { docs[k] = await app.store.readDoc(id, k, state); } catch (e) {
      docs[k] = `(Could not read this document: ${e.message})`;
    }
  }
  await refreshLinkedDocs(id, state, docs);
  await enterGame(id, state, docs, "resume");
}

/** The player's public docs are the source of truth; GM notes they have not pasted in yet are kept on top. */
async function refreshLinkedDocs(id, state, docs) {
  state.unsynced ??= {};
  for (const [k, url] of Object.entries(state.sources || {})) {
    let fresh;
    try { fresh = await fetchPublicDoc(url); } catch { continue; } // offline or unshared: keep the copy saved here
    const squash = (t) => t.replace(/\s+/g, " ").trim();
    const freshFlat = squash(fresh);
    const pending = (state.unsynced[k] || []).filter((n) => !freshFlat.includes(squash(n.text).slice(0, 120)));
    state.unsynced[k] = pending;
    docs[k] = pending.length ? `${fresh.trimEnd()}\n\n${pending.map((n) => `${n.heading}\n\n${n.text}`).join("\n\n")}` : fresh;
    await app.store.writeDoc(id, k, "replace", docs[k], "", state);
  }
  await app.store.saveState(id, state);
}

function unsyncedCount() {
  return Object.values(app.state?.unsynced || {}).reduce((n, list) => n + list.length, 0);
}

function renderMemChip() {
  const n = unsyncedCount();
  $("memChip").lastChild.textContent = n ? `${n} new note${n > 1 ? "s" : ""} to copy` : "Campaign memory";
  $("memChip").classList.toggle("warn", n > 0);
}

/* ================= game ================= */

async function enterGame(id, state, docs, mode) {
  app.id = id;
  app.state = state;
  state.pending ??= [];
  state.memoryQueue ??= [];
  // The player's own card lives on the playmat; drop copies the GM put on the story table.
  state.table = (state.table || []).filter((t) => !R.isCharacterCard(state.player, t.name));
  state.chat ??= { messages: [], held: [] };
  if (state.chat.messages.length > 160 && !state.test) state.chat = { messages: [], held: [] }; // start a fresh conversation; memory docs and the recent story carry it
  app.rulebook ??= await (await fetch("rules/rulebook.md")).text();
  app.guide ??= await (await fetch("rules/gm-guide.md")).text();
  app.gm = new GameMaster({
    apiKey: apiKey(), model: settings.model, effort: settings.effort, system: buildSystem(app.guide, app.rulebook),
    messages: state.chat.messages, held: state.chat.held, partial: state.chat.partial, openTestId: state.test?.id, handlers,
  });
  const openTest = app.gm.canResume;
  if (!openTest) state.test = null;
  if (new URLSearchParams(location.search).has("fake-gm")) (await import("../test/fake-gm.js")).install(app.gm);
  $("setup").hidden = true;
  $("game").hidden = false;
  $("campaignName").textContent = state.campaign.name;
  $("gmModel").textContent = MODELS.find((m) => m.id === settings.model)?.label.split(" (")[0] || settings.model;
  renderAll();
  renderLog();
  renderMemChip();
  const memory = Object.entries(docs).map(([k, v]) => `<${k}>\n${v}\n</${k}>`).join("\n");
  const prot = state.protectedDocs?.length ? `\n<protected_docs>${state.protectedDocs.join(", ")}</protected_docs>\nThe protected docs are the player's own files: only append to them with write_memory, never replace them.` : "";
  const campaign = `<campaign name="${state.campaign.name.replace(/"/g, "'")}">\n${state.campaign.premise}\n</campaign>`;
  if (openTest) {
    sys("Session resumed in the middle of a test. Finish it on the table and the story goes on.");
    runGm(() => app.gm.resume(`<memory>\n${memory}\n</memory>${prot}\nThe player closed the page during this test and has now reopened the campaign and finished it. The memory above is current. Narrate the test's outcome and continue the scene.`));
    return;
  }
  // With the conversation cleared, give the GM the last scenes as they were told.
  const recent = !state.chat.messages.length && state.log.length
    ? `\n<recent_story>\n${recentStory(state.log)}\n</recent_story>\nThe recent story above is the latest part of this campaign, word for word, oldest first. It already happened: stay consistent with its details, and do not narrate it again.` : "";
  const intro = {
    fresh: `${campaign}\n<memory>\n${memory}\n</memory>${prot}\nThis is the first session. Set the opening scene on the table, narrate it, and offer actions.`,
    imported: `${campaign}\n<memory>\n${memory}\n</memory>${prot}\nThis campaign was played before this table existed: the memory above is the player's own record of it. Read it closely, put the current scene on the table, recap where things stand in two or three sentences, and continue from where the log ends.`,
    resume: `<memory>\n${memory}\n</memory>${prot}${recent}\nA new play session begins: the player reopened the campaign. Recap the situation in two or three sentences, make sure the table shows the current scene, and continue.`,
  }[mode];
  sys({ fresh: "Campaign created. The GM is setting the first scene…", imported: "Campaign imported. The GM is reading your files…", resume: "Session resumed. The GM is reading the campaign memory…" }[mode]);
  send(intro, { silent: true });
}

function send(text, { silent = false } = {}) {
  const s = app.state;
  app.turnStarted = false;
  if (!silent) logPush({ who: "you", text });
  const events = s.pending.splice(0);
  const parts = [];
  if (events.length) parts.push(`<player_actions>\n${events.map((e) => `- ${e}`).join("\n")}\n</player_actions>`);
  parts.push(`<table_state>\n${JSON.stringify(tableState(app))}\n</table_state>`);
  parts.push(silent ? text : `Player: ${text}`);
  s.actions = [];
  renderOptions();
  renderQueued();
  return runGm(() => app.gm.say(parts.join("\n\n")));
}

async function runGm(fn) {
  try {
    await fn();
  } catch (e) {
    dropBubble();
    const row = h("div", { class: "say err" }, describeApiError(e), " ",
      h("button", { class: "btn", type: "button", onclick: () => { row.remove(); runGm(() => app.gm.retry()); } }, "Retry"));
    $("log").append(row);
    $("log").scrollTop = $("log").scrollHeight;
  }
  saveSoon();
}

function event(text) {
  app.state.pending.push(text);
  renderQueued();
  saveSoon();
}

/* ---------- GM handlers and tools ---------- */

const handlers = {
  onBusy(b) {
    app.busy = b;
    $("askBtn").disabled = b;
    $("askInput").placeholder = !b ? "Say what your character does" : app.test ? "Resolve the test on the table first" : "The GM is speaking…";
    renderOptions();
    renderThinking();
  },
  onAssistantStart() { app.current = { el: null, text: "" }; renderThinking(); },
  onText(delta) {
    const c = app.current;
    if (!c) return;
    if (!c.el) { c.el = h("div", { class: "say gm-say" }); $("log").append(c.el); }
    c.text += delta;
    c.el.textContent = storyText(c.text);
    renderThinking();
    $("log").scrollTop = $("log").scrollHeight;
  },
  onAssistantDone(msg) {
    const c = app.current;
    const text = spokenText(msg.content);
    app.current = null;
    if (c?.el) c.el.remove();
    if (text) logPush({ who: "gm", text });
    renderThinking();
  },
  onNotice(text) { sys(text); },
  onSave() {
    app.state.chat = { messages: app.gm.messages, held: app.gm.heldResults, partial: app.gm.partialResults };
    saveSoon();
  },
  onUsage(u) {
    const [pin, pout, pcr] = PRICES[settings.model] || PRICES["claude-opus-5-5"];
    app.cost += ((u.input_tokens || 0) * pin + (u.cache_creation_input_tokens || 0) * pin * 1.25 + (u.cache_read_input_tokens || 0) * pcr + (u.output_tokens || 0) * pout) / 1e6;
    $("costChip").textContent = `≈ $${app.cost.toFixed(2)} this session`;
  },
  tools: {
    narrate() { return "Shown to the player. Do not repeat it."; }, // onText and onAssistantDone put it in the log
    async set_location({ card_name, caption }) {
      const c = await resolveCard(card_name);
      app.state.location = { name: c?.name || card_name, caption };
      renderAll();
      return c ? { shown: c.name } : { shown: card_name, note: "No card has that name, so it shows without art. Prefer a real card name." };
    },
    async place_card(i) {
      const c = await resolveCard(i.card_name);
      if (R.isCharacterCard(P(), c?.name || i.card_name)) return { placed: false, note: "That is the player's own Character Card. It is already on their playmat, so it is not placed on the story table." };
      const [pp, tt] = (c?.pt || "").split("/").map((x) => parseInt(x, 10));
      const count = Math.min(6, Math.max(1, i.count || 1));
      const placed = Array.from({ length: count }, (_, k) => ({
        id: `t${app.state.nextId++}`, name: c?.name || i.card_name, caption: count > 1 ? `${i.caption} (${k + 1})` : i.caption, commander: !!i.commander,
        power: i.power ?? (Number.isFinite(pp) ? pp : null), toughness: i.toughness ?? (Number.isFinite(tt) ? tt : null), dmg: 0, tapped: false,
        ...(i.max_hp > 0 ? { hp: i.max_hp, maxHp: i.max_hp, showHp: !!i.show_hp } : {}),
        ...(i.ally ? { ally: true } : {}),
      }));
      app.state.table.push(...placed);
      renderAll();
      const t = placed[0];
      return { ...(count > 1 ? { ids: placed.map((x) => x.id) } : { id: t.id }), card: t.name, power: t.power, toughness: t.toughness, art: !!c?.image, ...(t.hp != null ? { hp: t.hp } : t.commander ? { note: "Commander status but no Hit Points yet. Choose them with update_card max_hp." } : {}), link_in_narration: `[${t.name}|words of the story]` };
    },
    update_card(i) {
      const s = app.state;
      const idx = s.table.findIndex((t) => t.id === i.id);
      if (idx < 0) throw new Error(`No card with id ${i.id}. On the table: ${s.table.map((t) => `${t.id} ${t.name}`).join(", ") || "nothing"}.`);
      const t = s.table[idx];
      if (i.remove) { s.table.splice(idx, 1); renderAll(); return { removed: t.id }; }
      if (i.max_hp > 0) { t.hp = t.hp == null ? i.max_hp : Math.min(t.hp, i.max_hp); t.maxHp = i.max_hp; }
      if (Number.isInteger(i.hp)) { t.hp = Math.max(0, i.hp); t.maxHp = Math.max(t.maxHp || 0, t.hp, 1); }
      if (typeof i.show_hp === "boolean") t.showHp = i.show_hp;
      if (i.damage) R.damageCard(t, i.damage);
      if (i.heal) t.dmg = Math.max(0, t.dmg - i.heal);
      if (Number.isInteger(i.set_damage)) t.dmg = Math.max(0, i.set_damage);
      if (Number.isInteger(i.power)) t.power = i.power;
      if (Number.isInteger(i.toughness)) t.toughness = Math.max(0, i.toughness);
      if (typeof i.tapped === "boolean") t.tapped = i.tapped;
      if (i.caption) t.caption = i.caption;
      if (typeof i.ally === "boolean") t.ally = i.ally;
      renderAll();
      const fate = R.cardFate(t);
      const hint = i.damage ? R.combatHint(s) : null;
      return { id: t.id, damage: t.dmg, power: t.power, toughness: t.toughness, ...(t.boost ? { power_with_equipment: R.cardPower(t), toughness_with_equipment: R.cardToughness(t) } : {}), tapped: t.tapped, ...(t.hp != null ? { hp: t.hp, max_hp: t.maxHp } : {}), toughness_exhausted: !!fate, meaning: fate || "still standing", ...(hint ? { warning: hint } : {}) };
    },
    call_test(i, id) {
      // The open test is part of the saved campaign: its revealed cards have left the Grimoire, so a reload must bring it back.
      const s = app.state;
      if (s.test?.id !== id) {
        s.test = { id, spec: i, t: null };
        if (i.briefing) logPush({ who: "gm", text: i.briefing }); // once: a resumed test already has it in the log
      }
      saveSoon();
      return new Promise((resolve) => {
        app.test = { spec: s.test.spec, t: s.test.t, resolve };
        renderAll();
        $("tray").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    },
    set_combat({ active, player_acts_first, player_attacked }) {
      const s = app.state, p = P();
      if (active) {
        if (s.combat && s.turn > 0) return { combat: true, turn: s.turn, note: "Combat was already on; nothing changed." };
        // Whoever starts the fight is already in turn 1: the opening blow belongs to it, so nothing untaps and no mana comes back.
        s.combat = true; s.playerFirst = !!player_acts_first; s.turn = s.playerFirst ? 1 : 0;
        R.startCombat(p);
        if (player_attacked) p.tapped = true;
        banner(`⚔ Combat begins. ${s.playerFirst ? `This is your turn 1${player_attacked ? ", and your attack was part of it" : ""}: say what you do, and say when you pass.` : "The enemy acts first."}`);
        renderAll();
        return { combat: true, turn: s.turn, player_tapped: p.tapped };
      }
      const r = endCombatNow();
      return { combat: false, ...r };
    },
    start_player_turn() {
      const s = app.state, p = P();
      if (!s.combat) return { started: false, note: "Combat is off, so there are no turns. Call set_combat first." };
      if (app.turnStarted) return { started: false, turn: s.turn, note: "The player's turn has already started and they have not acted yet. Narrate and offer their moves." };
      app.turnStarted = true;
      s.turn++;
      for (const t of s.table) if (t.ally) t.tapped = false;
      const r = R.combatTurn(p, { skipDraw: s.turn === 1 && s.playerFirst, bank: s.turn > 1 });
      sys(`Your turn ${s.turn}: you untap, your innate mana is ready${s.turn > 1 ? ", unspent mana is banked" : ""}, and you ${r.skipped ? "skip the draw on your first turn" : r.card ? `draw ${r.card}` : "cannot draw: 2 HP lost to exhaustion"}.`);
      renderAll();
      return { started: true, turn: s.turn, drew: r.card, ...(r.exhaustion ? { exhaustion_hp_lost: r.exhaustion, hp: p.hp } : {}), hand: p.hand, mana_ready: p.innate.join(""), banked_mana: p.bank.join("") };
    },
    recover({ kind }) {
      const p = P();
      if (app.state.combat) return { done: false, note: "Combat is on, and rests happen outside combat. Refuse it in the story, or call set_combat with active false first if the fight is over." };
      const out = {};
      if (p.down && !["stand_up", "long"].includes(kind)) return { done: false, stand_up_minutes: R.standUpMinutes(p), note: "The player is knocked out. They must stand up first: call recover with stand_up when that much story time has passed." };
      if (kind === "stand_up" && !p.down) return { done: false, note: "The player is already standing." };
      if (kind === "stand_up") {
        const cost = R.recastCost(p);
        out.minutes = R.standUpOutsideCombat(p);
        sys(`${out.minutes} minutes pass: you gather ${cost} to cast yourself again and stand up. Your mana is spent.`);
        renderMat();
        return { done: true, ...out, hp: p.hp };
      }
      R.standUp(p); // the danger has passed: Toughness recovers
      if (kind === "short") {
        out.healed = R.shortRest(p).healed;
        sys(`Short Rest (1 hour): your Graveyard returns to the Grimoire, your mana is ready and you recover ${out.healed} HP. ${p.falls ? `Your Commander Tax drops to {${2 * p.falls}}. ` : ""}Your hand stays. You may swap cards with your Reserve.`);
      } else if (kind === "long") {
        R.longRest(p);
        sys(`Long Rest (8 hours): back to ${p.hp} HP, everything returns to the Grimoire, your mana is ready and you draw a new hand of 3. Your Commander Tax is gone. You may swap cards with your Reserve.`);
      } else if (kind === "forced_breath") {
        const r = R.forcedBreath(p);
        out.exiled = r.exiled.length; out.hp_lost = r.hpLost;
        sys(`Forced Breath: you lose ${r.hpLost} HP, your hand and Graveyard return to the Grimoire, and ${out.exiled} random cards are exiled until a Long Rest. You have no cards in hand.`);
      } else {
        p.spent = p.innate.map(() => false);
        sys("About 15 minutes pass: your innate mana is ready again.");
      }
      renderMat();
      return { done: true, ...out, hp: p.hp, hand: p.hand, grimoire_cards_left: p.grimoire.length };
    },
    adjust_player(i) {
      const p = P(), out = {};
      if (i.damage) Object.assign(out, R.applyDamage(p, i.damage, getCard));
      if (i.hp_loss) { p.hp = Math.max(0, p.hp - i.hp_loss); out.hpLost = (out.hpLost || 0) + i.hp_loss; }
      if (i.heal) R.heal(p, i.heal);
      if (i.treasure) p.treasure = Math.max(0, p.treasure + i.treasure);
      const bits = [];
      if (i.damage) bits.push(`${i.damage} damage`);
      if (i.hp_loss) bits.push(`${i.hp_loss} HP lost`);
      if (i.heal) bits.push(`${i.heal} healed`);
      if (i.treasure) bits.push(`${i.treasure > 0 ? "+" : ""}${i.treasure} Treasure`);
      sys(`${bits.join(", ")}${i.reason ? ` (${i.reason})` : ""}.${out.knockedOut ? " You are knocked out!" : ""}${out.equipmentFell?.length ? ` ${out.equipmentFell.join(", ")} fell off.` : ""}${p.hp === 0 ? " Your HP reached 0." : ""}`);
      renderMat();
      const hint = i.damage && !app.state.combat ? "Combat mode is off. If this blow is part of a fight, call set_combat with active true now." : null;
      return { hp: p.hp, toughness_damage: p.dmg, knocked_out: p.down, treasure: p.treasure, ...out, ...(hint ? { warning: hint } : {}) };
    },
    move_player_card({ card_name, from, to, reason }) {
      const p = P();
      const zoneList = from === "exile" ? [...p.exile, ...p.fatigueExile] : (p[from] || []);
      const name = card_name ?? (from === "grimoire" ? p.grimoire[0] : undefined);
      if (!name) throw new Error(from === "grimoire" ? "The Grimoire is empty." : "card_name is needed unless you take the top card of the grimoire.");
      const found = zoneList.find((n) => n.toLowerCase() === String(name).toLowerCase());
      if (!found) throw new Error(`No [${name}] in the player's ${from}. It holds: ${zoneList.join(", ") || "nothing"}.`);
      if (!R.moveCard(p, found, from, to)) throw new Error(`Could not move [${found}] from ${from} to ${to}.`);
      sys(`The GM moved ${card_name ? found : "the top card of your Grimoire"} from your ${R.ZONES[from]} to your ${R.ZONES[to]}${reason ? ` (${reason})` : ""}.`);
      renderMat();
      return { moved: found, from, to };
    },
    set_player(i) {
      const p = P(), bits = [];
      if (i.max_hp > 0) { R.setMaxHp(p, i.max_hp); bits.push(`maximum HP ${p.maxHp}`); }
      if (Number.isInteger(i.hp)) { p.hp = Math.max(0, i.hp); bits.push(`HP ${p.hp}`); }
      if (Number.isInteger(i.toughness_damage)) { p.dmg = Math.max(0, i.toughness_damage); bits.push(`Toughness damage ${p.dmg}`); }
      if (Number.isInteger(i.treasure)) { p.treasure = Math.max(0, i.treasure); bits.push(`Treasure ${p.treasure}`); }
      if (typeof i.tapped === "boolean") { p.tapped = i.tapped; bits.push(i.tapped ? "tapped" : "untapped"); }
      if (Number.isInteger(i.power_bonus) || Number.isInteger(i.toughness_bonus)) {
        p.bonus = { power: Number.isInteger(i.power_bonus) ? i.power_bonus : p.bonus?.power || 0, toughness: Number.isInteger(i.toughness_bonus) ? i.toughness_bonus : p.bonus?.toughness || 0 };
        bits.push(`Power/Toughness bonus ${sign(p.bonus.power)}/${sign(p.bonus.toughness)}`);
      }
      if (i.clear_extra_mana) { p.bank = []; bits.push("extra mana emptied"); }
      const mana = String(i.add_mana || "").toUpperCase().replace(/[^WUBRGC]/g, "").split("").filter(Boolean);
      if (mana.length) { p.bank.push(...mana); bits.push(`+${mana.map((m) => `{${m}}`).join("")} mana`); }
      if (bits.length) sys(`The GM set ${bits.join(", ")}${i.reason ? ` (${i.reason})` : ""}.`);
      renderMat();
      R.refreshBoost(p, getCard);
      return { hp: p.hp, max_hp: R.maxHp(p), toughness_damage: p.dmg, treasure: p.treasure, tapped: p.tapped, extra_mana: p.bank.join(""), power: R.powerOf(p), toughness: R.toughnessOf(p) };
    },
    async give_card({ card_name, reason }) {
      const c = await resolveCard(card_name);
      if (!c) throw new Error(`Scryfall has no card named "${card_name}".`);
      P().reserve.push(c.name);
      sys(`New card in your Reserve: ${c.name}${reason ? ` (${reason})` : ""}. Move it into your Grimoire at a rest.`);
      renderMat();
      return { added: c.name, to: "Reserve" };
    },
    async write_memory({ doc, mode, title, text }) {
      if (mode === "replace" && app.state.protectedDocs?.includes(doc)) {
        throw new Error(`${DOCS[doc]} is the player's own file. Use mode "append" to add to it; it cannot be replaced.`);
      }
      const heading = mode === "append" ? `${today()}${title ? ` · ${title}` : ""}` : "";
      try {
        await app.store.writeDoc(app.id, doc, mode, text, heading, app.state);
        if (app.state.sources?.[doc]) {
          app.state.unsynced ??= {};
          (app.state.unsynced[doc] ??= []).push({ heading, text: text.trim() });
          renderMemChip();
          saveSoon();
          sys(`New note for your ${DOCS[doc]}. Copy it into your Google Doc from “Campaign memory” when you like.`);
        } else sys(`Saved to ${DOCS[doc]}.`);
        return { saved: true };
      } catch (e) {
        app.state.memoryQueue.push({ doc, mode, text, heading });
        setSave("error", "Memory not saved");
        sys(`Could not write to ${DOCS[doc]} yet (${e.message}). It will be written at the next save.`);
        return { saved: false, queued: true };
      }
    },
    offer_actions({ actions }) {
      app.state.actions = actions.slice(0, 4);
      renderOptions();
      return "shown";
    },
  },
};

function endCombatNow() {
  const s = app.state, p = P();
  s.combat = false; s.turn = 0;
  const r = R.endCombat(p, getCard);
  R.restTable(s.table);
  banner(`Combat ends. Toughness damage is cleared, banked mana is lost, and everything but Equipment leaves the battlefield.${p.down ? ` You are still on the ground: it takes ${R.standUpMinutes(p)} minutes to stand up.` : ""}${r.returned.length ? ` Back to the Grimoire from your hand: ${r.returned.join(", ")}.` : ""}`);
  renderAll();
  return { cards_returned_from_hand: r.returned, ...(p.down ? { player_knocked_out: true, stand_up_minutes: R.standUpMinutes(p) } : {}) };
}

/* ---------- log ---------- */

function logPush(entry) {
  app.state.log.push(entry);
  if (app.state.log.length > 300) app.state.log.splice(0, app.state.log.length - 300);
  $("log").append(logRow(entry));
  $("log").scrollTop = $("log").scrollHeight;
  saveSoon();
}
function sys(text) { if (app.state) logPush({ who: "sys", text }); }
/** A combat start or end line, drawn louder than other system lines. */
function banner(text) { if (app.state) logPush({ who: "sys combat", text }); }

function withCardRefs(text) {
  return storyParts(text).map((x) => typeof x === "string" ? x
    : h("button", { class: "cardref", type: "button", title: x.card, onclick: () => openRef(x.card) }, x.words));
}
/** Opens a card linked in the story: the one on the table, with its damage and caption, when it is there. */
async function openRef(name) {
  const c = await resolveCard(name);
  const t = app.state.table.find((x) => x.name === (c?.name || name));
  if (t) inspectTable(t.id);
  else if (c) inspect(c.name, "view");
}
function logRow(e) {
  if (e.who === "gm") return h("div", { class: "say gm-say" }, withCardRefs(e.text));
  return h("div", { class: `say ${e.who}` }, e.text);
}
function renderLog() { $("log").replaceChildren(...app.state.log.map(logRow)); $("log").scrollTop = $("log").scrollHeight; }
function dropBubble() { if (app.current?.el) app.current.el.remove(); app.current = null; renderThinking(); }
function renderThinking() {
  let t = $("log").querySelector(".thinking");
  const show = app.busy && !app.test && !(app.current && app.current.el);
  if (show && !t) { t = h("div", { class: "thinking" }, "The GM is thinking…"); $("log").append(t); $("log").scrollTop = $("log").scrollHeight; }
  if (!show && t) t.remove();
}
function renderQueued() {
  const n = app.state.pending.length;
  $("queued").textContent = n ? `${n} table action(s) will be sent with your next message.` : "";
}

/* ---------- options ---------- */

function renderOptions() {
  const box = $("options");
  const acts = app.state?.actions || [];
  box.replaceChildren();
  box.hidden = app.busy || !acts.length;
  acts.forEach((a, i) => {
    const mode = a.test_mode === "advantage" ? "Advantage" : a.test_mode === "disadvantage" ? "Disadvantage" : "";
    const why = a.test_color ? h("span", { class: "why", role: "tooltip", id: `why${i}` },
      h("span", {}, a.test_why || `${R.COLOR_NAMES[a.test_color]} tests ${R.DOMAINS[a.test_color]}.`),
      mode ? h("span", { class: "how" }, mode === "Advantage" ? "Advantage: reveal 3 cards and send back the one you choose." : "Disadvantage: reveal 3 cards and send back the one with the highest CMC.") : null) : null;
    const tag = a.test_color ? h("span", { class: `tag ${a.test_color}`, style: { "--tc": `var(--m${a.test_color})` } }, `${R.COLOR_NAMES[a.test_color]}${a.test_dc ? ` · DC ${a.test_dc}` : ""}${mode ? ` · ${mode}` : ""}`) : null;
    box.append(h("button", { class: "opt", type: "button", "aria-describedby": why ? why.id : null, onclick: () => send(a.label) }, h("span", {}, a.label), tag, why));
  });
}

$("ask").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("askInput").value.trim();
  if (!v || app.busy) return;
  $("askInput").value = "";
  send(v);
});
$("askInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("ask").requestSubmit(); }
});

/* ---------- cards ---------- */

function frameClass(c) {
  if (!c) return "f-C";
  if (c.land) return "f-L";
  if (c.colors.length > 1) return "f-M";
  if (!c.colors.length) return "f-C";
  return "f-" + c.colors[0];
}
function costPips(cost) {
  return [...String(cost || "").matchAll(/\{([^}]+)\}/g)].map((m) => {
    const s = m[1];
    const k = s.length === 1 && "WUBRG".includes(s) ? ` pip-${s}` : "";
    return h("span", { class: "pip" + k }, s.includes("/") ? "½" : s);
  });
}
function livingPT(p) {
  const pw = R.powerOf(p), tg = R.toughnessOf(p);
  const boosted = pw !== p.power || tg !== p.toughness;
  const parts = [`Base ${p.power}/${p.toughness}`];
  if (p.boost?.power || p.boost?.toughness) parts.push(`attachments ${sign(p.boost.power)}/${sign(p.boost.toughness)}`);
  if (p.bonus?.power || p.bonus?.toughness) parts.push(`bonus ${sign(p.bonus.power || 0)}/${sign(p.bonus.toughness || 0)}`);
  return h("span", { class: `c-pt${boosted ? " boosted" : ""}`, title: boosted ? `${parts.join(", ")}: ${pw}/${tg}` : null }, `${pw}/${tg}`);
}
function sign(n) { return n >= 0 ? `+${n}` : String(n); }

function cardEl(name, { onclick, label, living } = {}) {
  const c = getCard(name);
  const frame = living ? frameClass({ colors: living.colors, land: false }) : frameClass(c);
  const el = h(onclick ? "button" : "div", { class: `card ${frame}${living ? " living" : ""}`, type: onclick ? "button" : null, "aria-label": label || name, onclick },
    h("span", { class: "frame" },
      h("span", { class: "c-top" }, h("span", {}, living ? living.name : name), h("span", { class: "c-cost" }, costPips(living ? living.cost : c?.cost))),
      h("span", { class: "c-art" }, living ? living.keywords.join(", ") : ""),
      h("span", { class: "c-type" }, living ? `Character Card · Level ${living.level}` : c?.type || "Unknown card")),
    living ? livingPT(living) : c?.pt ? h("span", { class: "c-pt" }, c.pt) : null);
  const src = living ? getCard(living.art)?.image : c?.image;
  if (src) {
    const img = h("img", { alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("load", () => el.classList.add("has-art"));
    img.src = src;
    el.append(img);
  }
  return el;
}
function wrap(el, cap) { return h("div", { class: "cardwrap" }, el, cap ? h("div", { class: "cap" }, cap) : null); }

/* ---------- story table ---------- */

function renderCast() {
  const s = app.state;
  const place = h("div", { class: "group" }, h("div", { class: "zone-label" }, "Where you are"),
    h("div", { class: "row" }, s.location ? wrap(cardEl(s.location.name, { onclick: () => inspect(s.location.name, "view") }), s.location.caption) : h("div", { class: "empty-slot" }, "The GM sets the scene")));
  const row = h("div", { class: "row" });
  const others = s.table.filter((t) => !t.ally);
  for (const t of others) row.append(tableCard(t));
  if (!others.length) row.append(h("div", { class: "empty-slot" }, "Nobody here yet"));
  $("cast").replaceChildren(place, dropTarget(h("div", { class: "group" }, h("div", { class: "zone-label" }, "On the table ", h("small", {}, "click a card to read it, drag a token or creature you control to your Battlefield")), row), "table"));
  $("where").textContent = s.location ? `${s.location.name}` : "";
}

/** A card the GM runs (enemy, neutral or ally), with its damage, tapped state and status badges. */
function tableCard(t) {
  const el = draggable(cardEl(t.name, { onclick: () => inspectTable(t.id) }), { kind: "table", id: t.id });
  if (t.tapped) el.classList.add("tapped");
  if (t.dmg > 0) el.append(h("span", { class: "badge" }, `${t.dmg} dmg`));
  if (t.commander) el.append(h("span", { class: "badge star", title: "Commander status" }, "★"));
  if (t.power != null) el.append(h("span", { class: "badge ptb" }, `${R.cardPower(t)}/${R.cardToughness(t)}`));
  const fate = R.cardFate(t);
  const open = t.hp != null && (t.showHp || t.ally); // the GM may keep a villain's number secret and show only how they look
  if (open) el.append(h("span", { class: "badge hp" }, `${t.hp}/${t.maxHp} HP`));
  if (fate) el.classList.add("down");
  return wrap(t.ally ? wearer(el, t.id, t.name) : el, [t.caption, fate, t.hp != null && !open && t.hp > 0 && t.hp < t.maxHp ? R.hpInWords(t) : null].filter(Boolean).join(" · "));
}

/* ---------- destiny test tray ---------- */

function renderTray() {
  const tray = $("tray");
  const T = app.test;
  if (!T) {
    tray.className = "tray idle";
    tray.replaceChildren(h("div", { class: "zone-label" }, "Destiny test"), h("div", {}, "When the GM calls for a test, you reveal cards from your Grimoire here."));
    return;
  }
  const { spec } = T;
  const p = P();
  tray.className = "tray live";
  tray.style.setProperty("--tc", `var(--m${spec.color})`);
  const modeTxt = spec.mode === "normal" ? "" : spec.mode === "advantage" ? " · Advantage" : " · Disadvantage";
  const title = h("h2", {}, `Destiny test: ${spec.reason}`, h("span", { class: `tag ${spec.color}` }, `${R.COLOR_NAMES[spec.color]} · DC ${spec.dc}${modeTxt}`));
  if (!T.t) {
    tray.replaceChildren(title,
      h("div", { class: "note" }, `Reveal ${spec.mode === "normal" ? 2 : 3} cards from the top of your Grimoire (${p.grimoire.length} left). Result = CMC + CMC + the color bonus of the card you narrate.`),
      h("div", { class: "btnrow" }, h("button", { class: "btn primary", type: "button", onclick: () => { T.t = app.state.test.t = R.beginTest(p, spec, getCard); renderAll(); saveNow(); } }, `Reveal ${spec.mode === "normal" ? 2 : 3} cards`)));
    return;
  }
  const t = T.t;
  const box = h("div", { class: "reveal" });
  const ord = ["1st card", "2nd card", "3rd card"];
  if (t.stage === "return") {
    t.revealed.forEach((n, i) => box.append(h("div", { class: "pick" }, h("div", { class: "ord" }, ord[i]),
      n ? cardEl(n, { onclick: () => inspect(n, "view") }) : h("div", { class: "empty-slot" }, "No card: 0"),
      h("button", { class: "sel", type: "button", onclick: () => { R.returnCard(p, t, i); renderAll(); saveSoon(); } }, "Return this one"))));
    tray.replaceChildren(title, h("div", { class: "note" }, "Advantage: choose one card to send back to the Grimoire. The test continues with the other two."), box);
    return;
  }
  const finalIdx = t.revealed.map((_, i) => i).filter((i) => i !== t.returned);
  t.revealed.forEach((n, i) => {
    const fi = finalIdx.indexOf(i);
    const gone = fi < 0;
    const used = !gone && fi === t.used;
    const pick = h("div", { class: `pick${used ? " used" : ""}${gone ? " gone" : ""}` }, h("div", { class: "ord" }, gone ? `${ord[i]} · returned` : ord[i]));
    pick.append(n ? cardEl(n, { onclick: () => inspect(n, "view") }) : h("div", { class: "empty-slot" }, "Empty Grimoire: counts 0"));
    if (!gone && n && !t.locked) {
      const c = getCard(n);
      pick.append(h("button", { class: "sel", type: "button", onclick: () => { t.used = fi; renderTray(); saveSoon(); } },
        `${used ? "Narrating" : "Narrate this"} · CMC ${R.cardValue(c)}, bonus +${R.affinity(c.colors, spec.color)}`));
    }
    box.append(pick);
  });
  const r = R.evaluateTest(p, t, getCard);
  const crit = r.outcome.startsWith("critical");
  const verdict = { success: r.margin === 0 ? "Success, exactly" : "Success", failure: `Failure by ${-r.margin}`, critical_success: "Critical Success", critical_failure: "Critical Failure" }[r.outcome];
  const ok = r.outcome.endsWith("success");
  const math = h("div", { class: "math" },
    crit ? h("div", { class: "sum" }, r.used) : h("div", { class: "sum" }, `${r.values.join(" + ")} + ${r.bonus}${t.effort ? " + 1" : ""}${r.adjust ? ` ${r.adjust > 0 ? "+" : "−"} ${Math.abs(r.adjust)}` : ""} = ${r.total} `, h("small", {}, `against DC ${spec.dc}`)),
    h("div", { class: `verdict ${ok ? "ok" : "no"}` }, verdict),
    t.locked ? h("div", { class: "note" }, "First-card lock: your first card was a critical card, so the test ends at once.") : null,
    t.exhaustion ? h("div", { class: "note" }, `Exhaustion: your Grimoire ran out. You lost ${t.exhaustion} HP.`) : null,
    h("div", { class: "btnrow" },
      h("button", { class: `btn${t.effort ? " on" : ""}`, type: "button", disabled: !R.canEffort(p, t, getCard), onclick: () => { t.effort = !t.effort; renderTray(); saveSoon(); } }, "Effort: spend the other card for +1")),
    crit ? null : adjustBox(t),
    narrationBox(t, r),
    h("div", { class: "btnrow" }, h("button", { class: "btn primary", type: "button", onclick: confirmTest }, "Confirm")),
    h("div", { class: "note" }, "The card you narrate goes to your Graveyard. The other returns to the Grimoire, which is then shuffled."));
  box.append(math);
  tray.replaceChildren(title, box);
}

/** Lets the player change the total by hand, with an optional reason. The GM is told. */
function adjustBox(t) {
  const n = t.adjust || 0;
  const bump = (d) => { R.setAdjust(t, n + d); renderTray(); saveSoon(); };
  const why = h("input", { type: "text", class: "adjust-why", placeholder: "Why? (optional, the GM sees it)", value: t.adjustReason || "" });
  why.addEventListener("input", () => { t.adjustReason = why.value; saveSoon(); });
  return h("div", { class: "btnrow adjust" },
    h("span", { class: "tip", title: "Interpretive: a bonus or penalty the story justifies, if the GM allows it." }, "Adjust total"),
    h("button", { class: "step", type: "button", "aria-label": "Adjust total down", disabled: n <= -R.MAX_ADJUST, onclick: () => bump(-1) }, "−"),
    h("span", { class: "num" }, n > 0 ? `+${n}` : String(n)),
    h("button", { class: "step", type: "button", "aria-label": "Adjust total up", disabled: n >= R.MAX_ADJUST, onclick: () => bump(1) }, "+"),
    n ? why : null);
}

/** Optional: the player's own telling of the result, and the other revealed card as pure flavor. */
function narrationBox(t, r) {
  const other = t.locked ? null : t.final.find((n, i) => n && i !== t.used) || null;
  if (!other) t.flavor = false;
  const text = h("textarea", { rows: 3, placeholder: `Optional: describe how it goes, using ${r.used ? `[${r.used}]` : "the card you narrate"}. The GM builds on it.` }, t.narration || "");
  text.addEventListener("input", () => { t.narration = text.value; saveSoon(); });
  const flavor = other ? h("label", { class: "field" }, h("span", {},
    h("input", { type: "checkbox", checked: !!t.flavor, onchange: (e) => { t.flavor = e.target.checked; saveSoon(); } }),
    ` Also use [${other}] in the story (flavor only: no effect on the result${t.effort ? "" : ", and it still returns to the Grimoire"})`)) : null;
  return h("div", { class: "narrate" }, h("div", { class: "zone-label" }, "Your narration"), text, flavor);
}

function confirmTest() {
  const T = app.test;
  const p = P();
  const narration = (T.t.narration || "").trim();
  const flavor = T.t.flavor && !T.t.locked ? T.t.final.find((n, i) => n && i !== T.t.used) : null;
  const summary = R.finishTest(p, T.t, getCard);
  if (narration) summary.player_narration = narration.slice(0, 2000);
  if (flavor) {
    const fc = getCard(flavor);
    summary.flavor_card = { name: flavor, type: fc?.type, text: fc?.text?.slice(0, 300) };
  }
  const used = getCard(summary.used_card);
  if (used) summary.used_card_details = { type: used.type, colors: used.colors, text: used.text.slice(0, 300) };
  const words = { success: "Success", failure: "Failure", critical_success: "Critical Success", critical_failure: "Critical Failure" }[summary.outcome];
  const adj = summary.player_adjustment ? ` (adjusted ${summary.player_adjustment > 0 ? "+" : ""}${summary.player_adjustment} by you${summary.adjustment_reason ? `: ${summary.adjustment_reason}` : ""})` : "";
  sys(`${summary.color} test (${T.spec.reason}): ${words}${summary.total != null ? `, ${summary.total} vs DC ${summary.dc}${adj}` : ""}. You narrated ${summary.used_card}${flavor ? `, with ${flavor} as flavor` : ""}.`);
  if (narration) logPush({ who: "you", text: narration });
  app.test = null;
  app.state.test = null;
  renderAll();
  T.resolve(summary);
  saveSoon();
}

/* ---------- playmat ---------- */

function stepper(label, value, dec, inc) {
  return h("div", { class: "line" }, h("span", {}, label),
    h("span", { style: { display: "flex", "align-items": "center", gap: "4px" } },
      h("button", { class: "step", type: "button", "aria-label": `${label} down`, onclick: dec }, "−"),
      h("span", { class: "num" }, value),
      h("button", { class: "step", type: "button", "aria-label": `${label} up`, onclick: inc }, "+")));
}
function zone(title, sub, grow, key) {
  const cards = h("div", { class: "cards" });
  const z = h("div", { class: `zone${grow ? " grow" : ""}` }, h("div", { class: "zone-label" }, title, sub ? h("small", {}, sub) : null), cards);
  if (key) dropTarget(z, key);
  return [z, cards];
}

/* ---------- drag and drop ---------- */

// What is being dragged: {kind: "player", zone, name} for the player's own cards, {kind: "table", id} for cards the GM runs.
let dragging = null;
/** Makes a card draggable. `data` may be a function, read when the drag starts (the Grimoire's top card, say). */
function draggable(el, data) {
  el.draggable = true;
  el.addEventListener("dragstart", (e) => {
    dragging = typeof data === "function" ? data() : data;
    if (!dragging || app.test) { e.preventDefault(); dragging = null; return; }
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragging.name || dragging.id);
    document.body.classList.add("is-dragging");
  });
  el.addEventListener("dragend", () => {
    dragging = null;
    document.body.classList.remove("is-dragging");
    document.querySelectorAll(".drop-over").forEach((x) => x.classList.remove("drop-over"));
  });
  return el;
}
/** Where a drop can land: a player zone key (R.ZONES) or "table" (the story table). GM-run cards move between the story table and the Battlefield. */
function canDrop(d, target) {
  if (!d || app.test) return false;
  if (d.kind === "table") return target === "table" || target === "battlefield";
  return !!R.ZONES[target] && (target !== d.zone || !!d.worn); // dropping worn equipment on the Battlefield takes it off
}
/** A creature the player controls, with what it wears fanned out behind it. Equipment and Auras can be dropped on it. */
function wearer(el, on, name) {
  const p = P();
  const stack = fan(R.wornBy(p, on).map((n) => {
    const gear = draggable(cardEl(n, { onclick: () => inspect(n, "battlefield", p.battlefield.indexOf(n)) }), { kind: "player", zone: "battlefield", name: n, worn: true });
    gear.title = `${n}, on ${name}`;
    return gear;
  }), el);
  const fits = (d) => d?.kind === "player" && !app.test && attachable(getCard(d.name)) && R.hostOf(p, d.name) !== on && on !== R.cardHost(d.name);
  stack.addEventListener("dragover", (e) => {
    if (!fits(dragging)) return;
    e.preventDefault();
    e.stopPropagation(); // the creature takes the card, not the zone around it
    e.dataTransfer.dropEffect = "move";
    document.querySelectorAll(".drop-over").forEach((x) => { if (x !== stack) x.classList.remove("drop-over"); });
    stack.classList.add("drop-over");
  });
  stack.addEventListener("dragleave", (e) => { if (!stack.contains(e.relatedTarget)) stack.classList.remove("drop-over"); });
  stack.addEventListener("drop", (e) => {
    const d = dragging;
    if (!fits(d)) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = null;
    equipCreature(d.name, d.zone, on, name);
    renderAll();
    saveSoon();
  });
  return stack;
}
/** Cards tucked behind another. Later ones are drawn in front, so each sits lower and leaves the name above it in view. */
function fan(behind, front) {
  behind.forEach((el, i) => { el.classList.add("attached"); el.style.setProperty("--i", i); });
  return h("div", { class: "hero-stack", style: { "--n": behind.length } }, behind, front);
}
/** The player's creatures that can wear something: their own cards and the ones the GM runs for them. */
function wearers() {
  const s = app.state;
  return [...P().battlefield.filter((n) => getCard(n)?.creature).map((n) => ({ on: R.cardHost(n), name: n })),
    ...s.table.filter((t) => t.ally).map((t) => ({ on: t.id, name: t.name }))];
}
function equipCreature(name, from, on, creature) {
  if (!R.equipTo(P(), name, from, on)) return;
  const who = on.startsWith("card:") ? `[${creature}]` : `[${creature}] (${on})`;
  event(`Attached [${name}]${from === "battlefield" ? "" : ` from my ${R.ZONES[from]}`} to ${who}.`);
}
function dropTarget(el, target) {
  el.classList.add("droppable");
  el.addEventListener("dragover", (e) => { if (!canDrop(dragging, target)) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; el.classList.add("drop-over"); });
  el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("drop-over"); });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove("drop-over");
    const d = dragging;
    dragging = null;
    if (canDrop(d, target)) dropCard(d, target);
  });
  return el;
}
function dropCard(d, target) {
  if (d.kind === "table") {
    const t = app.state.table.find((x) => x.id === d.id);
    const ally = target !== "table";
    if (!t || !!t.ally === ally) return;
    t.ally = ally;
    event(ally ? `${t.name} (${t.id}) is under my control: moved it to my Battlefield.` : `${t.name} (${t.id}) is not under my control: moved it back to the story table.`);
  } else if (d.worn && target === "battlefield") {
    R.unequip(P(), d.name);
    event(`Took [${d.name}] off its creature; it stays on my Battlefield.`);
  } else {
    if (!R.moveCard(P(), d.name, d.zone, target)) return;
    const what = d.zone === "grimoire" ? `the top card of my Grimoire, [${d.name}],` : `[${d.name}]`;
    event(`Moved ${what} by hand from my ${R.ZONES[d.zone]} to my ${R.ZONES[target]}${target === "grimoire" ? " (shuffled in)" : ""}.`);
  }
  renderAll();
  saveSoon();
}
function renderMat() {
  const p = P(), s = app.state;
  const zones = [];
  p.attached ??= [];
  R.refreshWorn(p, s.table, getCard);
  R.refreshBoost(p, getCard); // before the Character Card is drawn, so its Power/Toughness is current
  // command zone
  let [z, c] = zone("Command zone", "your Character Card", false, "attached");
  const hero = cardEl(p.art || "", { living: p, label: `${p.name}, your Character Card: open the character sheet`, onclick: characterView });
  if (p.tapped) hero.classList.add("tapped");
  if (p.down) hero.classList.add("down");
  const pool = h("div", { class: "pool" },
    p.innate.map((m, i) => h("button", { type: "button", class: p.spent[i] ? "spent" : "", title: "Innate mana: click to spend or restore", onclick: () => { p.spent[i] = !p.spent[i]; renderMat(); saveSoon(); } }, h("span", { class: `pip pip-${m}` }, m))),
    p.bank.map((m, i) => h("button", { type: "button", title: "Extra or banked mana: click to spend", onclick: () => { p.bank.splice(i, 1); renderMat(); saveSoon(); } }, h("span", { class: `pip pip-${m}` }, m))),
    h("button", { type: "button", class: "addmana", title: "Add mana (a land, a Treasure, a card effect)", "aria-label": "Add mana", onclick: manaRing }, "+"));
  const track = h("div", { class: "track" },
    stepper("Hit Points", `${p.hp}/${R.maxHp(p)}`, () => { p.hp = Math.max(0, p.hp - 1); renderMat(); saveSoon(); }, () => { p.hp++; renderMat(); saveSoon(); }),
    stepper("Toughness damage", `${p.dmg}/${R.toughnessOf(p)}`, () => { p.dmg = Math.max(0, p.dmg - 1); renderMat(); saveSoon(); }, () => { const r = R.applyDamage(p, 1, getCard); if (r.equipmentFell?.length) sys(`Knocked out: ${r.equipmentFell.join(", ")} fell off. Equip it again outside combat.`); renderMat(); saveSoon(); }),
    stepper("Treasure", p.treasure, () => { p.treasure = Math.max(0, p.treasure - 1); renderMat(); saveSoon(); }, () => { p.treasure++; renderMat(); saveSoon(); }),
    h("div", { class: "line" }, h("span", {}, "Mana"), pool, h("button", { class: `btn small tap${p.tapped ? " on" : ""}`, type: "button", title: "Tap your Character Card when it attacks or acts", onclick: () => { toggleTap(); renderMat(); saveSoon(); } }, p.tapped ? "Untap" : "Tap")),
    p.down && !app.state.combat ? h("div", { class: "note" }, `Knocked out · ${R.standUpMinutes(p)} minutes to stand up`) : p.down ? h("button", { class: "btn danger", type: "button", onclick: () => { const cost = R.recastCost(p); R.standUp(p); event(`Recast my Character Card for ${cost} and stood up.`); renderMat(); } }, `Knocked out · recast for ${R.recastCost(p)}`) : null);
  const stack = fan(p.attached.map((n, i) => {
    const el = draggable(cardEl(n, { onclick: () => inspect(n, "attached", i) }), { kind: "player", zone: "attached", name: n });
    el.title = `${n}, attached to you`;
    return el;
  }), hero);
  c.className = "hero";
  c.append(stack, track);
  zones.push(z);
  // battlefield
  [z, c] = zone("Battlefield", "permanents you control", true, "battlefield");
  // Tokens and creatures the player controls that the GM placed (t.ally) share the Battlefield with the player's own cards.
  const mine = s.table.filter((t) => t.ally);
  if (!p.battlefield.length && !mine.length) c.append(h("div", { class: "empty-slot" }, "Cast a card from your hand"));
  p.battlefield.forEach((n, i) => {
    if (R.hostOf(p, n)) return; // drawn with the creature that has it
    const el = draggable(cardEl(n, { onclick: () => inspect(n, "battlefield", i) }), { kind: "player", zone: "battlefield", name: n });
    const card = getCard(n);
    if (!card?.creature) return c.append(el);
    const b = R.attachmentBoost(R.wornBy(p, R.cardHost(n)), getCard, p);
    const [pow, tou] = (card.pt || "").split("/").map(Number);
    if ((b.power || b.toughness) && Number.isFinite(pow) && Number.isFinite(tou)) el.append(h("span", { class: "badge ptb" }, `${Math.max(0, pow + b.power)}/${Math.max(0, tou + b.toughness)}`));
    c.append(wearer(el, R.cardHost(n), n));
  });
  for (const t of mine) c.append(tableCard(t));
  zones.push(z);
  // hand
  [z, c] = zone("Hand", `${p.hand.length} cards`, false, "hand");
  if (!p.hand.length) c.append(h("div", { class: "empty-slot" }, "Empty until a rest"));
  p.hand.forEach((n, i) => c.append(draggable(cardEl(n, { onclick: () => inspect(n, "hand", i) }), { kind: "player", zone: "hand", name: n })));
  zones.push(z);
  // piles
  [z, c] = zone("Grimoire", `${p.grimoire.length} cards`, false, "grimoire");
  c.append(draggable(h("button", { class: "card deckback", type: "button", title: "See every card in your Grimoire (it is shuffled when you close the view), or drag it to take the top card.", disabled: !!app.test, onclick: () => pile("Grimoire", p.grimoire, { zone: "grimoire", shuffle: true, note: "Sorted by name, not by deck order. Your Grimoire is shuffled when you close this." }) }, h("span", {}, p.grimoire.length)), () => (p.grimoire.length ? { kind: "player", zone: "grimoire", name: p.grimoire[0] } : null)));
  zones.push(z);
  [z, c] = zone("Graveyard", `${p.graveyard.length}`, false, "graveyard");
  c.append(p.graveyard.length ? draggable(cardEl(p.graveyard[p.graveyard.length - 1], { onclick: () => pile("Graveyard", p.graveyard, { zone: "graveyard" }) }), { kind: "player", zone: "graveyard", name: p.graveyard[p.graveyard.length - 1] }) : h("div", { class: "empty-slot" }, "Empty"));
  zones.push(z);
  const exiled = [...p.exile, ...p.fatigueExile];
  [z, c] = zone("Reserve", `${p.reserve.length}`, false, "reserve");
  c.append(h("button", { class: "card deckback", type: "button", title: "Cards you own outside the Grimoire", onclick: () => pile("Reserve", p.reserve, { zone: "reserve" }) }, h("span", {}, p.reserve.length)));
  zones.push(z);
  if (exiled.length) {
    [z, c] = zone("Exile", `${exiled.length}`, false, "exile");
    c.append(h("button", { class: "card deckback", type: "button", onclick: () => pile("Exile (back at a Long Rest)", exiled, { zone: "exile" }) }, h("span", {}, exiled.length)));
    zones.push(z);
  }
  $("zones").replaceChildren(...zones);

  $("acts").replaceChildren(...ACTS[s.combat ? "combat" : "exploration"].map(([name, what], i) =>
    h("li", { class: "act", tabindex: "0", "aria-describedby": `act${i}` }, name, h("span", { class: "why", role: "tooltip", id: `act${i}` }, what))));
  $("matNote").textContent = s.combat ? `about ${s.turn * 15} minutes in` : "";
  const chip = $("modeChip");
  chip.textContent = s.combat ? `Combat · turn ${s.turn}` : "Exploration";
  chip.className = "chip mode" + (s.combat ? " combat" : "");
}

/** What the player can ask the GM for. A guide to read, not buttons: the action itself is telling the GM. */
const ACTS = {
  exploration: [
    ["Try something", "Say what you want to do and how. If it could fail, the GM calls a test and tells you its color and difficulty."],
    ["Cast a card", "Say which card from your hand you use and on what. It costs mana, which takes 15 minutes to come back."],
    ["Recharge mana", "Wait 15 minutes. The mana you spent is ready again."],
    ["Short rest", "1 hour in a safe place. You recover half of your missing HP, and your Graveyard returns to the Grimoire. Your Commander Tax drops by {2}. Your hand stays. The GM can refuse, or let it cost you."],
    ["Long rest", "8 hours of sleep somewhere safe. You go back to full HP, recover every card, lose all Commander Tax and draw a new hand of 3. The GM can refuse, or let it cost you."],
    ["Forced breath", "Push on with no safe place. You lose a third of your maximum HP. Your hand and Graveyard go back into the Grimoire, then a third of it is exiled until a long rest."],
  ],
  combat: [
    ["Attack", "Say who attacks whom. The attacker taps and deals its Power. A target that is not tapped hits back."],
    ["Cast a card", "Say which card you cast and on what. Sorceries and creatures only on your turn; Instants and Flash at any time."],
    ["Play a land", "One land from your hand per turn, at no cost. It gives extra mana for this fight."],
    ["Block", "When an enemy attacks someone else, you or an untapped creature can tap to take the blow instead."],
    ["Do a stunt", "Flee, talk, shove, use the surroundings. The GM may call a test."],
    ["Pass", "End your turn. The enemies act, then you untap, get your mana and draw a card."],
  ],
};
$("btnDeck").addEventListener("click", editGrimoire);
$("btnChar").addEventListener("click", characterView);
$("modeChip").addEventListener("click", () => {
  if (app.state.combat) { endCombatNow(); event("Ended combat by hand."); }
  else { app.state.combat = true; app.state.turn = 0; R.startCombat(P()); banner("⚔ Combat begins (started by hand). Say what you do, and the GM takes it from there."); event("Started combat by hand."); renderAll(); }
});

/* ---------- dialogs ---------- */

const veil = $("veil"), sheet = $("sheet");
let onSheetClose = null;
function openSheet(...kids) { onSheetClose = null; sheet.replaceChildren(...kids); veil.hidden = false; sheet.querySelector("button, input, select, textarea, a")?.focus(); }
function closeSheet() {
  veil.hidden = true; sheet.replaceChildren();
  const fn = onSheetClose; onSheetClose = null; fn?.();
}
veil.addEventListener("click", (e) => { if (e.target === veil) closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !veil.hidden) closeSheet(); });
function act(label, fn, cls = "btn") { return h("button", { class: cls, type: "button", onclick: () => { fn(); closeSheet(); renderAll(); saveSoon(); } }, label); }

function cardInfo(name) {
  const c = getCard(name);
  return [
    h("h3", {}, name),
    h("div", {}, `${c?.type || ""}${c?.pt ? ` · ${c.pt}` : ""}`, c?.cost ? h("span", {}, " · ", costPips(c.cost)) : null),
    c?.text ? h("div", { class: "oracle" }, c.text) : null,
    name === P().crit.success ? h("div", { class: "note" }, "Your Critical Success card.") : null,
    name === P().crit.failure ? h("div", { class: "note" }, "Your Critical Failure card.") : null,
    c ? h("div", { class: "note" }, `In a test this card is worth ${R.cardValue(c)}. If you narrate it, it adds:`) : null,
    c ? h("div", { class: "aff" }, R.COLORS.map((k) => h("span", { class: `tag ${k}`, style: { "--tc": `var(--m${k})` } }, `${R.COLOR_NAMES[k]} +${R.affinity(c.colors, k)}`))) : null,
    c?.url ? h("a", { href: c.url, target: "_blank", rel: "noopener noreferrer", class: "note" }, "Open on Scryfall") : null,
  ];
}

function attachable(c) {
  return !!c && (c.equipment || /\bAura\b/.test(c.type || ""));
}

function inspect(name, where, idx) {
  const p = P();
  const c = getCard(name);
  const row = h("div", { class: "btnrow" });
  if (where === "hand") {
    const permanent = /Creature|Artifact|Enchantment|Planeswalker|Battle/.test(c?.type || "");
    if (c?.land) row.append(act("Play this land", () => { p.hand.splice(idx, 1); p.battlefield.push(name); event(`Played the land [${name}] (Global Landfall triggers for everyone).`); }, "btn primary"));
    else if (attachable(c)) {
      row.append(act("Cast and attach to me", () => { p.hand.splice(idx, 1); (p.attached ??= []).push(name); event(`Cast [${name}] (${c.cost || "no cost"}) and attached it to my Character Card.`); }, "btn primary"));
      for (const w of wearers()) row.append(act(`Cast and attach to ${w.name}`, () => { event(`Cast [${name}] (${c.cost || "no cost"}).`); equipCreature(name, "hand", w.on, w.name); }));
      row.append(act("Cast onto the battlefield", () => { p.hand.splice(idx, 1); p.battlefield.push(name); event(`Cast [${name}] (${c.cost || "no cost"}) onto the battlefield, not attached.`); }));
    }
    else if (permanent) row.append(act("Cast onto the battlefield", () => { p.hand.splice(idx, 1); p.battlefield.push(name); event(`Cast [${name}] (${c.cost || "no cost"}) onto the battlefield.`); }, "btn primary"));
    else row.append(act("Cast (then Graveyard)", () => { p.hand.splice(idx, 1); p.graveyard.push(name); event(`Cast [${name}] (${c?.cost || "no cost"}).`); }, "btn primary"));
    row.append(act("Discard", () => { p.hand.splice(idx, 1); p.graveyard.push(name); event(`Discarded [${name}].`); }));
  }
  if (where === "battlefield" && attachable(c)) {
    row.append(act(c.equipment ? "Equip to me" : "Attach to me", () => { p.battlefield.splice(idx, 1); (p.attached ??= []).push(name); event(`${c.equipment ? "Equipped" : "Attached"} [${name}] to my Character Card.`); }, "btn primary"));
    const on = R.hostOf(p, name);
    for (const w of wearers()) if (w.on !== on && w.on !== R.cardHost(name)) row.append(act(`${c.equipment ? "Equip" : "Attach"} to ${w.name}`, () => equipCreature(name, "battlefield", w.on, w.name)));
    if (on) row.append(act("Unattach (stays on the battlefield)", () => { R.unequip(p, name); event(`Took [${name}] off its creature; it stays on my Battlefield.`); }));
  }
  if (where === "attached") {
    for (const w of wearers()) row.append(act(`Move to ${w.name}`, () => equipCreature(name, "attached", w.on, w.name)));
    row.append(act("Unattach (stays on the battlefield)", () => { p.attached.splice(idx, 1); p.battlefield.push(name); event(`Unattached [${name}] from my Character Card.`); }));
    row.append(act("Send to Graveyard", () => { p.attached.splice(idx, 1); p.graveyard.push(name); event(`[${name}] was removed from my Character Card and went to my Graveyard.`); }));
    row.append(act("Return to hand", () => { p.attached.splice(idx, 1); p.hand.push(name); event(`Returned [${name}] from my Character Card to my hand.`); }));
  }
  if (where === "battlefield") {
    row.append(act("Send to Graveyard", () => { p.battlefield.splice(idx, 1); p.graveyard.push(name); event(`[${name}] left the battlefield for my Graveyard.`); }));
    row.append(act("Return to hand", () => { p.battlefield.splice(idx, 1); p.hand.push(name); event(`Returned [${name}] to my hand.`); }));
  }
  row.append(act("Close", () => {}));
  openSheet(h("div", { class: "big" }, cardEl(name)), h("div", { class: "info" }, cardInfo(name), row, moveRow(name, where)));
}

/** "Move to" buttons for any zone: for fixing mistakes and following card effects. The GM is told. */
function moveRow(name, from) {
  if (!R.ZONES[from] || app.test) return null;
  const targets = Object.keys(R.ZONES).filter((z) => z !== from);
  return h("div", { class: "move" },
    h("div", { class: "zone-label" }, "Move to", h("small", {}, "to fix a mistake or follow a card's effect")),
    h("div", { class: "btnrow" }, targets.map((to) => act(to === "attached" ? "Attach to char" : cap(R.ZONES[to]), () => {
      if (R.moveCard(P(), name, from, to)) event(`Moved [${name}] by hand from my ${R.ZONES[from]} to my ${R.ZONES[to]}${to === "grimoire" ? " (shuffled in)" : ""}.`);
    }, "btn small"))));
}
function cap(s) { return s[0].toUpperCase() + s.slice(1); }

/** Adds one mana of a chosen color to the extra (banked) pool. */
/** A ring of mana colors around the "+" button: pick one to add it to the pool. */
function manaRing(e) {
  document.querySelector(".ring")?.remove();
  const from = e.currentTarget, box = from.getBoundingClientRect();
  const R0 = 78; // half the ring's size, so it always fits in the window
  const at = (v, max) => Math.min(Math.max(v, R0 + 6), max - R0 - 6);
  const close = () => { ring.remove(); removeEventListener("pointerdown", outside, true); removeEventListener("keydown", keys, true); removeEventListener("resize", close); };
  const outside = (ev) => { if (!ring.contains(ev.target)) close(); };
  const keys = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); close(); from.focus(); } };
  const add = (m) => { close(); P().bank.push(m); event(`Added {${m}} to my mana by hand.`); renderMat(); saveSoon(); document.querySelector(".addmana")?.focus(); };
  const ring = h("div", { class: "ring", role: "group", "aria-label": "Add mana: pick a color", style: { left: `${at(box.x + box.width / 2, innerWidth)}px`, top: `${at(box.y + box.height / 2, innerHeight)}px` } },
    ["W", "U", "B", "R", "G", "C"].map((m, i) => {
      const a = (i * 60 - 90) * Math.PI / 180, name = m === "C" ? "Colorless" : R.COLOR_NAMES[m];
      return h("button", { type: "button", title: name, "aria-label": `Add ${name} mana`, style: { left: `${Math.cos(a) * 50}px`, top: `${Math.sin(a) * 50}px` }, onclick: () => add(m) }, h("span", { class: `pip pip-${m}` }, m));
    }),
    h("button", { type: "button", class: "shut", "aria-label": "Close without adding", onclick: () => { close(); from.focus(); } }, "×"));
  document.body.append(ring);
  ring.querySelector("button").focus();
  addEventListener("pointerdown", outside, true); addEventListener("keydown", keys, true); addEventListener("resize", close);
}

function inspectTable(id, before = null) {
  const t = app.state.table.find((x) => x.id === id);
  if (!t) return;
  const open = t.hp != null && (t.showHp || t.ally);
  // Number changes are reported once, when the card view closes, against the values it opened with.
  before ??= `${t.power ?? "–"}/${t.toughness ?? "–"}, ${t.dmg} damage${open ? `, ${t.hp} HP` : ""}`;
  const change = (fn) => { fn(); renderAll(); saveSoon(); inspectTable(id, before); onSheetClose = report; };
  const report = () => {
    const after = `${t.power ?? "–"}/${t.toughness ?? "–"}, ${t.dmg} damage${open ? `, ${t.hp} HP` : ""}`;
    if (after !== before) event(`Changed ${t.name} (${t.id}) by hand: now ${after} (was ${before}).`);
  };
  const nums = h("div", { class: "track" },
    stepper("Power", t.power ?? "–", () => change(() => { t.power = (t.power ?? 0) - 1; }), () => change(() => { t.power = (t.power ?? 0) + 1; })),
    stepper("Toughness", t.toughness ?? "–", () => change(() => { t.toughness = Math.max(0, (t.toughness ?? 0) - 1); }), () => change(() => { t.toughness = (t.toughness ?? 0) + 1; })),
    stepper("Damage", t.dmg, () => change(() => { t.dmg = Math.max(0, t.dmg - 1); }), () => change(() => { t.dmg++; })),
    open ? stepper("Hit Points", `${t.hp}/${t.maxHp}`, () => change(() => { t.hp = Math.max(0, t.hp - 1); }), () => change(() => { t.hp++; })) : null);
  const row = h("div", { class: "btnrow" },
    act(t.tapped ? "Untap" : "Tap", () => { t.tapped = !t.tapped; event(`${t.tapped ? "Tapped" : "Untapped"} ${t.name} (${t.id}) by hand.`); }),
    act("Remove from play", () => { app.state.table.splice(app.state.table.indexOf(t), 1); event(`Removed ${t.name} (${t.id}) from the table by hand.`); }),
    act(t.ally ? "Move to the story table" : "Move to my Battlefield", () => { t.ally = !t.ally; event(t.ally ? `${t.name} (${t.id}) is under my control: moved it to my Battlefield.` : `${t.name} (${t.id}) is not under my control: moved it back to the story table.`); }),
    act("Close", () => {}));
  openSheet(h("div", { class: "big" }, cardEl(t.name)), h("div", { class: "info" }, cardInfo(t.name), h("div", { class: "note" }, `${t.caption}${t.power != null ? ` · ${t.power}/${t.toughness}, ${t.dmg} damage` : ""}${t.boost ? ` · ${R.cardPower(t)}/${R.cardToughness(t)} with ${R.wornBy(P(), t.id).join(", ")}` : ""}${t.commander ? " · Commander status" : ""}${t.hp != null && !open ? ` · ${R.hpInWords(t)} (the GM keeps the exact HP secret)` : ""}`), h("div", { class: "note" }, "The GM runs these cards, but you can change anything. The GM is told."), nums, row));
}

/** Shows every card in a pile. With shuffle, the cards are listed by name (not deck order) and the pile is shuffled on close. */
function pile(title, names, { shuffle = false, note = "", zone = null } = {}) {
  const list = shuffle ? [...names].sort((a, b) => a.localeCompare(b)) : [...names].reverse(); // newest first for open piles
  const detail = h("div", { class: "info pile-detail" }, h("div", { class: "note" }, `Click a card to read it${zone ? " or move it" : ""}.`));
  const show = (n) => detail.replaceChildren(...[...cardInfo(n), zone ? moveRow(n, zone) : null].filter(Boolean)); // replaceChildren would print a null
  const grid = h("div", { class: "pilegrid" }, list.map((n) => cardEl(n, { onclick: () => show(n) })));
  openSheet(h("div", { class: "info pile-view" },
    h("h3", {}, `${title} · ${names.length}`),
    note ? h("div", { class: "note" }, note) : null,
    names.length ? grid : h("div", { class: "note" }, "Empty."),
    detail,
    h("div", { class: "btnrow" }, h("button", { class: "btn primary", type: "button", onclick: closeSheet }, shuffle ? "Close and shuffle" : "Close"))));
  if (shuffle) onSheetClose = () => {
    R.shuffle(names);
    event(`Looked through my ${title} and shuffled it.`);
    sys(`${title} shuffled.`);
    renderAll(); saveSoon();
  };
}

function editGrimoire() {
  const p = P();
  const big = h("div", { class: "big deck-card" });
  let shown = null;
  const show = (n) => {
    if (!n || n === shown) return;
    shown = n;
    const c = getCard(n), crit = n === p.crit.success ? "Your Critical Success card." : n === p.crit.failure ? "Your Critical Failure card." : null;
    big.replaceChildren(...[
      cardEl(n),
      crit ? h("div", { class: "note" }, crit) : null,
      c ? h("div", { class: "note" }, `Worth ${R.cardValue(c)} in a test. If you narrate it, it adds:`) : null,
      c ? h("div", { class: "aff" }, R.COLORS.map((k) => h("span", { class: `tag ${k}`, style: { "--tc": `var(--m${k})` } }, `${R.COLOR_NAMES[k]} +${R.affinity(c.colors, k)}`))) : null,
    ].filter(Boolean));
  };
  // Listed by name, so the list never gives away the order of the Grimoire.
  const rows = (names, move, label) => names.map((n, i) => ({ n, i })).sort((a, b) => a.n.localeCompare(b.n)).map(({ n, i }) =>
    h("div", { class: "rowline", onmouseenter: () => show(n) },
      h("button", { class: "name", type: "button", title: "Show this card", onfocus: () => show(n), onclick: () => show(n) }, `${n} · ${R.cardValue(getCard(n))}`),
      h("button", { class: "btn", type: "button", "aria-label": `${n}: ${label}`, onclick: () => move(i) }, label)));
  const render = () => {
    const scrolls = [...sheet.querySelectorAll(".pile")].map((x) => x.scrollTop), keep = shown;
    const deck = [...p.grimoire, ...p.hand, ...p.graveyard, ...p.battlefield, ...(p.attached || []), ...p.exile, ...p.fatigueExile];
    const v = R.validateGrimoire(deck, getCard, p.level, p.crit);
    const moveOut = (i) => { const [n] = p.grimoire.splice(i, 1); p.reserve.push(n); event(`Moved [${n}] from my Grimoire to my Reserve.`); render(); };
    const moveIn = (i) => { const [n] = p.reserve.splice(i, 1); p.grimoire.push(n); R.shuffle(p.grimoire); event(`Moved [${n}] from my Reserve into my Grimoire.`); render(); };
    openSheet(big, h("div", { class: "info" },
      h("h3", {}, "Edit Grimoire"),
      h("div", { class: "note" }, "Point at a card's name, or click it, to see the card. Swap cards at a rest. Cards in your hand, Graveyard or on the battlefield count toward the 20 but cannot be moved now."),
      h("div", { class: v.errors.length ? "callout bad" : "callout good", style: { color: "var(--ink)" } }, `${deck.length} cards · mana ${v.total} of ${v.budget} · highest CMC ${v.max} (cap ${v.cap})`, v.errors.length ? h("ul", {}, v.errors.map((e) => h("li", {}, e))) : null),
      h("div", { class: "cols deck-cols" },
        h("div", {}, h("div", { class: "zone-label" }, "In the Grimoire"), h("div", { class: "pile" }, rows(p.grimoire, moveOut, "To Reserve"))),
        h("div", {}, h("div", { class: "zone-label" }, "In the Reserve"), h("div", { class: "pile" }, rows(p.reserve, moveIn, "To Grimoire")))),
      h("div", { class: "btnrow" }, act("Done", () => {}, "btn primary"))));
    sheet.querySelectorAll(".pile").forEach((x, i) => { x.scrollTop = scrolls[i] || 0; });
    show(keep || [...p.grimoire].sort((a, b) => a.localeCompare(b))[0] || p.reserve[0]);
  };
  render();
}

function toggleTap() {
  const p = P();
  p.tapped = !p.tapped;
  event(p.tapped ? "Tapped my Character Card (attacking or acting)." : "Untapped my Character Card.");
}

/** The full character sheet: every number on the Character Card and where it comes from. */
function characterView(_, startMax = null) {
  const p = P();
  // The maximum can be changed right here; the GM is told once, when the sheet closes.
  const before = startMax ?? R.maxHp(p);
  const report = () => { if (R.maxHp(p) !== before) event(`Set my maximum HP to ${R.maxHp(p)} (was ${before}); I now have ${p.hp}.`); };
  const setMax = (n, label) => {
    R.setMaxHp(p, Math.max(1, n)); renderMat(); saveSoon();
    characterView(null, before);
    sheet.querySelector(`[aria-label="${label}"]`)?.focus();
  };
  const maxStep = (label, sym, d) => h("button", { class: "step", type: "button", "aria-label": label, onclick: () => setMax(R.maxHp(p) + d, label) }, sym);
  R.refreshBoost(p, getCard);
  const info = R.levelInfo(p.level);
  const deck = [...p.grimoire, ...p.hand, ...p.graveyard, ...p.battlefield, ...p.attached, ...p.exile, ...p.fatigueExile];
  const mana = deck.reduce((sum, n) => sum + R.cardValue(getCard(n)), 0);
  const gear = p.attached.map((n) => ({ n, c: getCard(n), b: R.attachmentBoost([n], getCard, p) }));
  const sum = (key, total) => {
    const parts = [`${p[key]} base`, ...gear.filter((g) => g.b[key]).map((g) => `${sign(g.b[key])} ${g.n}`)];
    if (p.bonus?.[key]) parts.push(`${sign(p.bonus[key])} other effects`);
    return h("span", {}, h("b", {}, total), parts.length > 1 ? ` = ${parts.join(" ")}` : "");
  };
  const pips = (list, spent = []) => list.length ? h("span", { class: "pool" }, list.map((m, i) => h("span", { class: spent[i] ? "spent" : "" }, h("span", { class: `pip pip-${m}` }, m)))) : "none";
  const row = (label, value) => [h("dt", {}, label), h("dd", {}, value)];
  const section = (title, ...kids) => [h("div", { class: "zone-label" }, title), ...kids];
  const status = [p.down ? `knocked out (${app.state.combat ? `recast for ${R.recastCost(p)}` : `${R.standUpMinutes(p)} minutes to stand up`})` : "standing", p.tapped ? "tapped" : "untapped", p.falls ? `Commander Tax {${2 * p.falls}} until you rest` : null].filter(Boolean).join(", ");
  openSheet(h("div", { class: "big" }, cardEl(p.art || "", { living: p })),
    h("div", { class: "info" },
      h("h3", {}, p.name),
      h("div", {}, `Level ${p.level} Character Card · `, costPips(p.cost)),
      h("dl", { class: "stats" },
        row("Power", sum("power", R.powerOf(p))),
        row("Toughness", sum("toughness", R.toughnessOf(p))),
        row("Toughness damage", `${p.dmg} of ${R.toughnessOf(p)}`),
        row("Hit Points", h("span", { class: "maxhp" }, `${p.hp} of`, maxStep("Maximum Hit Points down", "−", -1), h("b", {}, R.maxHp(p)), maxStep("Maximum Hit Points up", "+", 1))),
        row("Status", status),
        row("Keywords", p.keywords.join(", ") || "none"),
        row("Innate mana", pips(p.innate, p.spent)),
        row("Extra mana", pips(p.bank)),
        row("Treasure", p.treasure)),
      section("Attached to you",
        ...(gear.length ? gear.map(({ n, c, b }, i) => h("div", { class: "gear" },
          h("button", { class: "btn small", type: "button", onclick: () => { report(); inspect(n, "attached", i); } }, n),
          h("div", { class: "oracle" }, c?.text || "No rules text."),
          b.unsure.length ? h("div", { class: "note" }, "Part of this bonus depends on the situation, so it is not in the numbers above. Add it with Edit character.") : null))
          : [h("div", { class: "note" }, "Nothing yet. Drag an Equipment or Aura onto your card.")])),
      section("Grimoire", h("dl", { class: "stats" },
        row("Mana Budget", `${mana} of ${info.budget}`),
        row("Highest CMC allowed", info.cap),
        row("Critical Success", p.crit.success),
        row("Critical Failure", p.crit.failure))),
      h("div", { class: "btnrow" },
        act(p.tapped ? "Untap" : "Tap", toggleTap, "btn primary"),
        h("button", { class: "btn", type: "button", onclick: () => { report(); editCharacter(); } }, "Edit character"),
        act("Close", () => {}))));
  onSheetClose = report;
}

function editCharacter() {
  const p = P();
  const f = {
    level: h("select", {}, [1, 2, 3, 4, 5, 6, 7, 8].map((l) => h("option", { value: l, selected: l === p.level }, `Level ${l}`))),
    cost: h("input", { value: p.cost }),
    power: h("input", { type: "number", value: p.power }),
    toughness: h("input", { type: "number", value: p.toughness }),
    maxHp: h("input", { type: "number", min: 1, value: R.maxHp(p) }),
    keywords: h("input", { value: p.keywords.join(", ") }),
    art: h("input", { value: p.art }),
    bonusPower: h("input", { type: "number", value: p.bonus?.power || 0 }),
    bonusToughness: h("input", { type: "number", value: p.bonus?.toughness || 0 }),
  };
  const err = h("div");
  const save = h("button", { class: "btn primary", type: "button" }, "Save");
  save.addEventListener("click", async () => {
    const ch = { name: p.name, level: Number(f.level.value), cost: f.cost.value.trim(), power: f.power.value, toughness: f.toughness.value, maxHp: f.maxHp.value, keywords: f.keywords.value.split(",").map((s) => s.trim()).filter(Boolean) };
    const errors = R.validateCharacter(ch);
    let art = f.art.value.trim();
    if (art) { const c = await resolveCard(art); if (!c) errors.push(`No card named "${art}".`); else art = c.name; }
    if (errors.length) { err.replaceChildren(h("ul", {}, errors.map((e) => h("li", {}, e)))); return; }
    const cost = R.parseCost(ch.cost);
    const changed = ch.level !== p.level;
    if (Number(ch.maxHp) !== R.maxHp(p)) { R.setMaxHp(p, Number(ch.maxHp)); event(`Set my maximum HP to ${p.maxHp}; I now have ${p.hp}.`); }
    Object.assign(p, { level: ch.level, cost: ch.cost, colors: cost.colors, innate: cost.innate, spent: cost.innate.map(() => false), power: Number(ch.power), toughness: Number(ch.toughness), keywords: ch.keywords, art });
    const bonus = { power: Math.trunc(Number(f.bonusPower.value)) || 0, toughness: Math.trunc(Number(f.bonusToughness.value)) || 0 };
    if (bonus.power !== (p.bonus?.power || 0) || bonus.toughness !== (p.bonus?.toughness || 0)) event(`Set my Power/Toughness bonus to ${sign(bonus.power)}/${sign(bonus.toughness)} by hand.`);
    p.bonus = bonus;
    event(changed ? `Leveled up: now Level ${p.level}, cost ${p.cost}, ${p.power}/${p.toughness}, ${p.keywords.join(", ")}.` : `Updated my Character Card: cost ${p.cost}, ${p.power}/${p.toughness}, ${p.keywords.join(", ")}.`);
    closeSheet(); renderAll(); saveSoon();
  });
  const lab = (t, el) => h("label", { class: "field" }, t, el);
  openSheet(h("div", { class: "info" }, h("h3", {}, p.name),
    h("div", { class: "note" }, "Change these when the GM gives you a level, or to fix a mistake."),
    lab("Level", f.level), lab("Mana cost", f.cost), lab("Power", f.power), lab("Toughness", f.toughness), lab("Maximum Hit Points", f.maxHp), lab("Keywords (comma separated)", f.keywords), lab("Art card", f.art),
    h("div", { class: "note" }, `Base Power/Toughness, without attachments. Now shown: ${R.powerOf(p)}/${R.toughnessOf(p)}${p.boost?.unsure?.length ? `. Not counted automatically: ${p.boost.unsure.join(", ")}; use the bonus below` : ""}.`),
    lab("Power bonus (pump, curse, anything else)", f.bonusPower), lab("Toughness bonus", f.bonusToughness),
    err, h("div", { class: "btnrow" }, save, act("Cancel", () => {}))));
}

$("memChip").addEventListener("click", async () => {
  const body = h("div", { class: "info" }, h("h3", {}, "Campaign memory"),
    h("div", { class: "note" }, app.state.sources && Object.keys(app.state.sources).length ? "Your linked Google Docs are read again at the start of each session. Paste the GM's new notes at the end of each doc; notes you have not pasted yet are kept here and still reach the GM." : "Stored in this browser. The GM read them when the session started."));
  for (const [k, title] of Object.entries(DOCS)) {
    const src = app.state.sources?.[k];
    if (src) {
      const notes = app.state.unsynced?.[k] || [];
      const text = notes.map((n) => `${n.heading}\n\n${n.text}`).join("\n\n");
      const copy = h("button", { class: "btn primary", type: "button", disabled: !notes.length }, "Copy new notes");
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(text); copy.textContent = "Copied. Paste at the end of your doc"; } catch { copy.textContent = "Select the text above and copy it"; }
      });
      const done = h("button", { class: "btn", type: "button", disabled: !notes.length, onclick: () => {
        app.state.unsynced[k] = [];
        renderMemChip(); saveSoon(); closeSheet();
      } }, "I pasted them");
      body.append(h("div", { class: "zone-label" }, `Your ${title}`),
        notes.length ? h("div", { class: "oracle" }, text) : h("div", { class: "note" }, "No new notes. Your doc is up to date."),
        h("div", { class: "btnrow" }, copy, done, h("a", { class: "btn", href: src, target: "_blank", rel: "noopener noreferrer" }, "Open your doc")));
      continue;
    }
    let text = "";
    try { text = await app.store.readDoc(app.id, k, app.state); } catch (e) { text = e.message; }
    body.append(h("div", { class: "zone-label" }, title), h("div", { class: "oracle" }, text || "(empty)"));
  }
  const backup = h("button", { class: "btn", type: "button" }, "Download backup");
  backup.addEventListener("click", async () => {
    try { await downloadBackup(app.id, app.state.campaign.name, app.state); backup.textContent = "Backup downloaded"; } catch (e) { backup.textContent = `Could not make the backup: ${e.message}`; }
  });
  body.append(h("div", { class: "zone-label" }, "Backup"),
    h("div", { class: "note" }, "One file with everything: the story, your character, cards, table and memory. Restore it from the campaigns screen, in this browser or another one."),
    h("div", { class: "btnrow" }, backup, act("Close", () => {})));
  openSheet(body);
});

$("settingsChip").addEventListener("click", () => {
  const model = h("select", {}, MODELS.map((m) => h("option", { value: m.id, selected: m.id === settings.model }, m.label)));
  const effort = h("select", {}, ["low", "medium", "high"].map((v) => h("option", { value: v, selected: v === settings.effort }, v)));
  const key = h("input", { type: "password", value: apiKey(), autocomplete: "off" });
  const remember = h("input", { type: "checkbox", checked: !!localStorage.getItem("tgs.key") });
  const save = h("button", { class: "btn primary", type: "button", onclick: () => {
    setKey(key.value.trim(), remember.checked);
    settings.model = model.value; settings.effort = effort.value; saveSettings();
    // Never replace the GM here: it may be mid-reply or waiting on a test.
    app.gm.configure({ apiKey: apiKey(), model: settings.model, effort: settings.effort });
    $("gmModel").textContent = MODELS.find((m) => m.id === settings.model)?.label.split(" (")[0];
    closeSheet();
  } }, "Save");
  const leave = h("button", { class: "btn danger", type: "button", disabled: app.busy, onclick: async () => { await saveNow(); closeSheet(); app.state = null; viewCampaigns(); } }, "Leave campaign");
  const lab = (t, el) => h("label", { class: "field" }, t, el);
  openSheet(h("div", { class: "info" }, h("h3", {}, "Settings"),
    lab("Claude API key", key), h("label", { class: "field" }, h("span", {}, remember, " Remember on this device")),
    lab("Model", model), lab("Effort", effort),
    h("div", { class: "btnrow" }, save, leave, act("Cancel", () => {}))));
});

/* ---------- saving ---------- */

let saveTimer = null, saving = false;
function setSave(kind, text) {
  const chip = $("saveChip");
  const dot = { saved: "on", pending: "busy", error: "off" }[kind];
  chip.className = "chip" + (kind === "error" ? " warn" : "");
  chip.replaceChildren(h("span", { class: `dot ${dot}` }), text || { saved: `Saved · ${app.store?.label}`, pending: "Saving…", error: "Not saved" }[kind]);
  chip.onclick = kind === "error" ? () => saveNow() : null; // click to try again
  chip.style.cursor = kind === "error" ? "pointer" : "";
}
function saveSoon() { if (!app.state) return; clearTimeout(saveTimer); setSave("pending"); saveTimer = setTimeout(saveNow, 1500); }
async function saveNow() {
  clearTimeout(saveTimer);
  if (!app.state || saving) { if (saving) saveTimer = setTimeout(saveNow, 800); return; }
  saving = true;
  try {
    await app.store.saveState(app.id, app.state);
    while (app.state.memoryQueue.length) {
      const m = app.state.memoryQueue[0];
      await app.store.writeDoc(app.id, m.doc, m.mode, m.text, m.heading, app.state);
      app.state.memoryQueue.shift();
    }
    setSave("saved");
  } catch (e) {
    setSave("error", `Not saved: ${e.message}`);
  } finally {
    saving = false;
  }
}
window.addEventListener("beforeunload", () => { if (app.state && app.store) app.store.saveState(app.id, app.state); });

function renderAll() { if (!app.state) return; renderCast(); renderTray(); renderMat(); renderOptions(); renderQueued(); renderThinking(); }

/* ---------- start ---------- */
viewConnect();
