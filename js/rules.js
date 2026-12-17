// Pure game rules (rulebook v4.7). No DOM, no network: the browser app and the Node tests share it.
// Cards are referenced by name; `getCard(name)` returns {name, cmc, colors, land, basic, equipment, type}.

export const COLORS = ["W", "U", "B", "R", "G"];
export const COLOR_NAMES = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
export const ALLIES = { W: ["G", "U"], U: ["W", "B"], B: ["U", "R"], R: ["B", "G"], G: ["R", "W"] };
// What each color tests (rulebook section 2, shortened).
export const DOMAINS = {
  W: "order, diplomacy, defense, healing, courage and reading people",
  U: "knowledge, investigation, stealth, mechanisms and deception",
  B: "ambition, intimidation, crime, poisons and the occult",
  R: "impulse, agility, acrobatics, passion and breaking things",
  G: "strength, nature, survival, instinct and sensing danger",
};
/** Maximum Hit Points are chosen for each character. New ones start from this suggestion. */
export const SUGGESTED_HP = 10;
/** Characters saved before maximum HP was a choice had 20. */
export const maxHp = (p) => p.maxHp || 20;
export const CLASSIC_CRITS = { success: "Sol Ring", failure: "Wastes" };

/** The Used Card's color bonus. A card of only the test color is the specialist; more colors trade a point for range. */
export function affinity(colors, testColor) {
  if (!colors || colors.length === 0) return 1;
  if (colors.includes(testColor)) return colors.length === 1 ? 4 : 3;
  return ALLIES[testColor].filter((ally) => colors.includes(ally)).length;
}

export function cardValue(card) {
  if (!card) return 0;
  return Math.max(0, Math.floor(card.cmc || 0));
}

export function levelInfo(level) {
  return {
    innate: level,
    keywords: 1 + Math.floor((level - 1) / 2),
    budget: 35 + 5 * level,
    cap: level + 3,
  };
}

const DC_TABLE = [
  { upTo: 2, tier: "Beginner", dcs: [5, 7, 8, 9, 11] },
  { upTo: 4, tier: "Veteran", dcs: [6, 8, 9, 11, 13] },
  { upTo: 6, tier: "Champion", dcs: [7, 9, 11, 13, 15] },
  { upTo: 8, tier: "Legendary", dcs: [8, 10, 12, 14, 16] },
];
export const DC_LABELS = ["Easy", "Medium", "Challenging", "Hard", "Epic"];
export function dcRow(level) {
  return DC_TABLE.find((row) => level <= row.upTo) || DC_TABLE[DC_TABLE.length - 1];
}

/** "{1}{R}{G}" → {symbols:["1","R","G"], cmc:3, colors:["R","G"], innate:["C","R","G"]} */
export function parseCost(cost) {
  const symbols = [...String(cost || "").matchAll(/\{([^}]+)\}/g)].map((m) => m[1].toUpperCase());
  let cmc = 0;
  const colors = [];
  const innate = [];
  for (const s of symbols) {
    if (/^\d+$/.test(s)) {
      cmc += Number(s);
      for (let i = 0; i < Number(s); i++) innate.push("C");
    } else if (COLORS.includes(s)) {
      cmc += 1;
      innate.push(s);
      if (!colors.includes(s)) colors.push(s);
    } else {
      return { symbols, cmc: NaN, colors, innate, error: `Unknown mana symbol {${s}}` };
    }
  }
  return { symbols, cmc, colors, innate };
}

export function validateCharacter(ch) {
  const errors = [];
  const level = Number(ch.level);
  if (!ch.name || !ch.name.trim()) errors.push("Give your character a name.");
  if (!(level >= 1 && level <= 8)) errors.push("Level must be between 1 and 8.");
  const cost = parseCost(ch.cost);
  if (cost.error) errors.push(cost.error);
  else if (cost.cmc !== level) errors.push(`Your mana cost must add up to your level (${level}); ${ch.cost || "it"} adds up to ${cost.cmc}.`);
  else if (cost.colors.length === 0) errors.push("Your mana cost needs at least one colored symbol, such as {R}.");
  const info = levelInfo(level || 1);
  const p = Number(ch.power), t = Number(ch.toughness);
  if (!(p >= 0 && t >= 1)) errors.push("Power must be 0 or more and Toughness at least 1.");
  if (ch.maxHp != null && !(Number.isInteger(Number(ch.maxHp)) && Number(ch.maxHp) >= 1)) errors.push("Maximum Hit Points must be a whole number, 1 or more.");
  const keywords = (ch.keywords || []).filter(Boolean);
  if (keywords.length > info.keywords) errors.push(`At Level ${level} you may have ${info.keywords} keyword(s), not ${keywords.length}.`);
  return errors;
}

