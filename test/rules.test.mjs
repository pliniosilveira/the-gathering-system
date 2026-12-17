import { test } from "node:test";
import assert from "node:assert/strict";
import * as R from "../js/rules.js";

const C = {
  "Impulsive Pilferer": { cmc: 1, colors: ["R"] },
  "Swashbuckler Extraordinaire": { cmc: 3, colors: ["R"] },
  "Rhythm of the Wild": { cmc: 3, colors: ["R", "G"] },
  "Treasure Nabber": { cmc: 3, colors: ["R"] },
  "Bolt Bend": { cmc: 4, colors: ["R"] },
  "Mayhem Devil": { cmc: 3, colors: ["B", "R"] },
  "Sol Ring": { cmc: 1, colors: [] },
  Wastes: { cmc: 0, colors: [], land: true, basic: true },
  Mountain: { cmc: 0, colors: ["R"], land: true, basic: true },
  Forest: { cmc: 0, colors: ["G"], land: true, basic: true },
  "Swiftfoot Boots": { cmc: 2, colors: [], equipment: true },
  "Ghor-Clan Rampager": { cmc: 4, colors: ["R", "G"] },
  "Craterhoof Behemoth": { cmc: 8, colors: ["G"] },
};
const getCard = (n) => (C[n] ? { name: n, ...C[n] } : null);
const fixedRng = () => 0; // shuffle with rng 0 is deterministic

function player(grimoire) {
  const p = R.newPlayer({ name: "Varra", level: 2, cost: "{R}{G}", power: 3, toughness: 2, maxHp: 20 }, grimoire, [], R.CLASSIC_CRITS);
  return p;
}

test("affinity follows the rulebook table", () => {
  assert.equal(R.affinity(["R"], "R"), 4);
  assert.equal(R.affinity(["R", "G"], "G"), 3);
  assert.equal(R.affinity(["R", "U"], "R"), 3);
  assert.equal(R.affinity(["R", "W"], "G"), 2);
  assert.equal(R.affinity(["B", "R"], "U"), 1);
  assert.equal(R.affinity(["R"], "U"), 0);
  assert.equal(R.affinity([], "W"), 1);
  assert.equal(R.affinity(["W", "U", "B", "R", "G"], "W"), 3);
});

test("lands are worth 0 in a test and in the Mana Budget, but keep their color bonus", () => {
  assert.equal(R.cardValue(getCard("Mountain")), 0);
  assert.equal(R.validateGrimoire(Array(20).fill("Mountain"), getCard, 1).total, 0);
  const p = player(["Mountain", "Bolt Bend"]);
  const r = R.evaluateTest(p, R.beginTest(p, { color: "R", dc: 8 }, getCard), getCard);
  assert.deepEqual([r.values, r.bonus, r.total], [[0, 4], 4, 8]);
});

test("rulebook example: strong color, Red DC 7", () => {
  const p = player(["Impulsive Pilferer", "Swashbuckler Extraordinaire"]);
  const t = R.beginTest(p, { color: "R", dc: 7 }, getCard);
  t.used = 1;
  const r = R.evaluateTest(p, t, getCard);
  assert.equal(r.total, 8);
  assert.equal(r.outcome, "success");
});

test("rulebook example: multicolor, Green DC 9, success exactly", () => {
  const p = player(["Rhythm of the Wild", "Treasure Nabber"]);
  const r = R.evaluateTest(p, R.beginTest(p, { color: "G", dc: 9 }, getCard), getCard);
  assert.equal(r.total, 9);
  assert.equal(r.outcome, "success");
});

test("rulebook example: off color, roleplay and Effort", () => {
  const p = player(["Bolt Bend", "Mayhem Devil", "Mountain"]);
  const t = R.beginTest(p, { color: "U", dc: 8 }, getCard);
  assert.equal(R.evaluateTest(p, t, getCard).total, 7);
  t.used = 1;
  assert.equal(R.evaluateTest(p, t, getCard).total, 8);
  t.used = 0;
  assert.ok(R.canEffort(p, t, getCard));
  t.effort = true;
  assert.equal(R.evaluateTest(p, t, getCard).outcome, "success");
  const summary = R.finishTest(p, t, getCard, fixedRng);
  assert.deepEqual(p.graveyard.sort(), ["Bolt Bend", "Mayhem Devil"]);
  assert.equal(summary.grimoire_left, 1);
});

