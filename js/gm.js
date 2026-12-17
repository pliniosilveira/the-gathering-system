// The AI Game Master: Claude through the Messages API, called from the browser with the player's own key.
// The loop is manual so that call_test can wait for the player to reveal cards before the GM continues.

import * as R from "./rules.js";
import Anthropic from "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.20.0/+esm";

export const MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (best story, ~$0.03–0.06 per reply)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (cheaper, ~$0.01–0.03 per reply)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (cheapest, simpler story)" },
];

const COLOR = { type: "string", enum: ["W", "U", "B", "R", "G"], description: "W White, U Blue, B Black, R Red, G Green." };

// eager_input_streaming lets long tool inputs (memory text) stream; inputs are validated by hand below.
export const TOOLS = [
  {
    // Narration is a tool because Sonnet 5.5 and Opus 5.5 hide longer text written before a tool call (it comes back as
    // an empty thinking block). Tool inputs always arrive word for word.
    name: "narrate",
    description: "Speak to the player: the story text they read. This is the only way they see your narration; text written outside this tool may never reach them. Call it before offer_actions, in the same reply.",
    input_schema: { type: "object", properties: { text: { type: "string", description: "The narration, in the player's language: plain prose, what the characters see and feel, without game terms or explanations of the rules. Link people, creatures, objects and places to their cards: [Card Name|words of the story], for example [Duskwatch Recruiter|dois vigias]. The player sees only the words." } }, required: ["text"] },
  },
  {
    name: "set_location",
    description: "Show where the scene happens. Use the exact English name of a real Magic card (usually a land) whose art shows the place.",
    input_schema: { type: "object", properties: { card_name: { type: "string" }, caption: { type: "string", description: "One short line about the place, in the player's language." } }, required: ["card_name", "caption"] },
  },
  {
    name: "place_card",
    description: "Put a character, creature or object on the story table, using the exact English name of a real Magic card whose art fits. Returns the table id to use with update_card. Power/toughness default to the card's printed values.",
    input_schema: {
      type: "object",
      properties: {
        card_name: { type: "string" },
        caption: { type: "string", description: "Who or what this is in the story, in a few words." },
        count: { type: "integer", minimum: 1, maximum: 6, description: "How many of them there are, when several share this card (two guards: 2). Each one gets its own card and id. Default 1." },
        commander: { type: "boolean", description: "True for major villains, bosses and core allies (knocked out instead of killed)." },
        ally: { type: "boolean", description: "True for tokens and creatures the player controls (made by their cards, summoned, a bound pet or familiar). They show on the player's Battlefield; you still track them with update_card. Allied NPCs who act on their own stay on the story table (false)." },
        power: { type: "integer" },
        toughness: { type: "integer" },
        max_hp: { type: "integer", description: "Hit Points, for Commander status only (major villains, bosses, core allies). You choose them to fit the character. Common creatures have none." },
        show_hp: { type: "boolean", description: "True to show the exact HP to the player. Otherwise they only see how hurt it looks." },
      },
      required: ["card_name", "caption"],
    },
  },
  {
    name: "update_card",
    description: "Change a card on the story table: mark damage on its Toughness, heal it, set its Power, Toughness or damage outright, tap or untap it, change its caption, or remove it when it leaves the scene or dies.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        damage: { type: "integer", description: "Damage it takes. If it has HP, Toughness takes it first and the page passes the rest to HP." },
        heal: { type: "integer" },
        set_damage: { type: "integer", description: "Set its damage to exactly this." },
        power: { type: "integer", description: "Set its Power (pump, shrink, buffs)." },
        toughness: { type: "integer", description: "Set its Toughness." },
        hp: { type: "integer", description: "Set its current Hit Points to exactly this." },
        max_hp: { type: "integer", description: "Hit Points, for Commander status only (major villains, bosses, core allies). You choose them to fit the character. Common creatures have none." },
        show_hp: { type: "boolean", description: "True to show the exact HP to the player. Otherwise they only see how hurt it looks." },
        tapped: { type: "boolean" },
        caption: { type: "string" },
        ally: { type: "boolean", description: "Move the card to the player's Battlefield, under their control (true), or back to the story table (false)." },
        remove: { type: "boolean" },
      },
      required: ["id"],
    },
  },
  {
    name: "call_test",
    description: "Ask the player for a Destiny Test. The briefing is shown at the end of your narration, before they reveal anything. The player reveals cards from their Grimoire; the result (outcome, total, the Used Card they narrate) comes back as this tool's result. Never invent a result yourself.",
    input_schema: {
      type: "object",
      properties: {
        color: COLOR,
        dc: { type: "integer", minimum: 1, maximum: 30 },
        mode: { type: "string", enum: ["normal", "advantage", "disadvantage"] },
        reason: { type: "string", description: "What the test is for, in a few words, in the player's language." },
        briefing: { type: "string", description: "The test explained to the player, 2 to 4 short sentences of plain prose in their language: what their character is attempting; why this color and this DC; why there is Advantage or Disadvantage, if any; what success would bring and what failure would risk. Keep facts the character cannot know secret." },
      },
      required: ["color", "dc", "mode", "reason", "briefing"],
    },
  },
  {
    name: "set_combat",
    description: "Start or end turn-based combat. Ending combat clears Toughness damage, loses banked mana, and sends non-Equipment permanents to the Graveyard.",
    input_schema: {
      type: "object",
      properties: {
        active: { type: "boolean" },
        player_acts_first: { type: "boolean", description: "True when the player started the aggression or won the initiative. Their turn 1 then starts at once, and an opening blow already struck is part of it." },
        player_attacked: { type: "boolean", description: "True when the player's own character opened with a physical attack and does not have Vigilance: the page taps their Character Card." },
      },
      required: ["active"],
    },
  },
  {
    name: "start_player_turn",
    description: "Start the player's next combat turn, once the enemies have finished theirs: untaps the player's side, readies their mana (unspent mana is banked) and draws their card. Returns what they drew. Call it on its own, before narrating. Not needed right after set_combat with player_acts_first true: turn 1 is already running.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "recover",
    description: "Give the player the effects of a rest you allowed, outside combat. short (1 hour): half the missing HP, Graveyard back to the Grimoire, mana ready, Commander Tax down by {2}. long (8 hours): full HP, full Grimoire, new hand of 3, mana ready, no Commander Tax. forced_breath: lose a third of maximum HP, hand and Graveyard back to the Grimoire, a third of it exiled until a long rest. recharge_mana: 15 minutes pass and innate mana is ready again. stand_up: a knocked-out player gets up after stand_up_minutes (in table_state) of story time, with their mana spent. While knocked out, only stand_up and long work.",
    input_schema: {
      type: "object",
      properties: { kind: { type: "string", enum: ["short", "long", "forced_breath", "recharge_mana", "stand_up"] } },
      required: ["kind"],
    },
  },
  {
    name: "adjust_player",
    description: "Change the player's character. damage goes to Toughness first, and a knockout spills the rest to HP: attacks, cards, and harm the body can resist or that could knock them down. hp_loss goes straight to HP: harm that cannot be avoided or resisted, or that wears them down. heal restores HP; treasure adds or removes Treasure tokens.",
    input_schema: {
      type: "object",
      properties: { damage: { type: "integer" }, hp_loss: { type: "integer" }, heal: { type: "integer" }, treasure: { type: "integer" }, reason: { type: "string" } },
      required: ["reason"],
    },
  },
  {
    name: "move_player_card",
    description: "Move one of the player's own cards between their zones, for card effects (discard, mill, return to hand, reanimate, draw) or to fix the table. From the grimoire with no card_name, takes the top card (a draw). Moving into the grimoire shuffles it.",
    input_schema: {
      type: "object",
      properties: {
        card_name: { type: "string", description: "Exact name of the card. Leave out to take the top card of the grimoire." },
        from: { type: "string", enum: ["hand", "battlefield", "attached", "graveyard", "grimoire", "reserve", "exile"] },
        to: { type: "string", enum: ["hand", "battlefield", "attached", "graveyard", "grimoire", "reserve", "exile"] },
        reason: { type: "string" },
      },
      required: ["from", "to", "reason"],
    },
  },
  {
    name: "set_player",
    description: "Set the player's numbers outright, to fix the table or follow a card effect: hp, toughness_damage, treasure, tapped, Power/Toughness bonus, extra mana. Use adjust_player for ordinary damage and healing.",
    input_schema: {
      type: "object",
      properties: {
        hp: { type: "integer" },
        max_hp: { type: "integer", description: "New maximum HP, when you and the player agree on it, such as at a level up. A raise also adds the new points." },
        toughness_damage: { type: "integer" },
        treasure: { type: "integer" },
        tapped: { type: "boolean" },
        power_bonus: { type: "integer", description: "Set the Character Card's extra Power from effects the page does not compute (pump spells, curses, conditional equipment). 0 clears it." },
        toughness_bonus: { type: "integer", description: "Same, for Toughness." },
        add_mana: { type: "string", description: "Mana to add to the player's pool, like \"R\" or \"RG\" or \"C\" (from a land, Treasure or effect)." },
        clear_extra_mana: { type: "boolean", description: "Empty the banked and extra mana." },
        reason: { type: "string" },
      },
      required: ["reason"],
    },
  },
  {
    name: "give_card",
    description: "Reward the player with a real Magic card (loot, a land for a conquered place, an ally). It goes to their Reserve; they move it into the Grimoire at a rest.",
    input_schema: { type: "object", properties: { card_name: { type: "string" }, reason: { type: "string" } }, required: ["card_name", "reason"] },
  },
  {
    name: "write_memory",
    description: "Write to the campaign's long-term memory docs. append adds a dated entry; replace rewrites the whole doc.",
    input_schema: {
      type: "object",
      properties: {
        doc: { type: "string", enum: ["campaign_log", "world_state", "characters"] },
        mode: { type: "string", enum: ["append", "replace"] },
        title: { type: "string", description: "Short entry title for append, such as the scene name." },
        text: { type: "string" },
      },
      required: ["doc", "mode", "text"],
    },
  },
  {
    name: "offer_actions",
    description: "Show 2 to 4 suggested actions as buttons at the end of your reply. Call it last. The player may also type anything else.",
    input_schema: {
      type: "object",
      properties: {
        actions: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              test_color: COLOR,
              test_dc: { type: "integer" },
              test_mode: { type: "string", enum: ["normal", "advantage", "disadvantage"], description: "Leave out when normal." },
              test_why: { type: "string", description: "Always give it with test_color. One or two short sentences in the player's language: why this approach is a test of this color, and what gives the Advantage or Disadvantage, if any. Shown as a tooltip." },
            },
            required: ["label"],
          },
        },
      },
      required: ["actions"],
    },
  },
].map((t) => ({ ...t, eager_input_streaming: true }));