/** Checks a 20-card Grimoire against the level. `names` may repeat only for basic lands. */
export function validateGrimoire(names, getCard, level, crit) {
  const errors = [];
  const info = levelInfo(level);
  const missing = names.filter((n) => !getCard(n));
  if (missing.length) errors.push(`Unknown card(s): ${missing.join(", ")}.`);
  if (names.length !== 20) errors.push(`A Grimoire has exactly 20 cards (now ${names.length}).`);
  const seen = new Map();
  for (const n of names) {
    const card = getCard(n);
    if (card && card.basic) continue;
    seen.set(n, (seen.get(n) || 0) + 1);
  }
  const dupes = [...seen].filter(([, k]) => k > 1).map(([n]) => n);
  if (dupes.length) errors.push(`Only one copy of each card, except basic lands: ${dupes.join(", ")}.`);
  let total = 0, max = 0, over = [];
  for (const n of names) {
    const v = cardValue(getCard(n));
    total += v;
    max = Math.max(max, v);
    if (v > info.cap) over.push(n);
  }
  if (total > info.budget) errors.push(`Mana Budget: your cards add up to ${total}, the limit at Level ${level} is ${info.budget}.`);
  if (over.length) errors.push(`Card Cap: no card may cost more than ${info.cap} at Level ${level} (${[...new Set(over)].join(", ")}).`);
  if (crit) {
    if (!crit.success || !names.includes(crit.success)) errors.push(`Your Critical Success card (${crit.success || "none"}) must be in the Grimoire.`);
    if (!crit.failure || !names.includes(crit.failure)) errors.push(`Your Critical Failure card (${crit.failure || "none"}) must be in the Grimoire.`);
    if (crit.success && crit.success === crit.failure) errors.push("The two critical cards must be different.");
  }
  return { total, max, budget: info.budget, cap: info.cap, errors };
}

export function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/* ---------------- player state ---------------- */

export function newPlayer(ch, grimoire, reserve, crit) {
  const cost = parseCost(ch.cost);
  return {
    name: ch.name.trim(),
    level: Number(ch.level),
    cost: ch.cost,
    colors: cost.colors,
    innate: cost.innate,
    power: Number(ch.power),
    toughness: Number(ch.toughness),
    keywords: (ch.keywords || []).filter(Boolean),
    art: ch.art || "",
    maxHp: Number(ch.maxHp) || SUGGESTED_HP,
    hp: Number(ch.maxHp) || SUGGESTED_HP,
    dmg: 0,
    down: false,
    falls: 0,
    tapped: false,
    treasure: 0,
    spent: cost.innate.map(() => false),
    bank: [],
    crit: { ...crit },
    grimoire: [...grimoire],
    hand: [],
    graveyard: [],
    battlefield: [],
    attached: [],
    exile: [],
    fatigueExile: [],
    reserve: [...reserve],
    critDrawnInCombat: false,
  };
}

/** Draws one card. Returns {card, exhaustion} — card is null when the Grimoire is empty (2 HP lost). */
export function drawCard(p, { combat = false, rng = Math.random } = {}) {
  if (p.grimoire.length === 0) {
    p.hp = Math.max(0, p.hp - 2);
    return { card: null, exhaustion: 2 };
  }
  let card = p.grimoire.shift();
  let redrawn = false;
  if (card === p.crit.failure) {
    if (!combat) {
      // The Critical Failure card cannot hide outside combat.
      p.grimoire.push(card);
      shuffle(p.grimoire, rng);
      redrawn = true;
      if (p.grimoire.length === 1) return { card: null, exhaustion: 0, redrawn };
      card = p.grimoire.shift();
      if (card === p.crit.failure) { p.grimoire.push(card); card = p.grimoire.shift(); }
    } else {
      p.critDrawnInCombat = true;
    }
  }
  p.hand.push(card);
  return { card, exhaustion: 0, redrawn };
}

export function startingHand(p, rng = Math.random) {
  shuffle(p.grimoire, rng);
  for (let i = 0; i < 3; i++) drawCard(p, { rng });
}

/* ---------------- Destiny Test ---------------- */

