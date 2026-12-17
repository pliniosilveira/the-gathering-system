// Campaign storage in this browser's localStorage: the table state plus three memory docs the GM reads and
// writes. Also reads Google Docs shared by link, which needs no Google account or key.

export const DOCS = {
  campaign_log: "Campaign log",
  world_state: "World state",
  characters: "Characters",
};

export function mergeDoc(existing, mode, text, heading) {
  if (mode === "replace") return text.trim();
  const entry = (heading ? `## ${heading}\n\n` : "") + text.trim();
  return existing.trim() ? `${existing.trim()}\n\n${entry}` : entry;
}

/* ---------------- Local ---------------- */

export class LocalStore {
  label = "This browser";
  _all() { try { return JSON.parse(localStorage.getItem("tgs.local.campaigns") || "{}"); } catch { return {}; } }
  _put(all) {
    try { localStorage.setItem("tgs.local.campaigns", JSON.stringify(all)); } catch (e) {
      throw e.name === "QuotaExceededError" ? new Error("this browser's storage for the game is full") : e;
    }
  }
  async listCampaigns() {
    return Object.entries(this._all()).map(([id, c]) => ({ id, name: c.name, modified: c.modified }))
      .sort((a, b) => (b.modified || "").localeCompare(a.modified || ""));
  }
  async createCampaign(name, state, docs) {
    const all = this._all();
    const id = "local-" + Date.now().toString(36);
    all[id] = { name, modified: new Date().toISOString(), state, docs: { ...docs } };
    this._put(all);
    return { id, docLinks: {} };
  }
  async loadState(id) { return this._all()[id]?.state || null; }
  async saveState(id, state) {
    const all = this._all();
    if (!all[id]) return;
    all[id].state = state;
    all[id].modified = new Date().toISOString();
    this._put(all);
  }
  async readDoc(id, docKey) { return this._all()[id]?.docs?.[docKey] || ""; }
  async writeDoc(id, docKey, mode, text, heading) {
    const all = this._all();
    const before = all[id].docs[docKey] || "";
    all[id].docs[docKey] = mergeDoc(before, mode, text, heading);
    this._put(all);
  }
  async deleteCampaign(id) { const all = this._all(); delete all[id]; this._put(all); }
}

/* ---------------- backup files ---------------- */

const BACKUP_APP = "the-gathering-system";
const BACKUP_FORMAT = 1;

/** A whole campaign as the text of a backup file. The Claude key is stored apart from campaigns, so it is never included. */
export function makeBackup(name, state, docs) {
  return JSON.stringify({ app: BACKUP_APP, format: BACKUP_FORMAT, exported: new Date().toISOString(), name, state, docs });
}

export function backupFileName(name, date) {
  const slug = String(name).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "campaign";
  return `${slug}-backup-${date}.json`;
}

/** Reads a backup file's text into {name, state, docs}. Throws a plain-language Error when the file cannot be used. */
export function readBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { b = null; }
  if (b?.app !== BACKUP_APP) throw new Error("This is not a campaign backup. Choose a .json file made with “Download backup”.");
  if (!(b.format <= BACKUP_FORMAT)) throw new Error("This backup was made by a newer version of the game. Reload the page and try again.");
  const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  const s = b.state, p = s?.player;
  const ok = typeof b.name === "string" && b.name.trim() && isObj(s) && isObj(p) && isObj(s.cards) && isObj(p.crit)
    && typeof s.campaign?.name === "string" && Array.isArray(s.table) && Array.isArray(s.log)
    && ["name", "cost"].every((k) => typeof p[k] === "string")
    && ["level", "hp", "dmg", "power", "toughness"].every((k) => Number.isFinite(p[k]))
    && ["grimoire", "hand", "graveyard", "battlefield", "exile", "fatigueExile", "reserve", "innate", "spent", "bank", "keywords"].every((k) => Array.isArray(p[k]))
    && (s.chat == null || Array.isArray(s.chat.messages));
  if (!ok) throw new Error("This backup is damaged or incomplete, so it was not restored.");
  // A backup may come from someone else: keep only card links that lead to Scryfall.
  for (const c of Object.values(s.cards)) if (c?.url && !/^https:\/\/scryfall\.com\//.test(c.url)) delete c.url;
  const docs = Object.fromEntries(Object.keys(DOCS).map((k) => [k, typeof b.docs?.[k] === "string" ? b.docs[k] : ""]));
  return { name: b.name.trim(), state: s, docs };
}

/** The name itself, or "name (restored)", "name (restored 2)"… when it is taken. */
export function freeName(name, taken) {
  let out = name;
  for (let i = 1; taken.includes(out); i++) out = `${name} (restored${i > 1 ? ` ${i}` : ""})`;
  return out;
}

/* ---------------- public Google Docs (read only, no sign-in) ---------------- */

export function publicDocId(url) {
  return /docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/.exec(url || "")?.[1] || null;
}

/** Reads a Google Doc shared as "Anyone with the link" as plain text. Google sends CORS headers for this export. */
export async function fetchPublicDoc(url) {
  const id = publicDocId(url);
  if (!id) throw new Error("That is not a Google Docs link. It should look like docs.google.com/document/d/…");
  const notShared = "Google did not let the page read this doc. In Google Docs, click Share → General access → “Anyone with the link”, then try again.";
  let res;
  try {
    res = await fetch(`https://docs.google.com/document/d/${id}/export?format=txt`, { credentials: "omit", cache: "no-store" });
  } catch {
    throw new Error(notShared); // a private doc redirects to a sign-in page without CORS headers, which fails here
  }
  if (!res.ok) throw new Error(res.status === 404 ? "Google says this doc does not exist. Check the link." : notShared);
  const text = (await res.text()).replace(/^﻿/, "").replace(/\r\n/g, "\n");
  if (/^\s*<!DOCTYPE html/i.test(text)) throw new Error(notShared);
  return text;
}