/** Minimal JSON-schema check for the subset used above. Returns an error string or null. */
export function validateInput(tool, input) {
  const check = (schema, value, path) => {
    if (value === undefined || value === null) return null;
    if (schema.type === "string" && typeof value !== "string") return `${path} must be text`;
    if (schema.type === "integer" && !Number.isInteger(value)) return `${path} must be a whole number`;
    if (schema.type === "boolean" && typeof value !== "boolean") return `${path} must be true or false`;
    if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of ${schema.enum.join(", ")}`;
    if (schema.type === "array") {
      if (!Array.isArray(value)) return `${path} must be a list`;
      if (schema.minItems && value.length < schema.minItems) return `${path} needs at least ${schema.minItems} item(s)`;
      for (let i = 0; i < value.length; i++) { const e = check(schema.items, value[i], `${path}[${i}]`); if (e) return e; }
    }
    if (schema.type === "object") {
      if (typeof value !== "object" || Array.isArray(value)) return `${path} must be an object`;
      for (const r of schema.required || []) if (value[r] === undefined || value[r] === null) return `${path}.${r} is required`;
      for (const [k, s] of Object.entries(schema.properties || {})) { const e = check(s, value[k], `${path}.${k}`); if (e) return e; }
    }
    return null;
  };
  if (!input || typeof input !== "object") return "input must be an object";
  return check(tool.input_schema, input, "input");
}

/** The GM's instructions: the AI guide (how to run the game on this page) followed by the tabletop rulebook. */
export function buildSystem(guide, rulebook) {
  return `${guide.trim()}\n\n# The rulebook\n${rulebook}`;
}

const COMBAT_REMINDER = "Turn-based combat is on. Attacks are not tests: the attacker taps and deals its Power; an untapped target hits back with its Power. Suggest legal combat moves only (attack a named enemy, cast a card from the hand, play a land, block, flee, pass). When the player passes or has nothing useful left, play the enemies' turn at once, then call start_player_turn. Call set_combat with active false when every threat is gone.";

export function tableState(app) {
  const p = app.state.player;
  const s = app.state;
  const hint = R.combatHint(s);
  const worn = (on, t) => {
    const equipped = R.wornBy(p, on);
    return equipped.length ? { equipped, ...(t ? { power_with_equipment: R.cardPower(t), toughness_with_equipment: R.cardToughness(t), conditional_equipment_bonuses: t.boost?.unsure || [] } : {}) } : {};
  };
  const wearers = p.battlefield.map((n) => ({ creature: n, ...worn(R.cardHost(n)) })).filter((w) => w.equipped);
  return {
    mode: s.combat ? `combat, turn ${s.turn}` : "exploration",
    ...(s.combat ? { combat_reminder: COMBAT_REMINDER } : {}),
    ...(hint ? { warning: hint } : {}),
    location: s.location ? `${s.location.name} — ${s.location.caption}` : null,
    story_table: s.table.map((t) => ({ id: t.id, card: t.name, caption: t.caption, power: t.power, toughness: t.toughness, damage: t.dmg, tapped: t.tapped, commander: t.commander, ...(t.hp != null ? { hp: t.hp, max_hp: t.maxHp, hp_shown_to_player: !!(t.showHp || t.ally) } : {}), ...(t.ally ? { ally: true } : {}), ...worn(t.id, t) })),
    character: {
      name: p.name, level: p.level, cost: p.cost, power: p.power, toughness: p.toughness, power_with_attachments: R.powerOf(p), toughness_with_attachments: R.toughnessOf(p), conditional_attachment_bonuses: p.boost?.unsure || [], power_toughness_bonus: p.bonus || { power: 0, toughness: 0 }, keywords: p.keywords,
      hp: p.hp, max_hp: R.maxHp(p), toughness_damage: p.dmg, knocked_out: p.down, ...(p.down && !s.combat ? { stand_up_minutes: R.standUpMinutes(p) } : {}), falls_since_rest: p.falls, commander_tax: 2 * p.falls, tapped: p.tapped,
      treasure: p.treasure,
      mana_ready: p.innate.filter((_, i) => !p.spent[i]).join(""),
      banked_mana: p.bank.join(""),
      hand: p.hand, battlefield: p.battlefield, attached_to_character_card: p.attached || [], ...(wearers.length ? { equipped_creatures_on_battlefield: wearers } : {}), graveyard: p.graveyard.length, grimoire_cards_left: p.grimoire.length,
      reserve: p.reserve,
    },
  };
}

const toolUses = (msg) => (msg?.role === "assistant" && Array.isArray(msg.content) ? msg.content.filter((b) => b.type === "tool_use") : []);

/** Tools that only show something to the player, so the GM has nothing to react to. */
const HANDOVER = new Set(["narrate", "offer_actions"]);

/** The story text in a GM reply, in order: narrate calls plus any plain text. */
export function spokenText(content) {
  return content.map((b) => (b.type === "text" ? b.text : b.type === "tool_use" && b.name === "narrate" ? b.input?.text : null))
    .filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim()).join("\n\n");
}

