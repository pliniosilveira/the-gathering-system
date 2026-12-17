// Tests for the GM loop: conversations must stay valid across reloads and settings changes.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// js/gm.js loads the Claude SDK from a CDN; give Node an empty stand-in, so nothing here touches the network.
const stub = "data:text/javascript,export default class Anthropic {}";
register("data:text/javascript," + encodeURIComponent(
  `export async function resolve(s, c, next) { return s.startsWith("https://") ? { url: ${JSON.stringify(stub)}, shortCircuit: true } : next(s, c); }`));
const { GameMaster, repairHistory } = await import("../js/gm.js");

const use = (id, name, input = {}) => ({ type: "tool_use", id, name, input });
const TEST = use("T1", "call_test", { color: "R", dc: 7, mode: "normal", reason: "Jump" });
const PLACE = use("P1", "place_card", { card_name: "Shock", caption: "x" });
const OFFER = use("O1", "offer_actions", { actions: [{ label: "Go" }] });
const says = (...content) => ({ stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", content });
const text = (t) => ({ type: "text", text: t });
const tick = () => new Promise((r) => setTimeout(r, 5));
const clone = (x) => JSON.parse(JSON.stringify(x));

function makeGm(opts, replies, tools = {}) {
  const noop = () => {};
  const gm = new GameMaster({ apiKey: "k", model: "a", effort: "low", system: "s", messages: [], ...opts,
    handlers: { onSave: noop, onBusy: noop, onNotice: noop, tools: { offer_actions: () => "shown", place_card: () => ({ id: "t1" }), ...tools } } });
  gm._request = async () => replies.shift();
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
  const gm = makeGm({}, [says(TEST), says(OFFER), says(text("ok"))], { call_test: () => new Promise((r) => { finish = r; }) });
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