function isCrit(p, name) {
  if (name === p.crit.success) return "success";
  if (name === p.crit.failure) return "failure";
  return null;
}

function reveal(p, test) {
  if (p.grimoire.length === 0) {
    p.hp = Math.max(0, p.hp - 2);
    test.exhaustion += 2;
    return null;
  }
  return p.grimoire.shift();
}

/**
 * Reveals the cards for a test. mode: "normal" | "advantage" | "disadvantage".
 * Returns a test object; when test.stage === "return" the player must call returnCard().
 */
export function beginTest(p, { color, dc, mode = "normal", reason = "" }, getCard) {
  const test = { color, dc, mode, reason, revealed: [], final: [], used: 0, effort: false, locked: null, returned: null, exhaustion: 0, stage: "choose" };
  const first = reveal(p, test);
  test.revealed.push(first);
  const crit = first && isCrit(p, first);
  if (crit) {
    test.locked = crit;
    test.final = [first];
    test.stage = "locked";
    return test;
  }
  const extra = mode === "normal" ? 1 : 2;
  for (let i = 0; i < extra; i++) test.revealed.push(reveal(p, test));
  if (mode === "normal") {
    test.final = [...test.revealed];
  } else if (mode === "advantage") {
    test.stage = "return";
  } else {
    returnCard(p, test, disadvantageReturn(p, test, getCard));
  }
  return test;
}

/** Index of the card Disadvantage sends back: a Critical Success in 2nd/3rd, else the highest CMC (last one on a tie). */
export function disadvantageReturn(p, test, getCard) {
  const critIdx = test.revealed.findIndex((n, i) => i > 0 && n && n === p.crit.success);
  if (critIdx > 0) return critIdx;
  let best = 0, bestVal = -1;
  test.revealed.forEach((n, i) => {
    const v = n ? cardValue(getCard(n)) : -1;
    if (v >= bestVal) { best = i; bestVal = v; }
  });
  return best;
}

export function returnCard(p, test, idx) {
  const name = test.revealed[idx];
  if (name) p.grimoire.push(name);
  test.returned = idx;
  test.final = test.revealed.filter((_, i) => i !== idx);
  test.stage = "choose";
}

export function evaluateTest(p, test, getCard) {
  if (test.locked) {
    return { outcome: test.locked === "success" ? "critical_success" : "critical_failure", total: null, used: test.final[0] };
  }
  const usedName = test.final[test.used];
  const crit = usedName && isCrit(p, usedName);
  if (crit === "success") return { outcome: "critical_success", total: null, used: usedName };
  if (crit === "failure") return { outcome: "critical_failure", total: null, used: usedName };
  const values = test.final.map((n) => (n ? cardValue(getCard(n)) : 0));
  const bonus = usedName ? affinity(getCard(usedName).colors, test.color) : 0;
  const adjust = test.adjust || 0;
  const total = values.reduce((a, b) => a + b, 0) + bonus + (test.effort ? 1 : 0) + adjust;
  return { outcome: total >= test.dc ? "success" : "failure", total, values, bonus, adjust, used: usedName, margin: total - test.dc };
}

/** The player's own change to the total, trusted as at a real table. Criticals ignore it. */
export const MAX_ADJUST = 10;
export function setAdjust(test, n) {
  test.adjust = Math.max(-MAX_ADJUST, Math.min(MAX_ADJUST, Math.trunc(n) || 0));
  return test.adjust;
}

export function canEffort(p, test, getCard) {
  if (test.locked || test.final.length < 2 || test.final.some((n) => !n)) return false;
  const r = evaluateTest(p, { ...test, effort: false }, getCard);
  return r.outcome === "success" || r.outcome === "failure";
}

/** Moves the cards, shuffles, and returns a summary for the GM. */
export function finishTest(p, test, getCard, rng = Math.random) {
  const result = evaluateTest(p, test, getCard);
  test.final.forEach((name, i) => {
    if (!name) return;
    if (i === test.used || (test.effort && !test.locked)) p.graveyard.push(name);
    else p.grimoire.push(name);
  });
  shuffle(p.grimoire, rng);
  test.stage = "done";
  return {
    color: COLOR_NAMES[test.color],
    dc: test.dc,
    mode: test.mode,
    outcome: result.outcome,
    total: result.total,
    margin: result.margin ?? null,
    revealed: test.revealed.map((n) => n || "(empty Grimoire)"),
    used_card: result.used || null,
    effort: test.effort,
    ...(result.adjust ? { player_adjustment: result.adjust, adjustment_reason: test.adjustReason?.trim() || null } : {}),
    first_card_lock: !!test.locked,
    exhaustion_damage: test.exhaustion,
    grimoire_left: p.grimoire.length,
  };
}