/**
 * The latest part of the story, word for word, from the saved log: what the player said, what the GM told and what
 * the page reported. A new conversation starts with it, so details too small for the memory docs are not lost.
 */
export function recentStory(log, maxChars = 40000) {
  const lines = [];
  let size = 0;
  for (let i = log.length - 1; i >= 0; i--) {
    const { who, text } = log[i];
    const line = `${who === "gm" ? "GM" : who === "you" ? "Player" : "Page"}: ${text}`;
    size += line.length + 2;
    if (size > maxChars && lines.length) break;
    lines.unshift(line);
  }
  return lines.join("\n\n");
}

/** Splits story text at its card links, [Card Name] or [Card Name|words], into strings and {card, words}. */
export function storyParts(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(/\[([^\]|\n]{2,160})(?:\|([^\]\n]{1,160}))?\]/g)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ card: m[1].trim(), words: (m[2] || m[1]).trim() });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
/** Story text as read while it is still being written: links show only their words, and an unfinished one waits. */
export function storyText(text) {
  return storyParts(text).map((x) => x.words ?? x).join("").replace(/\[[^\]\n]{0,320}$/, "");
}

/** The "text" value of a narrate call whose JSON is still arriving. The SDK leaves a string out until it is complete. */
export function partialText(json) {
  const body = /^\s*\{\s*"text"\s*:\s*"((?:[^"\\]|\\u[0-9a-fA-F]{4}|\\[^u])*)/.exec(json)?.[1];
  if (!body) return "";
  try { return JSON.parse(`"${body}"`); } catch { return ""; } // invalid so far: the full text still shows at the end
}

