// Scryfall card lookups. Requests are spaced out (Scryfall asks for at most ~10 per second)
// and results are cached in localStorage, so a card is fetched once per browser.

const API = "https://api.scryfall.com";
const CACHE_KEY = "tgs.cards.v1";
const cache = new Map();
try {
  for (const [k, v] of JSON.parse(localStorage.getItem(CACHE_KEY) || "[]")) cache.set(k, v);
} catch { /* a broken cache is simply rebuilt */ }

let last = 0;
async function polite(url, init) {
  const wait = Math.max(0, last + 110 - Date.now());
  last = Date.now() + wait;
  if (wait) await new Promise((r) => setTimeout(r, wait));
  const res = await fetch(url, { ...init, headers: { Accept: "application/json", ...(init?.headers || {}) } });
  return res;
}

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify([...cache].slice(-1500))); } catch { /* storage full: keep in memory only */ }
  }, 500);
}

function key(name) { return String(name).trim().toLowerCase(); }

export function normalize(c) {
  const face = c.card_faces?.[0];
  const type = face?.type_line || c.type_line || "";
  const land = /\bLand\b/.test(type);
  const colors = land
    ? (c.produced_mana || []).filter((m) => "WUBRG".includes(m))
    : (c.colors ?? face?.colors ?? []);
  const power = face?.power ?? c.power;
  const toughness = face?.toughness ?? c.toughness;
  return {
    name: c.name,
    cmc: c.cmc ?? 0,
    colors,
    land,
    basic: /\bBasic\b/.test(c.type_line || ""),
    equipment: /\bEquipment\b/.test(type),
    creature: /\bCreature\b/.test(type),
    type,
    cost: face?.mana_cost ?? c.mana_cost ?? "",
    pt: power != null ? `${power}/${toughness}` : "",
    image: (c.image_uris || face?.image_uris)?.normal || "",
    text: (face?.oracle_text ?? c.oracle_text ?? "").slice(0, 700),
    url: c.scryfall_uri || "",
  };
}

function remember(card, ...aliases) {
  cache.set(key(card.name), card);
  const front = card.name.split(" // ")[0];
  cache.set(key(front), card);
  for (const a of aliases) cache.set(key(a), card);
  persist();
  return card;
}

export function cached(name) {
  return name ? cache.get(key(name)) || null : null;
}

/** Fuzzy lookup of one card name. Returns null when Scryfall knows no such card. */
export async function lookup(name) {
  const hit = cached(name);
  if (hit) return hit;
  const res = await polite(`${API}/cards/named?fuzzy=${encodeURIComponent(name)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Scryfall answered ${res.status} for "${name}"`);
  return remember(normalize(await res.json()), name);
}

/** Looks up many names (75 per request), then fuzzy-matches the misses. Returns {found: Map(input → card), missing: [input]} */
export async function lookupMany(names) {
  const found = new Map();
  const todo = [];
  for (const n of new Set(names.map((s) => s.trim()).filter(Boolean))) {
    const hit = cached(n);
    if (hit) found.set(n, hit); else todo.push(n);
  }
  for (let i = 0; i < todo.length; i += 75) {
    const batch = todo.slice(i, i + 75);
    const res = await polite(`${API}/cards/collection`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifiers: batch.map((name) => ({ name })) }),
    });
    if (!res.ok) throw new Error(`Scryfall answered ${res.status}`);
    const body = await res.json();
    for (const c of body.data || []) {
      const card = normalize(c);
      const input = batch.find((n) => key(n) === key(c.name) || key(n) === key(c.name.split(" // ")[0]));
      remember(card, ...(input ? [input] : []));
      if (input) found.set(input, card);
    }
  }
  const missing = [];
  for (const n of todo) {
    if (found.has(n)) continue;
    const card = await lookup(n);
    if (card) found.set(n, card); else missing.push(n);
  }
  return { found, missing };
}

export async function autocomplete(q) {
  if (!q || q.trim().length < 2) return [];
  const res = await polite(`${API}/cards/autocomplete?q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  return (await res.json()).data || [];
}