/* ---------------- damage, rests, combat ---------------- */

/** Body and Soul: damage goes to Toughness first; the blow that empties it knocks out and spills the excess to HP. */
/** Colors among the permanents the player controls: the Character Card, attachments and non-land cards on the battlefield. */
export function colorsInPlay(p, getCard) {
  const set = new Set(p.colors || []);
  for (const n of [...(p.attached || []), ...(p.battlefield || [])]) {
    const c = getCard(n);
    if (c && !c.land) for (const k of c.colors || []) set.add(k);
  }
  return set.size;
}

/**
 * Power/Toughness bonuses printed on attached cards ("Equipped creature gets +2/+0").
 * "For each color among permanents you control" is counted when the player is given; other
 * conditional bonuses ("for each artifact", "as long as") are left to the GM and listed in `unsure`.
 */
export function attachmentBoost(names, getCard, p = null) {
  const out = { power: 0, toughness: 0, unsure: [] };
  for (const n of names || []) {
    const text = getCard(n)?.text || "";
    for (const m of text.matchAll(/(?:equipped|enchanted) creature gets ([+-]\d+)\/([+-]\d+)([^.\n]*)/gi)) {
      if (p && /^\s*for each color among permanents you control\s*$/i.test(m[3])) {
        const k = colorsInPlay(p, getCard);
        out.power += Number(m[1]) * k;
        out.toughness += Number(m[2]) * k;
        continue;
      }
      if (/for each|as long as|where X|if /i.test(m[3])) { out.unsure.push(n); continue; }
      out.power += Number(m[1]);
      out.toughness += Number(m[2]);
    }
  }
  return out;
}

/** Recomputes the cached boost; call after attachments change. */
export function refreshBoost(p, getCard) {
  p.boost = attachmentBoost(p.attached, getCard, p);
  return p.boost;
}

/* Equipment and Auras on the player's other creatures. The card stays in p.battlefield, so rests, the end of combat and
   backups treat it like any permanent; p.worn only records who has it: {name, on}. `on` is a table card's id or cardHost(name). */
export const cardHost = (name) => `card:${name}`;
export const wornBy = (p, on) => (p.worn || []).filter((w) => w.on === on).map((w) => w.name);
export const hostOf = (p, name) => (p.worn || []).find((w) => w.name === name)?.on || null;
export function unequip(p, name) { p.worn = (p.worn || []).filter((w) => w.name !== name); }

/** Puts a card from any of the player's zones on a creature. Returns true when the card was found. */
export function equipTo(p, name, from, on) {
  if (on === cardHost(name)) return false;
  if (from === "battlefield" ? !p.battlefield.includes(name) : !moveCard(p, name, from, "battlefield")) return false;
  unequip(p, name);
  p.worn.push({ name, on });
  return true;
}

/** Forgets links whose card or creature is gone (the card stays where it is) and recomputes the table creatures' boosts. */
export function refreshWorn(p, table, getCard) {
  const hosts = new Set([...table.filter((t) => t.ally).map((t) => t.id), ...p.battlefield.map(cardHost)]);
  p.worn = (p.worn || []).filter((w) => p.battlefield.includes(w.name) && hosts.has(w.on));
  for (const t of table) {
    const names = wornBy(p, t.id);
    if (names.length) t.boost = attachmentBoost(names, getCard, p); else delete t.boost;
  }
}
export const cardPower = (t) => (t.power == null ? null : Math.max(0, t.power + (t.boost?.power || 0)));
export const cardToughness = (t) => (t.toughness == null ? null : Math.max(0, t.toughness + (t.boost?.toughness || 0)));

// bonus: a Power/Toughness change set by hand or by the GM (a pump spell, a curse, anything the page does not compute).
export const powerOf = (p) => Math.max(0, p.power + (p.boost?.power || 0) + (p.bonus?.power || 0));
export const toughnessOf = (p) => Math.max(1, p.toughness + (p.boost?.toughness || 0) + (p.bonus?.toughness || 0));