test("first-card lock ends the test with one card", () => {
  const p = player(["Wastes", "Bolt Bend", "Mayhem Devil"]);
  const t = R.beginTest(p, { color: "R", dc: 5, mode: "advantage" }, getCard);
  assert.equal(t.stage, "locked");
  assert.equal(R.evaluateTest(p, t, getCard).outcome, "critical_failure");
  assert.equal(R.canEffort(p, t, getCard), false);
  R.finishTest(p, t, getCard, fixedRng);
  assert.deepEqual(p.graveyard, ["Wastes"]);
  assert.equal(p.grimoire.length, 2);
});

test("Critical Success in 2nd place works only when chosen", () => {
  const p = player(["Bolt Bend", "Sol Ring"]);
  const t = R.beginTest(p, { color: "U", dc: 15 }, getCard);
  assert.equal(R.evaluateTest(p, t, getCard).outcome, "failure");
  t.used = 1;
  assert.equal(R.evaluateTest(p, t, getCard).outcome, "critical_success");
});

test("Disadvantage returns a Critical Success in 2nd/3rd, else the highest CMC", () => {
  let p = player(["Mountain", "Sol Ring", "Bolt Bend"]);
  let t = R.beginTest(p, { color: "R", dc: 5, mode: "disadvantage" }, getCard);
  assert.deepEqual(t.final, ["Mountain", "Bolt Bend"]);
  assert.deepEqual(p.grimoire, ["Sol Ring"]);
  p = player(["Mountain", "Bolt Bend", "Impulsive Pilferer"]);
  t = R.beginTest(p, { color: "R", dc: 5, mode: "disadvantage" }, getCard);
  assert.deepEqual(t.final, ["Mountain", "Impulsive Pilferer"]);
});

test("Advantage lets the player return any card", () => {
  const p = player(["Mountain", "Wastes", "Bolt Bend"]);
  const t = R.beginTest(p, { color: "R", dc: 5, mode: "advantage" }, getCard);
  assert.equal(t.stage, "return");
  R.returnCard(p, t, 1);
  assert.deepEqual(t.final, ["Mountain", "Bolt Bend"]);
  assert.deepEqual(p.grimoire, ["Wastes"]);
});

test("empty Grimoire costs 2 HP per missing card and counts 0", () => {
  const p = player(["Bolt Bend"]);
  const t = R.beginTest(p, { color: "R", dc: 7 }, getCard);
  assert.equal(p.hp, 18);
  const r = R.evaluateTest(p, t, getCard);
  assert.equal(r.total, 8);
  assert.equal(R.canEffort(p, t, getCard), false);
});

test("Critical Failure drawn outside combat is replaced; in combat it stays", () => {
  let p = player(["Wastes", "Bolt Bend"]);
  R.drawCard(p, { rng: () => 0.99 });
  assert.ok(!p.hand.includes("Wastes"));
  p = player(["Wastes", "Bolt Bend"]);
  R.startCombat(p);
  R.drawCard(p, { combat: true });
  assert.deepEqual(p.hand, ["Wastes"]);
  R.endCombat(p, getCard, fixedRng);
  assert.ok(p.grimoire.includes("Wastes"));
  assert.ok(!p.hand.includes("Wastes"));
});

test("Body and Soul: Toughness first, knockout spills excess to HP", () => {
  const p = player([]);
  assert.equal(R.applyDamage(p, 1).knockedOut, false);
  assert.equal(p.dmg, 1);
  const r = R.applyDamage(p, 4);
  assert.equal(r.knockedOut, true);
  assert.equal(p.hp, 17);
  assert.equal(R.recastCost(p), "{2}{R}{G}");
  R.applyDamage(p, 2);
  assert.equal(p.hp, 15);
});