/** True when a reply really narrates. Short text next to tool calls is only a remark ("Setting the scene…"). */
function narrates(content) {
  const tools = content.some((b) => b.type === "tool_use");
  return spokenText(content.filter((b) => b.type === "tool_use")) !== "" || spokenText(content).length >= (tools ? 120 : 1);
}

/** The result for a tool call whose real result was lost. */
function lostResult(use) {
  return HANDOVER.has(use.name)
    ? { type: "tool_result", tool_use_id: use.id, content: "shown" }
    : { type: "tool_result", tool_use_id: use.id, is_error: true, content: "The page was reloaded before this finished. Ask again if it still matters." };
}

/**
 * Claude rejects a conversation unless every tool call is answered exactly once, in the very next message.
 * Fixes saved conversations that break this, in place; healthy ones are left untouched. A last message with
 * open tool calls is not damage: the GameMaster answers those itself. Returns true when something changed.
 */
export function repairHistory(messages) {
  const known = new Map();
  for (const m of messages) for (const b of Array.isArray(m.content) ? m.content : []) {
    if (b.type === "tool_result" && !known.has(b.tool_use_id)) known.set(b.tool_use_id, b);
  }
  let changed = false;
  for (let i = 0; i < messages.length; i++) {
    const uses = toolUses(messages[i - 1]);
    if (messages[i].role !== "user") {
      if (!uses.length) continue;
      messages.splice(i, 0, { role: "user", content: [] }); // the answers are missing altogether
    }
    const msg = messages[i];
    if (!Array.isArray(msg.content)) {
      if (!uses.length) continue;
      msg.content = [{ type: "text", text: msg.content }];
    }
    const results = msg.content.filter((b) => b.type === "tool_result");
    const ids = new Set(results.map((b) => b.tool_use_id));
    if (results.length === uses.length && uses.every((u) => ids.has(u.id))) continue;
    const answers = uses.map((u) => results.find((b) => b.tool_use_id === u.id) || known.get(u.id) || lostResult(u));
    const rest = msg.content.filter((b) => b.type !== "tool_result");
    msg.content = [...answers, ...rest];
    if (!msg.content.length) msg.content = [{ type: "text", text: "(continue)" }];
    changed = true;
  }
  return changed;
}

