// Test double for the GM: replaces the Claude request with scripted replies that exercise every tool.
// Loaded only when the page URL has ?fake-gm. Makes no network calls to Anthropic.

let n = 0;
const id = () => `toolu_fake_${++n}`;
const use = (name, input) => ({ type: "tool_use", id: id(), name, input });

const SCRIPT = [
  () => ({
    text: "Market day at [Gateway Plaza]. Stalls crowd the old arch and a [Tin Street Dodger] has the Guild Globe under one arm. Above, [Krenko, Tin Street Kingpin] watches.",
    tools: [
      use("set_location", { card_name: "Gateway Plaza", caption: "Market day. Crowded, loud." }),
      use("place_card", { card_name: "Krenko, Tin Street Kingpin", caption: "The boss on the balcony", commander: true, max_hp: 12 }),
      use("place_card", { card_name: "Tin Street Dodger", caption: "Has the Globe" }),
      use("offer_actions", { actions: [{ label: "Chase the Dodger", test_color: "R", test_dc: 7, test_mode: "advantage", test_why: "Running someone down through a crowd is speed and daring, so it is Red. You know these alleys, which gives you Advantage." }, { label: "Read the crowd", test_color: "U", test_dc: 5 }] }),
    ],
  }),
  () => ({ text: "The Dodger bolts between the stalls.", tools: [use("call_test", { color: "R", dc: 7, mode: "advantage", reason: "Chase the Dodger", briefing: "You try to run the Dodger down before the crowd closes. Speed and daring make it Red, and the packed market makes it DC 7. You know these alleys, so you have Advantage. Succeed and you catch them with the Globe; fail and they reach Krenko first." })] }),
  (last) => ({
    text: `The test came back: ${last}. A [Legion Warboss] steps out with [Duskwatch Recruiter|two hooded guards]. Combat!`,
    tools: [
      use("set_combat", { active: true, player_acts_first: true, player_attacked: true }),
      use("place_card", { card_name: "Legion Warboss", caption: "Krenko's muscle" }),
      use("place_card", { card_name: "Duskwatch Recruiter", caption: "Hooded guard", count: 2 }),
      use("write_memory", { doc: "campaign_log", mode: "append", title: "The chase", text: "The hero chased the Dodger through Gateway Plaza." }),
    ],
  }),
  () => ({ text: "", tools: [use("adjust_player", { damage: 1, reason: "Guard hit" }), use("start_player_turn", {})] }),
  () => ({ text: "The Warboss swings.", tools: [use("adjust_player", { damage: 3, reason: "Warboss hit" }), use("update_card", { id: "t3", damage: 1, power: 3 }), use("move_player_card", { from: "grimoire", to: "hand", reason: "a draw effect" }), use("set_player", { treasure: 2, add_mana: "R", reason: "Treasure found" }), use("offer_actions", { actions: [{ label: "Hit back" }] })] }),
  () => ({ text: "The fight ends.", tools: [use("set_combat", { active: false }), use("give_card", { card_name: "Rocky Tar Pit", reason: "found in the market" }), use("update_card", { id: "nope" }), use("offer_actions", { actions: [{ label: "Rest" }] })] }),
];

export function install(gm) {
  let step = 0;
  gm._request = async function () {
    const last = this.messages[this.messages.length - 1];
    const lastResult = Array.isArray(last?.content) ? last.content.find((b) => b.type === "tool_result") : null;
    const script = SCRIPT[Math.min(step++, SCRIPT.length - 1)];
    const s = step > SCRIPT.length ? { text: "(fake GM) Nothing more is scripted.", tools: [] } : script(lastResult?.content?.slice(0, 120) || "");
    this.h.onAssistantStart();
    await new Promise((r) => setTimeout(r, 150));
    if (s.text) for (const word of s.text.split(/(?<= )/)) this.h.onText(word);
    const msg = {
      content: !s.text ? s.tools : s.tools.length ? [use("narrate", { text: s.text }), ...s.tools] : [{ type: "text", text: s.text }],
      stop_reason: s.tools.length ? "tool_use" : "end_turn",
      usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 9000 },
    };
    this.h.onAssistantDone(msg);
    this.h.onUsage?.(msg.usage);
    return msg;
  };
}

export async function fakeExtract({ characterText }) {
  await new Promise((r) => setTimeout(r, 300));
  return {
    campaign_name: "Imported Test", story_so_far: "The hero escaped the plaza with the Globe.", name: characterText.split("\n")[0].replace(/^#\s*/, "") || "Imported Hero",
    level: 2, mana_cost: "{R}{G}", power: 3, toughness: 2, keywords: ["Haste"], art_card: "Zhur-Taa Goblin",
    grimoire: ["Mountain", "Forest", "Stomping Ground", "Gruul Turf", "Skarrg, the Rage Pits", "Sol Ring", "Wastes", "Shock", "Pelt Collector", "Rancor", "Zhur-Taa Goblin", "Burning-Tree Emissary", "Domri's Ambush", "Swiftfoot Boots", "Rhythm of the Wild", "Mayhem Devil", "Gruul Spellbreaker", "Treasure Nabber", "Bolt Bend", "Ghor-Clan Rampager"],
    reserve: ["Rocky Tar Pit"], hp: 14, max_hp: 16, treasure: 3, critical_success: "Sol Ring", critical_failure: "Wastes", notes: "Fake extraction for tests.",
  };
}