export function applyDamage(p, amount, getCard = null) {
  const n = Math.max(0, Math.floor(amount));
  if (!n) return { knockedOut: false, hpLost: 0 };
  if (p.down) {
    p.hp = Math.max(0, p.hp - n);
    return { knockedOut: false, hpLost: n };
  }
  const left = toughnessOf(p) - p.dmg;
  if (n < left) {
    p.dmg += n;
    return { knockedOut: false, hpLost: 0 };
  }
  const excess = n - left;
  p.dmg = toughnessOf(p);
  p.down = true;
  p.falls += 1;
  p.hp = Math.max(0, p.hp - excess);
  // Equipment falls off when you are knocked out; it stays on the battlefield to be equipped again.
  const fell = [];
  if (getCard) {
    p.attached = (p.attached || []).filter((n) => {
      if (!getCard(n)?.equipment) return true;
      fell.push(n);
      p.battlefield.push(n);
      return false;
    });
    refreshBoost(p, getCard);
  }
  return { knockedOut: true, hpLost: excess, equipmentFell: fell };
}

/** Sets a new maximum. A raise also adds the new points; a cut only trims what no longer fits. */
export function setMaxHp(p, max) {
  const raise = Math.max(0, max - maxHp(p));
  p.maxHp = max;
  p.hp = Math.min(max, p.hp + raise);
}

/** Damage to a card on the story table. One with its own HP (Commander status) takes it like the player: Toughness first, then HP. */
export function damageCard(t, amount) {
  const n = Math.max(0, Math.floor(amount));
  if (t.hp == null) { t.dmg += n; return; }
  const onToughness = Math.min(n, Math.max(0, cardToughness(t) - t.dmg));
  t.dmg += onToughness;
  t.hp = Math.max(0, t.hp - (n - onToughness));
}

/** How a table card is doing: "dead", "knocked out", "defeated" or null while it stands. */
export function cardFate(t) {
  if (t.hp === 0) return "dead";
  if (t.toughness == null || t.dmg < cardToughness(t)) return null;
  return t.commander ? "knocked out" : "defeated";
}

/** A villain's HP in words, for when the GM keeps the number secret. */
export function hpInWords(t) {
  const left = t.hp / t.maxHp;
  return left >= 1 ? "unhurt" : left > 0.6 ? "bleeding" : left > 0.3 ? "staggering" : left > 0 ? "hanging by a thread" : "dead";
}

/** End of combat for the story table: survivors recover their Toughness. The fallen stay down until the GM stands them up. */
export function restTable(table) {
  for (const t of table) {
    t.tapped = false;
    if (!cardFate(t)) t.dmg = 0;
  }
}

export function heal(p, amount) {
  p.hp = Math.max(p.hp, Math.min(maxHp(p), p.hp + Math.max(0, Math.floor(amount))));
}

export function recastCost(p) {
  const tax = 2 * p.falls;
  return (tax ? `{${tax}}` : "") + p.cost;
}

/** Minutes to stand up outside combat: the recast cost paid with innate mana alone, one turn (15 minutes) at a time. */
export function standUpMinutes(p) {
  return 15 * Math.ceil((p.innate.length + 2 * Math.max(1, p.falls)) / Math.max(1, p.innate.length));
}

/** Standing up outside combat: the time has passed and the mana went into it. The tax stays until a rest. */
export function standUpOutsideCombat(p) {
  const minutes = standUpMinutes(p);
  standUp(p);
  p.spent = p.innate.map(() => true);
  return minutes;
}

export function standUp(p) {
  p.down = false;
  p.dmg = 0;
}

export function shortRest(p, rng = Math.random) {
  const healed = Math.max(0, Math.floor((maxHp(p) - p.hp) / 2));
  p.hp += healed;
  p.falls = Math.max(0, p.falls - 1); // one fall's worth of Commander Tax
  p.spent = p.innate.map(() => false);
  p.grimoire.push(...p.graveyard);
  p.graveyard = [];
  shuffle(p.grimoire, rng);
  return { healed };
}

export function longRest(p, rng = Math.random) {
  p.hp = maxHp(p);
  p.falls = 0;
  standUp(p); // a night is more than enough time to get up
  p.grimoire.push(...p.graveyard, ...p.hand, ...p.exile, ...p.fatigueExile);
  p.graveyard = [];
  p.hand = [];
  p.exile = [];
  p.fatigueExile = [];
  p.spent = p.innate.map(() => false);
  startingHand(p, rng);
}