const SILENT = "The GM set the scene but did not describe it. Ask it to narrate, or pick an action.";
const NARRATE = "The player has seen no narration from you for this moment, only the table. Call narrate with it now, without mentioning this reminder, together with offer_actions.";

export class GameMaster {
  /** openTestId: the call_test the player had not finished when the page closed; resume() picks it up. */
  constructor({ apiKey, model, effort, system, messages, held, partial, openTestId, handlers }) {
    this.configure({ apiKey, model, effort });
    this.system = system;
    this.messages = messages; // persisted by the app; only ever appended to, except to repair a damaged save
    this.h = handlers;
    this.heldResults = [];
    this.partialResults = []; // results so far for the current turn's tool calls, saved so a reload does not lose them
    this.busy = false;
    repairHistory(messages);
    // A reload can leave the last assistant turn with tool calls that never got results.
    const uses = toolUses(messages[messages.length - 1]);
    const saved = [...(held || []), ...(partial || [])];
    this.canResume = !!openTestId && uses.some((u) => u.id === openTestId);
    this.acceptedId = this.canResume ? openTestId : null; // passed validation when it was called, perhaps by an older version
    if (this.canResume) this.partialResults = saved.filter((r) => uses.some((u) => u.id === r.tool_use_id));
    else this.heldResults = uses.map((u) => saved.find((r) => r.tool_use_id === u.id) || lostResult(u));
  }

  /** Changes the key, model or effort. Safe while the GM is replying or a test is open: it applies from the next request. */
  configure({ apiKey, model, effort }) {
    this.client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
    this.model = model;
    this.effort = effort;
  }

  /** Sends a player turn: any tool results held from offer_actions, then the player's text. */
  async say(text) {
    const content = [...this.heldResults, { type: "text", text }];
    this.heldResults = [];
    this.messages.push({ role: "user", content });
    this.h.onSave();
    return this.run();
  }