test("end of combat: equipment stays, the rest goes, hand capped at 4", () => {
  const p = player(["Mountain"]);
  p.battlefield = ["Swiftfoot Boots", "Ghor-Clan Rampager"];
  p.hand = ["Bolt Bend", "Mayhem Devil", "Treasure Nabber", "Sol Ring", "Forest"];
  p.dmg = 1;
  const r = R.endCombat(p, getCard, fixedRng);
  assert.deepEqual(p.battlefield, ["Swiftfoot Boots"]);
  assert.deepEqual(p.graveyard, ["Ghor-Clan Rampager"]);
  assert.equal(p.hand.length, 4);
  assert.deepEqual(r.returned, ["Forest"]);
  assert.equal(p.dmg, 0);
});

test("end of combat: attached Equipment stays on the Character Card, Auras fall off", () => {
  const p = player(["Mountain"]);
  p.attached = ["Swiftfoot Boots", "Rancor"];
  R.endCombat(p, (n) => (n === "Rancor" ? { name: n, cmc: 1, colors: ["G"], type: "Enchantment — Aura" } : getCard(n)), fixedRng);
  assert.deepEqual(p.attached, ["Swiftfoot Boots"]);
  assert.ok(p.graveyard.includes("Rancor"));
});

test("rests", () => {
  const p = player(["Mountain"]);
  p.hp = 9;
  p.graveyard = ["Bolt Bend"];
  assert.equal(R.shortRest(p, fixedRng).healed, 5);
  assert.equal(p.hp, 14);
  assert.equal(p.grimoire.length, 2);
  p.hand = ["Sol Ring"];
  R.longRest(p, fixedRng);
  assert.equal(p.hp, 20);
  assert.equal(p.hand.length, 3);
});

test("grimoire validation", () => {
  const names = ["Sol Ring", "Wastes", "Bolt Bend", "Craterhoof Behemoth", "Mountain", "Mountain", "Bolt Bend"];
  const v = R.validateGrimoire(names, getCard, 2, R.CLASSIC_CRITS);
  assert.ok(v.errors.some((e) => e.includes("exactly 20")));
  assert.ok(v.errors.some((e) => e.includes("Bolt Bend") && e.includes("one copy")));
  assert.ok(v.errors.some((e) => e.includes("Card Cap")));
  assert.ok(!v.errors.some((e) => e.includes("Mountain")));
});

test("character validation", () => {
  assert.deepEqual(R.validateCharacter({ name: "Varra", level: 2, cost: "{R}{G}", power: 3, toughness: 2, keywords: ["Haste"] }), []);
  const errs = R.validateCharacter({ name: "X", level: 2, cost: "{R}", power: 3, toughness: 3, keywords: ["Haste", "Trample"] });
  assert.equal(errs.length, 2); // cost and keywords; any Power/Toughness split is allowed
  assert.deepEqual(R.validateCharacter({ name: "Y", level: 1, cost: "{G}", power: 1, toughness: 1, keywords: [] }), []);
});

test("DC rows", () => {
  assert.deepEqual(R.dcRow(2).dcs, [5, 7, 8, 9, 11]);
  assert.deepEqual(R.dcRow(7).dcs, [8, 10, 12, 14, 16]);
});

test("attachments boost Power/Toughness; Equipment falls off on knockout", () => {
  const cards = {
    Rancor: { cmc: 1, colors: ["G"], type: "Enchantment — Aura", text: "Enchant creature\nEnchanted creature gets +2/+0 and has trample." },
    "Bonesplitter": { cmc: 1, colors: [], equipment: true, type: "Artifact — Equipment", text: "Equipped creature gets +2/+0.\nEquip {1}" },
    "Leonin Scimitar": { cmc: 1, colors: [], equipment: true, type: "Artifact — Equipment", text: "Equipped creature gets +1/+1.\nEquip {1}" },
    "Cranial Plating": { cmc: 2, colors: [], equipment: true, type: "Artifact — Equipment", text: "Equipped creature gets +1/+0 for each artifact you control." },
  };
  const gc = (n) => (cards[n] ? { name: n, ...cards[n] } : getCard(n));
  const p = player(["Mountain"]);
  p.attached = ["Rancor", "Bonesplitter", "Leonin Scimitar", "Cranial Plating"];
  const b = R.refreshBoost(p, gc);
  assert.deepEqual([b.power, b.toughness, b.unsure], [5, 1, ["Cranial Plating"]]);
  assert.equal(R.toughnessOf(p), p.toughness + 1);
  const r = R.applyDamage(p, R.toughnessOf(p) + 2, gc);
  assert.ok(r.knockedOut);
  assert.equal(r.hpLost, 2);
  assert.deepEqual(p.attached, ["Rancor"]);
  assert.ok(p.battlefield.includes("Bonesplitter") && p.battlefield.includes("Leonin Scimitar"));
  assert.equal(R.powerOf(p), p.power + 2);
});