export function forcedBreath(p, rng = Math.random) {
  const hpLost = Math.min(p.hp, Math.floor(maxHp(p) / 3));
  p.hp -= hpLost;
  p.grimoire.push(...p.graveyard, ...p.hand);
  p.graveyard = [];
  p.hand = [];
  shuffle(p.grimoire, rng);
  const lost = p.grimoire.splice(0, Math.floor(p.grimoire.length / 3));
  p.fatigueExile.push(...lost);
  return { exiled: lost, hpLost };
}

export function startCombat(p) {
  p.critDrawnInCombat = false;
  // Falls stay: only a rest clears the Commander Tax. Extra mana stays: what you add for the opening blow belongs to turn 1
}

/** Start of a combat turn: untap, bank last turn's unspent innate mana, refresh innate mana, draw (unless skipDraw). */
export function combatTurn(p, { skipDraw = false, bank = true, rng = Math.random } = {}) {
  p.tapped = false;
  if (bank) p.innate.forEach((m, i) => { if (!p.spent[i]) p.bank.push(m); });
  p.spent = p.innate.map(() => false);
  return skipDraw ? { card: null, exhaustion: 0, skipped: true } : drawCard(p, { combat: true, rng });
}

export function endCombat(p, getCard, rng = Math.random) {
  if (!p.down) p.dmg = 0; // a fallen character stays on the ground until they have had time to stand up
  p.tapped = false;
  p.bank = [];
  p.spent = p.innate.map(() => false);
  const keep = [];
  for (const n of p.battlefield) {
    const card = getCard(n);
    if (card && card.equipment) keep.push(n);
    else p.graveyard.push(n);
  }
  p.battlefield = keep;
  // Equipment stays on the Character Card after combat; Auras and other attachments fall off.
  p.attached = (p.attached || []).filter((n) => {
    if (getCard(n)?.equipment) return true;
    p.graveyard.push(n);
    return false;
  });
  if (p.critDrawnInCombat) {
    for (const zone of ["hand", "graveyard", "battlefield"]) {
      const i = p[zone].indexOf(p.crit.failure);
      if (i > -1) { p[zone].splice(i, 1); p.grimoire.push(p.crit.failure); }
    }
  }
  p.critDrawnInCombat = false;
  refreshBoost(p, getCard);
  const returned = p.hand.length > 4 ? p.hand.splice(4) : [];
  p.grimoire.push(...returned);
  shuffle(p.grimoire, rng);
  return { returned };
}

/* ---------------- combat awareness for the GM ---------------- */

/** Enemies on the story table that have taken damage and are still standing. */
export function woundedStanding(table) {
  return table.filter((t) => t.dmg > 0 && (t.toughness == null || t.dmg < cardToughness(t)));
}

/** A nudge for the GM when a fight is going on while combat mode is off, or null. */
export function combatHint(state) {
  if (state.combat) return null;
  const w = woundedStanding(state.table);
  if (!w.length) return null;
  return `Combat mode is off, but ${w.map((t) => `${t.name} (${t.id})`).join(", ")} took damage and is still standing. If the fight goes on, call set_combat with active true now; otherwise remove or calm the enemy.`;
}

/* ---------------- moving cards by hand ---------------- */

/** Every zone a player's card can be moved between by hand, with a name for the log. */
export const ZONES = {
  hand: "hand",
  battlefield: "battlefield",
  attached: "Character Card (attached)",
  graveyard: "Graveyard",
  grimoire: "Grimoire",
  reserve: "Reserve",
  exile: "Exile",
};

/**
 * Moves one copy of a card from one zone to another, to fix mistakes or follow card effects.
 * Exile also looks in the fatigue exile. A card moved into the Grimoire is shuffled in.
 * Returns true when the card was found and moved.
 */
export function moveCard(p, name, from, to, rng = Math.random) {
  if (!ZONES[from] || !ZONES[to] || from === to) return false;
  p.attached ??= [];
  const sources = from === "exile" ? [p.exile, p.fatigueExile] : [p[from]];
  const src = sources.find((z) => z.includes(name));
  if (!src) return false;
  src.splice(src.indexOf(name), 1);
  if (from === "battlefield") unequip(p, name);
  p[to].push(name);
  if (to === "grimoire") shuffle(p.grimoire, rng);
  return true;
}

/** True when a card name is the player's own Character Card (its art card or its name), which never goes on the story table. */
export function isCharacterCard(p, name) {
  const n = String(name || "").trim().toLowerCase();
  return !!n && (n === String(p.art || "").trim().toLowerCase() || n === String(p.name || "").trim().toLowerCase());
}