  /** Re-sends after a failed request, without adding a message. */
  retry() { return this.run(); }

  /** Goes on with a turn that a reload interrupted at an open test. `note` reaches the GM with the test's result. */
  resume(note) { this.canResume = false; return this.run(note); }

  async run(resumeNote = null) {
    this.busy = true;
    this.h.onBusy(true);
    try {
      if (resumeNote != null) {
        const results = await this._runTools(toolUses(this.messages[this.messages.length - 1]));
        this._pushResults([...results, { type: "text", text: resumeNote }]);
      }
      let narrated = false, reminded = false;
      for (let step = 0; step < 12; step++) {
        const msg = await this._request();
        if (narrates(msg.content)) narrated = true;
        this.messages.push({ role: "assistant", content: msg.content });
        this.h.onSave();
        if (msg.stop_reason === "refusal") {
          this.h.onNotice("The GM declined to continue this scene. Try describing your action differently.");
          // A refused turn cannot be continued; drop it so the next player message starts clean.
          this.messages.pop();
          return;
        }
        if (msg.stop_reason === "max_tokens") {
          this.h.onNotice("The GM's reply was cut off. Send a message to continue.");
          if (msg.content.some((b) => b.type === "tool_use")) this.messages.pop();
          return;
        }
        const uses = toolUses({ role: "assistant", content: msg.content });
        if (msg.stop_reason !== "tool_use" || uses.length === 0) {
          if (!msg.content.length) { this.messages.pop(); this.h.onSave(); } // Claude rejects empty messages in the history
          if (narrated) return;
          if (reminded) { this.h.onNotice(SILENT); return; }
          reminded = true;
          this._pushResults([{ type: "text", text: NARRATE }]);
          continue;
        }
        const results = await this._runTools(uses);
        if (uses.some((u) => u.name === "call_test")) narrated = false; // the outcome still has to be told
        if (uses.every((u) => HANDOVER.has(u.name)) && uses.some((u) => u.name === "offer_actions")) {
          if (!narrated && !reminded) {
            reminded = true;
            this._pushResults(results.map((r) => ({ ...r, is_error: true, content: NARRATE })));
            continue;
          }
          if (!narrated) this.h.onNotice(SILENT);
          // Nothing for the GM to react to yet: hand the turn to the player and send these results with their next message.
          this.heldResults = results;
          this.partialResults = [];
          this.h.onSave();
          return;
        }
        this._pushResults(results);
      }
      this.h.onNotice("The GM took many steps in a row and paused. Send a message to continue.");
    } finally {
      this.busy = false;
      this.h.onBusy(false);
    }
  }

  /** Runs a turn's tool calls in order, skipping any that already have a saved result. */
  async _runTools(uses) {
    for (const use of uses) {
      if (this.partialResults.some((r) => r.tool_use_id === use.id)) continue;
      this.partialResults.push(await this._runTool(use));
      this.h.onSave();
    }
    return [...this.partialResults];
  }

  _pushResults(content) {
    this.messages.push({ role: "user", content });
    this.partialResults = [];
    this.h.onSave();
  }

  async _request() {
    const params = {
      model: this.model,
      max_tokens: 16000,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      tools: TOOLS,
      messages: this.messages,
      // Saved reasoning is bound to the system prompt it was made with. When the rulebook or GM guide changes
      // between sessions, drop the stale reasoning instead of failing the whole campaign.
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      output_config: { effort: this.effort },
      cache_control: { type: "ephemeral" },
      betas: ["thinking-binding-controls-2026-08-01"],
    };
    if (this.model !== "claude-haiku-5-5") {
      // Server-side fallback: if a safety classifier declines, the API retries on a fallback model in the same call.
      params.betas.push("server-side-fallback-2026-07-01");
      params.fallbacks = "default";
    }
    this.h.onAssistantStart();
    const stream = this.client.beta.messages.stream(params);
    stream.on("text", (delta) => this.h.onText(delta));
    // Show narration as it is written: pass on whatever the narrate call's text has grown by.
    let tool = null, json = "", shown = 0;
    stream.on("streamEvent", (e) => {
      if (e.type === "content_block_start") { tool = e.content_block.name ?? null; json = ""; shown = 0; }
      if (tool !== "narrate" || e.type !== "content_block_delta" || e.delta.type !== "input_json_delta") return;
      json += e.delta.partial_json;
      const text = partialText(json);
      if (text.length > shown) { this.h.onText(text.slice(shown)); shown = text.length; }
    });
    const msg = await stream.finalMessage();
    this.h.onAssistantDone(msg);
    this.h.onUsage?.(msg.usage);
    return msg;
  }