test("combatHint nudges the GM when a wounded enemy stands outside combat", () => {
  const wolf = { id: "t2", name: "Young Wolf", toughness: 1, dmg: 0 };
  const kessig = { id: "t1", name: "Kessig Wolf", toughness: 1, dmg: 1 };
  assert.equal(R.combatHint({ combat: false, table: [wolf, kessig] }), null, "a defeated enemy alone is not a fight");
  const bear = { id: "t3", name: "Grizzly Bears", toughness: 2, dmg: 1 };
  assert.match(R.combatHint({ combat: false, table: [wolf, bear] }), /Grizzly Bears \(t3\).*set_combat/);
  assert.equal(R.combatHint({ combat: true, table: [bear] }), null, "no nudge once combat is on");
});

test("player adjustment changes the total and reaches the GM", () => {
  const p = player(["Impulsive Pilferer", "Mountain"]);
  const t = R.beginTest(p, { color: "R", dc: 7 }, getCard);
  assert.equal(R.evaluateTest(p, t, getCard).total, 5); // 1 + 1 + 3
  assert.equal(R.setAdjust(t, 2), 2);
  t.adjustReason = "Mountain Valley should count as red";
  const r = R.evaluateTest(p, t, getCard);
  assert.equal(r.total, 7);
  assert.equal(r.outcome, "success");
  const summary = R.finishTest(p, t, getCard, fixedRng);
  assert.equal(summary.player_adjustment, 2);
  assert.equal(summary.adjustment_reason, "Mountain Valley should count as red");
  assert.equal(R.setAdjust({}, 99), R.MAX_ADJUST);
  assert.equal(R.setAdjust({}, -99), -R.MAX_ADJUST);
});

test("no adjustment leaves the summary clean", () => {
  const p = player(["Impulsive Pilferer", "Mountain"]);
  const t = R.beginTest(p, { color: "R", dc: 7 }, getCard);
  assert.equal("player_adjustment" in R.finishTest(p, t, getCard, fixedRng), false);
});

test("moveCard moves one copy between any two zones", () => {
  const p = player(["Swiftfoot Boots", "Mountain", "Mountain", "Bolt Bend"]);
  p.hand = []; p.grimoire = ["Swiftfoot Boots", "Mountain", "Mountain", "Bolt Bend"];
  assert.equal(R.moveCard(p, "Swiftfoot Boots", "grimoire", "attached", fixedRng), true);
  assert.deepEqual(p.attached, ["Swiftfoot Boots"]);
  assert.equal(p.grimoire.includes("Swiftfoot Boots"), false);
  assert.equal(R.moveCard(p, "Mountain", "grimoire", "graveyard", fixedRng), true);
  assert.equal(p.grimoire.filter((n) => n === "Mountain").length, 1, "only one copy moves");
  p.fatigueExile = ["Bolt Bend"]; p.grimoire = p.grimoire.filter((n) => n !== "Bolt Bend");
  assert.equal(R.moveCard(p, "Bolt Bend", "exile", "hand", fixedRng), true, "exile includes fatigue exile");
  assert.deepEqual(p.hand, ["Bolt Bend"]);
  assert.equal(R.moveCard(p, "Bolt Bend", "graveyard", "hand"), false, "not there");
  assert.equal(R.moveCard(p, "Bolt Bend", "hand", "hand"), false, "same zone");
  assert.equal(R.moveCard(p, "Bolt Bend", "hand", "library"), false, "unknown zone");
});

