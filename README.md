# The Gathering System

### ▶ [Play it here: pliniosilveira.github.io/the-gathering-system](https://pliniosilveira.github.io/the-gathering-system/)

A virtual tabletop for a homebrew role-playing game played with real Magic: The Gathering cards.

- **Claude is the Game Master.** It tells the story, puts places and characters on the table as cards, calls for tests and runs combat.
- **Your deck is your character.** Tests are settled by revealing two cards from your 20-card Grimoire. No dice.
- **Your Google Docs can be the campaign's memory.** Share your character sheet and campaign log by link; the GM reads them at the start of each session and gives you its new notes to paste in.
- **Card images come from Scryfall.**

> **Status: MVP.** One player per campaign. It works end to end, but expect rough edges.

## What you need

Only a **Claude API key**. Claude plays the Game Master; you pay Anthropic per use, roughly $0.03 to $0.06 per GM reply with Opus 5.5, less with Sonnet or Haiku.

> **API key:** a secret password that lets a program use your Claude account. Anyone who has it can spend your credit.

1. Sign in at [console.anthropic.com](https://console.anthropic.com) and add some credit under **Billing**.
2. Under **Limits**, set a monthly spend limit you are comfortable with.
3. Under **API keys**, create a key and paste it into the game.

Campaigns are saved in your browser. Clearing the site's data erases them, so download a backup now and then (see [Back up a campaign](#back-up-a-campaign)).

## Import an existing campaign

Already playing? On the campaigns screen, click **Import existing campaign** and give the game:

- your **character sheet** (required),
- your **campaign log** (required),
- your **world notes** (optional).

**From Google Docs (easiest):** in each doc, click **Share → General access → Anyone with the link**, copy the link and paste it into the game. You can also upload a `.txt`/`.md` file or paste the text.

Claude reads them once (a few cents) and fills in your character: level, mana cost, Power/Toughness, keywords, Grimoire, Reserve, HP and Treasure. **Check every field** before you start: Claude says what it had to guess. Then the GM reads your whole log and picks the story up where it ends.

**How your docs stay up to date**

- The page only *reads* your docs. It never changes them.
- After each scene the GM writes a short note, and the **Campaign memory** button turns into **"1 new note to copy"**. Open it, click **Copy new notes**, paste at the end of your doc, then click **I pasted them**.
- Each time you reopen the campaign, the page reads your docs again, so your own edits reach the GM. Notes you have not pasted yet are kept and still reach the GM.

> Anyone with the link can read a doc shared this way. Don't put anything private in it.

## Back up a campaign

- **Save a copy:** click **Download backup** next to the campaign, or inside **Campaign memory** while you play. You get one `.json` file with everything: story, character, cards, table and memory.
- **Bring it back:** on the campaigns screen, click **Restore from backup** and choose the file. This also moves a campaign to another browser or computer.

Restoring always adds a new campaign; it never replaces one you already have. Your Claude key is not in the file, but your whole story is, so share it only with people you trust.

## How a session goes

1. **Setup:** paste your Claude key and create a campaign: a premise for the GM, your Character Card (level, mana cost, Power/Toughness, keywords) and a 20-card Grimoire. The page checks your deck against the rules (budget, card cap, singleton, critical cards) using Scryfall.
2. **Play:** the GM narrates on the right and places cards on the table. Click a suggested action or type anything. Write in any language: the GM answers in yours.
3. **Tests:** when the GM calls for one, a tray opens on the table. Reveal the cards, choose which one you narrate, use Effort if you want, and confirm. The result goes back to the GM.
4. **Your playmat:** play cards from your hand, track HP, Toughness damage, mana and Treasure, and swap cards with your Reserve. Actions are not buttons: a short guide lists what you can ask for, and you tell the GM, who can refuse a rest or make it cost you. Your table actions are sent to the GM with your next message.
5. **Memory:** at the end of each scene the GM updates three notes saved in your browser: *Campaign log*, *World state* and *Characters*. Click **Campaign memory** to read them. If you imported Google Docs, new notes wait there for you to copy into your docs.

## Privacy and security

- The page has no server. It runs in your browser and talks directly to Anthropic (the GM), Google Docs (your shared docs) and Scryfall (card data).
- Your Claude key stays in your browser. It is sent only to `api.anthropic.com`. Unless you tick **Remember**, it is forgotten when you close the tab. A Content Security Policy blocks the page from talking to any other server.
- Use a key with a spend limit, and do not use this page on a shared computer with **Remember** ticked.
- Google Docs are read through their share link. The game never asks for a Google sign-in or key.

## How it works

| File | What it does |
|---|---|
| `js/rules.js` | The rules engine: tests, affinity, deck budget, damage, rests, combat. No network. |
| `js/gm.js` | The Game Master: Claude Messages API with tools the GM uses to change the table. |
| `js/storage.js` | Campaign storage in the browser, backup files, and reading Google Docs shared by link. |
| `js/scryfall.js` | Card lookups and images, cached in the browser. |
| `js/app.js` | Screens, table, playmat and the test tray. |
| `rules/rulebook.md` | The rulebook for people (v4.7). It has everything needed to play at a physical table, and nothing about this page. |
| `rules/gm-guide.md` | The guide for the AI GM: how to run those rules on this page, with its tools. |

The GM changes the table and speaks to you only through tools (`narrate`, `set_location`, `place_card`, `update_card`, `call_test`, `set_combat`, `start_player_turn`, `recover`, `adjust_player`, `set_player`, `move_player_card`, `give_card`, `write_memory`, `offer_actions`). It never invents a test result: `call_test` waits until you reveal your cards.

The AI GM reads both files in `rules/`. When a rule changes, write the rule itself in the rulebook, in words that work at a physical table, and put anything about tools, buttons or the page in the GM guide.

## Run it on your computer

```bash
python3 -m http.server 4174
```

Then open `http://localhost:4174`. Add `?fake-gm` to the address to play a short scripted scene with no Claude key and no cost.

Run the tests with Node 20 or later:

```bash
npm test
```

## Known limits

- One player per campaign.
- Import reads plain text. Tables and images in your docs are read as text, or skipped.
- Combat is run by the GM from the story; the page does not resolve blocks or keywords for you.
- Advantage on a 3-card reveal asks you which card to return; Disadvantage breaks ties by returning the last card revealed (the rulebook lets the GM choose).
- Very long campaigns start a fresh GM conversation every ~160 messages; the memory docs carry the story across.

## Notice

The Gathering System is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.

Card images and card data are provided by Scryfall. This project is not produced by or endorsed by Scryfall.