  async _runTool(use) {
    const tool = TOOLS.find((t) => t.name === use.name);
    let input = use.input;
    if (typeof input === "string") { try { input = JSON.parse(input); } catch { input = null; } }
    const err = !tool ? `Unknown tool ${use.name}` : use.id === this.acceptedId ? null : validateInput(tool, input);
    if (err) return { type: "tool_result", tool_use_id: use.id, is_error: true, content: `INVALID_INPUT: ${err}` };
    try {
      const out = await this.h.tools[use.name](input, use.id);
      return { type: "tool_result", tool_use_id: use.id, content: typeof out === "string" ? out : JSON.stringify(out) };
    } catch (e) {
      return { type: "tool_result", tool_use_id: use.id, is_error: true, content: String(e.message || e) };
    }
  }
}

const CHARACTER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["campaign_name", "story_so_far", "name", "level", "mana_cost", "power", "toughness", "keywords", "art_card", "grimoire", "reserve", "hp", "max_hp", "treasure", "critical_success", "critical_failure", "notes"],
  properties: {
    campaign_name: { type: "string", description: "Campaign title if the files give one, else empty." },
    story_so_far: { type: "string", description: "Two or three sentences: where the story stands now, in the files' language." },
    name: { type: "string" },
    level: { type: "integer", description: "1 to 8. Equals the CMC of the mana cost." },
    mana_cost: { type: "string", description: "Like {R}{G} or {1}{B}." },
    power: { type: "integer" },
    toughness: { type: "integer" },
    keywords: { type: "array", items: { type: "string" } },
    art_card: { type: "string", description: "Exact English name of a real Magic card used as the character's picture, if any, else empty." },
    grimoire: { type: "array", items: { type: "string" }, description: "The 20-card deck: exact English card names, one entry per copy. Never include the Character Card (the character itself, or the card used for its art): it lives in the Command Zone, not the deck." },
    reserve: { type: "array", items: { type: "string" } },
    hp: { type: "integer", description: "Current HP, 0 if not stated." },
    max_hp: { type: "integer", description: "Maximum HP, 0 if not stated." },
    treasure: { type: "integer" },
    critical_success: { type: "string", description: "Card name, Sol Ring if not stated." },
    critical_failure: { type: "string", description: "Card name, Wastes if not stated." },
    notes: { type: "string", description: "Anything you could not map, or values you had to guess, in one or two sentences." },
  },
};

/** One structured-output call: reads the player's own character sheet and campaign log into the setup form's fields. */
export async function extractCharacter({ apiKey, model, characterText, logText }) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const msg = await client.messages.create({
    model,
    max_tokens: 8000,
    thinking: { type: "adaptive" },
    output_config: { effort: "low", format: { type: "json_schema", schema: CHARACTER_SCHEMA } },
    system: "You read a player's notes from a tabletop RPG played with Magic: The Gathering cards and fill in their character for a virtual table. The character is a Character Card (older notes say Living Card) in the Command Zone and is never one of the 20 Grimoire cards. Copy what the notes say; translate card names to their exact English Magic card names. When a value is missing, use the default described in the schema and say so in notes. Do not invent cards the notes do not mention.",
    messages: [{ role: "user", content: `<character_sheet>\n${characterText}\n</character_sheet>\n<campaign_log>\n${logText.slice(-30000)}\n</campaign_log>` }],
  });
  if (msg.stop_reason === "refusal") throw new Error("Claude declined to read these files.");
  const text = msg.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error("Claude returned no character.");
  return JSON.parse(text);
}

export function describeApiError(e) {
  if (e instanceof Anthropic.AuthenticationError) return "Your Claude API key was rejected. Check it in Settings.";
  if (e instanceof Anthropic.PermissionDeniedError) return "This API key cannot use the selected model.";
  if (e instanceof Anthropic.RateLimitError) return "Claude's rate limit was reached. Wait a moment and retry.";
  if (e instanceof Anthropic.BadRequestError) return `Claude rejected the request: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return "Could not reach Claude. Check your connection and retry.";
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ""}: ${e.message}`;
  return String(e?.message || e);
}