test("isCharacterCard spots the player's own card by art or name", () => {
  const p = { name: "Varek", art: "Dragonmaster Outcast" };
  assert.equal(R.isCharacterCard(p, "Dragonmaster Outcast"), true);
  assert.equal(R.isCharacterCard(p, " dragonmaster outcast "), true);
  assert.equal(R.isCharacterCard(p, "Varek"), true);
  assert.equal(R.isCharacterCard(p, "Dragon Hatchling"), false);
  assert.equal(R.isCharacterCard({ name: "", art: "" }, ""), false);
});

test("Conqueror's Flail counts colors among permanents; a manual bonus adds on top", () => {
  const cards = {
    "Conqueror's Flail": { cmc: 2, colors: [], equipment: true, type: "Artifact — Equipment", text: "Equipped creature gets +1/+1 for each color among permanents you control.\nEquip {2}" },
    Rancor: { cmc: 1, colors: ["G"], type: "Enchantment — Aura", text: "Enchanted creature gets +2/+0 and has trample." },
  };
  const gc = (n) => (cards[n] ? { name: n, ...cards[n] } : getCard(n));
  const p = player(["Mountain"]); // Character Card is {R}{G}
  p.power = 2; p.toughness = 2;
  p.attached = ["Conqueror's Flail"];
  p.battlefield = ["Forest"]; // lands are colorless permanents
  R.refreshBoost(p, gc);
  assert.deepEqual([R.powerOf(p), R.toughnessOf(p)], [4, 4]);
  p.colors = ["R"];
  p.battlefield = ["Bolt Bend"]; // a red permanent adds nothing new
  R.refreshBoost(p, gc);
  assert.deepEqual([R.powerOf(p), R.toughnessOf(p)], [3, 3]);
  p.bonus = { power: 1, toughness: -1 };
  assert.deepEqual([R.powerOf(p), R.toughnessOf(p)], [4, 2]);
});

test("equipment on another creature stays in the player's cards, boosts it, and comes off when either leaves", () => {
  const text = "Equipped creature gets +2/+1.";
  const get = (n) => (n === "Axe" ? { name: n, equipment: true, text } : getCard(n));
  const p = player([]);
  p.hand = ["Axe"]; p.battlefield = ["Bolt Bend"];
  const drac = { id: "t3", name: "Dragon Hatchling", ally: true, power: 0, toughness: 1, dmg: 1 };
  assert.ok(R.equipTo(p, "Axe", "hand", "t3"));
  R.refreshWorn(p, [drac], get);
  assert.deepEqual([p.hand, p.battlefield], [[], ["Bolt Bend", "Axe"]]);
  assert.deepEqual([R.cardPower(drac), R.cardToughness(drac)], [2, 2]);
  assert.equal(R.woundedStanding([drac]).length, 1);

  assert.ok(R.equipTo(p, "Axe", "battlefield", R.cardHost("Bolt Bend"))); // moves to another creature
  R.refreshWorn(p, [drac], get);
  assert.equal(R.cardPower(drac), 0);
  assert.deepEqual(R.wornBy(p, R.cardHost("Bolt Bend")), ["Axe"]);

  R.moveCard(p, "Bolt Bend", "battlefield", "graveyard"); // the wearer dies: the equipment stays in play
  R.refreshWorn(p, [drac], get);
  assert.deepEqual([p.battlefield, p.worn], [["Axe"], []]);

  R.equipTo(p, "Axe", "battlefield", "t3");
  R.moveCard(p, "Axe", "battlefield", "attached");
  assert.deepEqual([p.attached, p.battlefield, p.worn], [["Axe"], [], []]);
  assert.equal(R.equipTo(p, "Axe", "hand", "t3"), false); // not in that zone: nothing changes
});

test("a short rest readies spent mana, since it lasts longer than the 15 minutes mana needs", () => {
  const p = player(["Mountain", "Forest"]);
  p.spent = p.innate.map(() => true);
  R.shortRest(p);
  assert.deepEqual(p.spent, p.innate.map(() => false));
});

