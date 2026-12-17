// Tests for the GM loop: conversations must stay valid across reloads and settings changes.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// js/gm.js loads the Claude SDK from a CDN; give Node an empty stand-in, so nothing here touches the network.
const stub = "data:text/javascript,export default class Anthropic {}";
register("data:text/javascript," + encodeURIComponent(
  `export async function resolve(s, c, next) { return s.startsWith("https://") ? { url: ${JSON.stringify(stub)}, shortCircuit: true } : next(s, c); }`));
const { GameMaster, TOOLS, buildSystem, repairHistory, recentStory, spokenText, storyParts, storyText } = await import("../js/gm.js");

const use = (id, name, input = {}) => ({ type: "tool_use", id, name, input });
const TEST = use("T1", "call_test", { color: "R", dc: 7, mode: "normal", reason: "Jump", briefing: "You try the jump. Red, DC 7." });
const PLACE = use("P1", "place_card", { card_name: "Shock", caption: "x" });
const OFFER = use("O1", "offer_actions", { actions: [{ label: "Go" }] });
const says = (...content) => ({ stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", content });
const text = (t) => ({ type: "text", text: t });
let n = 0;
const tell = (t) => use(`N${++n}`, "narrate", { text: t });
const tick = () => new Promise((r) => setTimeout(r, 5));
const clone = (x) => JSON.parse(JSON.stringify(x));

function makeGm(opts, replies, tools = {}) {
  const noop = () => {};
  const notices = [];
  const gm = new GameMaster({ apiKey: "k", model: "a", effort: "low", system: "s", messages: [], ...opts,
    handlers: { onSave: noop, onBusy: noop, onNotice: (t) => notices.push(t), tools: { offer_actions: () => "shown", narrate: () => "shown", place_card: () => ({ id: "t1" }), ...tools } } });
  gm._request = async () => replies.shift();
  gm.notices = notices;
  return gm;
}

/** Claude's rule: each tool call is answered exactly once, in the next message, and nothing else is answered. */
function assertValid(messages) {
  messages.forEach((m, i) => {
    const asked = messages[i - 1]?.role === "assistant" ? messages[i - 1].content.filter((b) => b.type === "tool_use").map((b) => b.id) : [];
    const answered = m.content.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
    assert.deepEqual([...answered].sort(), [...asked].sort(), `message ${i}`);
  });
}

test("changing settings while a test is open keeps the conversation valid", async () => {
  let finish;
  const gm = makeGm({}, [says(TEST), says(tell("You land."), OFFER), says(text("ok"))], { call_test: () => new Promise((r) => { finish = r; }) });
  const turn = gm.say("jump");
  await tick();
  gm.configure({ apiKey: "k2", model: "b", effort: "high" });
  finish({ outcome: "success" });
  await turn;
  await gm.say("next");
  assert.equal(gm.model, "b");
  assertValid(gm.messages);
});

test("an open test survives a reload: earlier tools are not run twice and the GM gets the real result", async () => {
  const first = makeGm({}, [says(PLACE, TEST, OFFER)], { call_test: () => new Promise(() => {}) });
  first.say("jump");
  await tick();
  const saved = clone({ messages: first.messages, held: first.heldResults, partial: first.partialResults });

  let placed = 0;
  const gm = makeGm({ ...saved, openTestId: "T1" }, [says(text("You land."))], { place_card: () => { placed++; }, call_test: (_, id) => ({ outcome: "success", id }) });
  assert.equal(gm.canResume, true);
  await gm.resume("memory");
  assert.equal(placed, 0);
  assertValid(gm.messages);
  const answer = gm.messages[2].content;
  assert.deepEqual(answer.map((b) => b.tool_use_id || b.text), ["P1", "T1", "O1", "memory"]);
  assert.match(answer[1].content, /success/);
});

test("a finished test's result is kept when the page closes before the turn ends", () => {
  const partial = [{ type: "tool_result", tool_use_id: "T1", content: "success" }];
  const gm = makeGm({ messages: [{ role: "user", content: [text("hi")] }, { role: "assistant", content: [TEST, PLACE] }], partial }, []);
  assert.equal(gm.canResume, false);
  assert.equal(gm.heldResults[0].content, "success");
  assert.equal(gm.heldResults[1].is_error, true);
});

test("repairHistory fixes a conversation damaged by the old Settings bug", () => {
  const r = (id, content = "real") => ({ type: "tool_result", tool_use_id: id, content });
  const messages = [
    { role: "user", content: [text("hi")] },
    { role: "assistant", content: [TEST] },
    { role: "user", content: [r("T1")] },
    { role: "assistant", content: [OFFER] },
    { role: "user", content: [r("T1", "reloaded"), text("next")] },
    { role: "assistant", content: [PLACE] },
    { role: "assistant", content: [text("ok")] },
  ];
  assert.equal(repairHistory(messages), true);
  assertValid(messages);
  assert.equal(messages[2].content[0].content, "real");
  assert.equal(messages[4].content.at(-1).text, "next");
  const before = clone(messages);
  assert.equal(repairHistory(messages), false);
  assert.deepEqual(messages, before);
});

const OFFER2 = { ...OFFER, id: "O2" };
const hidden = { type: "thinking", thinking: "", signature: "x" }; // how Sonnet 5.5 returns text written before a tool call

test("narration and choices together end the turn in one request", async () => {
  const replies = [says(PLACE), says(tell("Fog."), OFFER), says(text("extra"))];
  const gm = makeGm({}, replies);
  await gm.say("start");
  assert.equal(replies.length, 1);
  assert.deepEqual(gm.heldResults.map((r) => r.content), ["shown", "shown"]);
});

test("narration hidden before offer_actions: the GM is asked once to use narrate", async () => {
  const replies = [says(hidden, OFFER), says(tell("Fog."), OFFER2)];
  const gm = makeGm({}, replies);
  await gm.say("start");
  assert.equal(replies.length, 0);
  assert.match(gm.messages[2].content[0].content, /Call narrate/);
  assert.deepEqual(gm.notices, []);
  assertValid(gm.messages.slice(0, -1));
});

test("a short remark next to tool calls is not narration; a long one is", async () => {
  const short = [says(text("Setting the scene."), OFFER), says(tell("Fog."), OFFER2)];
  await makeGm({}, short).say("start");
  assert.equal(short.length, 0);
  const long = [says(text("Fog rolls in. ".repeat(12)), OFFER), says(text("extra"))];
  await makeGm({}, long).say("start");
  assert.equal(long.length, 1);
});

test("a GM that stays silent is not asked forever, and the player is told", async () => {
  const gm = makeGm({}, [says(hidden, OFFER), says(hidden, OFFER2)]);
  await gm.say("start");
  assert.equal(gm.notices.length, 1);
  assert.equal(gm.heldResults[0].content, "shown");
});

test("narration before a test does not count for its outcome", async () => {
  const replies = [says(tell("You jump."), TEST), says(OFFER), says(tell("You land."), OFFER2)];
  await makeGm({}, replies, { call_test: () => "success" }).say("jump");
  assert.equal(replies.length, 0);
});

test("empty replies never stay in the history", async () => {
  for (const replies of [[says(), says(text("Fog."))], [says(tell("Fog.")), says()]]) {
    const gm = makeGm({}, replies);
    await gm.say("start");
    assert.ok(gm.messages.every((m) => m.content.length));
    assert.deepEqual(gm.notices, []);
  }
});

test("spokenText joins narrate calls and text in order and ignores the rest", () => {
  assert.equal(spokenText([hidden, text("One. "), PLACE, tell("Two."), tell(" ")]), "One.\n\nTwo.");
});

test("narration streams into the log as it is written", async () => {
  const gm = new GameMaster({ apiKey: "k", model: "claude-sonnet-5-5", effort: "low", system: "s", messages: [],
    handlers: { onAssistantStart() {}, onAssistantDone() {}, onText: (d) => seen.push(d) } });
  const seen = [], on = {};
  const start = (name) => on.streamEvent({ type: "content_block_start", content_block: { type: "tool_use", name } });
  gm.client = { beta: { messages: { stream: () => ({ on: (k, fn) => { on[k] = fn; }, finalMessage: async () => {
    const json = (partial_json) => on.streamEvent({ type: "content_block_delta", delta: { type: "input_json_delta", partial_json } });
    start("narrate"); json(""); json('{"te'); json('xt": "The fog'); json("\\"); json('"s\\" \\u00'); json('e9"}');
    start("place_card"); json('{"text": "no"}');
    start("narrate"); json('{"text":"Night."}');
    return says(text("x"));
  } }) } } };
  await gm._request();
  assert.deepEqual(seen, ["The fog", "\"s\" ", "\u00e9", "Night."]);
});

test("a test called without a briefing is sent back, but one already open still resumes", async () => {
  const { briefing, ...old } = TEST.input;
  const OLD = use("T9", "call_test", old);
  let asked = 0;
  const tools = { call_test: () => { asked++; return "success"; } };
  const fresh = makeGm({}, [says(OLD), says(tell("Again."), OFFER)], tools);
  await fresh.say("jump");
  assert.equal(asked, 0);
  assert.match(fresh.messages[2].content[0].content, /briefing is required/);

  const messages = [{ role: "user", content: "jump" }, { role: "assistant", content: [OLD] }];
  const saved = makeGm({ messages, openTestId: "T9" }, [says(tell("You land."), OFFER)], tools);
  await saved.resume("memory");
  assert.equal(asked, 1);
  assert.equal(saved.messages[2].content[0].content, "success");
});

test("story links show their words and keep the card; unfinished ones wait while streaming", () => {
  assert.deepEqual(storyParts("[Duskwatch Recruiter|Dois vigias] guardam [Kessig Wolf Run]."),
    [{ card: "Duskwatch Recruiter", words: "Dois vigias" }, " guardam ", { card: "Kessig Wolf Run", words: "Kessig Wolf Run" }, "."]);
  assert.equal(storyText("[Duskwatch Recruiter|Dois vigias] e [Shock"), "Dois vigias e ");
  assert.equal(storyText("[Shock|um raio"), "");
  assert.deepEqual(storyParts("plain"), ["plain"]);
});

test("the rulebook is for people at a table; the GM guide is for the AI and names only real tools", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (f) => readFile(new URL(`../rules/${f}`, import.meta.url), "utf8");
  const [rulebook, guide] = [await read("rulebook.md"), await read("gm-guide.md")];
  const names = TOOLS.map((t) => t.name);
  const fields = new Set(["table_state", "player_actions", ...JSON.stringify(TOOLS).match(/[a-z]+(?:_[a-z]+)+/g)]);
  assert.deepEqual(rulebook.match(/[a-z]+_[a-z_]+|\b(?:tool|click|button|web ?page|browser|playmat|app|AI)\b/gi), null, "no page or tool wording in the rulebook");
  for (const n of names) assert.ok(guide.includes(n), `the guide explains ${n}`);
  const known = ["player_narration", "flavor_card", "player_adjustment", "adjustment_reason", "power_with_equipment", "toughness_with_equipment", "campaign_log", "world_state", "commander_tax", "recent_story"];
  for (const w of guide.match(/[a-z]+(?:_[a-z]+)+/g)) assert.ok(fields.has(w) || known.includes(w), `the guide names something that does not exist: ${w}`);
  const system = buildSystem(guide, rulebook);
  assert.ok(system.includes(guide.trim()) && system.endsWith(rulebook));
});

test("a cleared conversation starts from the latest story, word for word and oldest first", () => {
  const log = [{ who: "gm", text: "Old scene." }, { who: "you", text: "Abro a porta." }, { who: "sys", text: "Short Rest." }, { who: "gm", text: "A porta range." }];
  assert.equal(recentStory(log), "GM: Old scene.\n\nPlayer: Abro a porta.\n\nPage: Short Rest.\n\nGM: A porta range.");
  assert.equal(recentStory(log, 40), "Page: Short Rest.\n\nGM: A porta range."); // whole entries only, newest kept
  assert.equal(recentStory([{ who: "gm", text: "x".repeat(50) }], 10).length, 54); // never empty
  assert.equal(recentStory([]), "");
});