test("maximum HP is chosen per character; older saves keep 20", () => {
  const p = R.newPlayer({ name: "V", level: 2, cost: "{R}{G}", power: 3, toughness: 2, maxHp: 10 }, ["Mountain"], [], R.CLASSIC_CRITS);
  assert.deepEqual([p.hp, R.maxHp(p)], [10, 10]);
  assert.equal(R.forcedBreath(p).hpLost, 3);
  assert.equal(R.shortRest(p).healed, 1);
  R.heal(p, 50);
  assert.equal(p.hp, 10);
  const old = { hp: 19 };
  assert.equal(R.maxHp(old), 20);
  R.setMaxHp(old, 10);
  assert.deepEqual(old, { hp: 10, maxHp: 10 });
  old.hp = 6;
  R.setMaxHp(old, 12); // a raise adds the new points
  assert.deepEqual(old, { hp: 8, maxHp: 12 });
  const ch = { name: "V", level: 1, cost: "{R}", power: 1, toughness: 1 };
  assert.deepEqual(R.validateCharacter({ ...ch, maxHp: "35" }), []);
  for (const bad of ["", "0", "2.5"]) assert.equal(R.validateCharacter({ ...ch, maxHp: bad }).length, 1, `"${bad}"`);
});

test("a villain takes damage like the player: Toughness first, then HP; common creatures have no HP", () => {
  const boss = { commander: true, toughness: 3, dmg: 0, hp: 10, maxHp: 10 };
  R.damageCard(boss, 2);
  assert.deepEqual([boss.dmg, boss.hp, R.cardFate(boss)], [2, 10, null]);
  R.damageCard(boss, 4);
  assert.deepEqual([boss.dmg, boss.hp, R.cardFate(boss), R.hpInWords(boss)], [3, 7, "knocked out", "bleeding"]);
  const guard = { toughness: 2, dmg: 0 };
  R.damageCard(guard, 3);
  assert.deepEqual([guard.dmg, guard.hp, R.cardFate(guard)], [3, undefined, "defeated"]);
  const hurt = { toughness: 4, dmg: 2, tapped: true };
  R.restTable([boss, guard, hurt]); // the fight ends
  assert.deepEqual([boss.dmg, boss.hp, guard.dmg, hurt.dmg, hurt.tapped], [3, 7, 3, 0, false]);
  R.damageCard(boss, 10);
  assert.deepEqual([boss.hp, R.cardFate(boss)], [0, "dead"]);
});

test("extra mana added for the opening blow is kept when the fight starts", () => {
  const p = player(["Mountain"]);
  p.bank = ["U"];
  R.startCombat(p);
  assert.deepEqual(p.bank, ["U"]);
});

test("outside combat, standing up takes the time to pay the recast cost with innate mana", () => {
  const at = (n, falls = 1) => R.standUpMinutes({ innate: Array(n).fill("R"), falls });
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => at(n)), [45, 30, 30, 30, 30, 30, 30, 30]);
  // the rulebook's table, levels 1 to 4
  assert.deepEqual([1, 2, 3, 4].map((n) => at(n, 2)), [75, 45, 45, 30]);
  assert.deepEqual([1, 2, 3, 4].map((n) => at(n, 3)), [105, 60, 45, 45]);
  const p = player(["Mountain"]);
  R.applyDamage(p, 3);
  assert.equal(p.down, true);
  R.startCombat(p); // a fight finds them on the ground
  assert.equal(R.recastCost(p), "{2}{R}{G}");
  assert.equal(R.standUpOutsideCombat(p), 30);
  assert.deepEqual([p.down, p.dmg, p.falls, p.spent], [false, 0, 1, [true, true]]);
});

test("a fallen character stays down when the fight ends, and only rests lower the Commander Tax", () => {
  const p = player(["Mountain", "Forest", "Shock", "Rancor"]);
  R.applyDamage(p, 3);
  R.standUp(p);
  R.applyDamage(p, 3); // the second fall
  R.endCombat(p, getCard, fixedRng);
  assert.deepEqual([p.down, p.dmg, p.falls], [true, 2, 2]);
  assert.equal(R.standUpMinutes(p), 45);
  R.startCombat(p);
  assert.equal(R.recastCost(p), "{4}{R}{G}");
  R.standUpOutsideCombat(p);
  R.shortRest(p, fixedRng);
  assert.equal(p.falls, 1);
  R.applyDamage(p, 3);
  R.longRest(p, fixedRng);
  assert.deepEqual([p.down, p.dmg, p.falls], [false, 0, 0]);
});
