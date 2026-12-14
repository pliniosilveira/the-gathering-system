# The Gathering System

A virtual tabletop for a homebrew role-playing game played with real Magic: The Gathering cards.

- **Claude is the Game Master.** It tells the story, puts places and characters on the table as cards, calls for tests and runs combat.
- **Your deck is your character.** Tests are settled by revealing two cards from your 20-card Grimoire. No dice.
- **Google Docs is the campaign's memory.** After each scene the GM writes what happened into documents in your Google Drive, and reads them back at the start of the next session.
- **Card images come from Scryfall.**

**Play:** https://pliniosilveira.github.io/the-gathering-system/

> **Status: MVP.** One player per campaign. It works end to end, but expect rough edges.

## What you need

| You need | Why | Cost |
|---|---|---|
| A Claude API key | Claude plays the Game Master | Pay per use, roughly $0.03 to $0.06 per GM reply with Opus 5.5, less with Sonnet or Haiku |
| A Google OAuth Client ID (optional) | Lets the page create and edit the campaign docs in your Google Drive | Free |

Without the Google Client ID you can still play: choose **This browser only**, and the campaign is saved in your browser instead.

> **API key:** a secret password that lets a program use your Claude account. Anyone who has it can spend your credit.
>
> **OAuth Client ID:** a public ID that tells Google which app is asking to use your Drive. It is not a secret.

### Get a Claude API key

1. Sign in at [console.anthropic.com](https://console.anthropic.com) and add some credit under **Billing**.
2. Under **Limits**, set a monthly spend limit you are comfortable with.
3. Under **API keys**, create a key and paste it into the game.

### Google Drive setup

You do this once, in about 5 minutes. It creates your own small "app" in Google, so the game can reach your Drive only through you.

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project, for example *Gathering System*.
2. Go to **APIs & Services → Library** and enable three APIs, one at a time: **Google Drive API**, **Google Docs API** and **Google Picker API**.
3. Go to **Google Auth Platform** (also listed as **OAuth consent screen**) and click **Get started**:
   - App name: *The Gathering System*. Support email: yours.
   - Audience: **External**.
   - Contact email: yours. Accept the policy and click **Create**.
4. In **Data access**, click **Add or remove scopes** and add `https://www.googleapis.com/auth/drive.file`. This scope only lets the game see files it created itself, never the rest of your Drive.
5. In **Audience → Test users**, add your own Gmail address (and the address of anyone else who will play with their own Drive).
6. In **Clients**, click **Create client**:
   - Application type: **Web application**.
   - Authorized JavaScript origins: `https://pliniosilveira.github.io` (add `http://localhost:4174` too if you run it on your computer).
   - Click **Create** and copy the **Client ID** (it ends in `.apps.googleusercontent.com`).
7. Paste the Client ID into the game and click **Continue**.

Google will show *"Google hasn't verified this app"*. That is expected for a personal app in testing: click **Continue**. Google sign-in lasts one hour; after that the save indicator turns into **Reconnect Google**.

## Import an existing campaign

Already playing? On the campaigns screen, click **Import existing campaign** and give the game:

- your **character sheet** (required),
- your **campaign log** (required),
- your **world notes** (optional).

For each one you can pick it from Google Drive, upload a `.txt` or `.md` file, or paste the text. Claude reads them once (a few cents) and fills in your character: level, mana cost, Power/Toughness, keywords, Grimoire, Reserve, HP and Treasure. **Check every field** before you start: Claude may have guessed where your notes were unclear, and it tells you what it guessed. Then the GM reads your whole log and picks the story up where it ends.

**Your files stay yours.** If you pick them from Google Drive, the GM keeps writing to those same files, but it only adds new entries at the end. It never replaces or reformats what you wrote. Uploaded or pasted files are copied into a new campaign folder instead.

To pick files from Google Drive, the game needs one more thing from your Google Cloud project, a Google API key:

> **Google API key:** a second, public key that lets the page open Google's file picker. It cannot read your files by itself.

1. In the [Google Cloud console](https://console.cloud.google.com/), open the same project and go to **APIs & Services → Credentials**.
2. Click **Create credentials → API key**, then open the new key to restrict it:
   - Application restrictions: **Websites**, and add `https://pliniosilveira.github.io/*` (and `http://localhost:4174/*` if you run it locally).
   - API restrictions: **Restrict key**, and tick **Google Picker API**.
3. Copy the key and paste it into **Google API key** on the game's first screen.

Without the API key you can still import: download each Google Doc with **File → Download → Plain text (.txt)** and upload it, or paste the text.

## How a session goes

1. **Setup:** paste your key, choose where the memory lives, and create a campaign: a premise for the GM, your Living Card (level, mana cost, Power/Toughness, keywords) and a 20-card Grimoire. The page checks your deck against the rules (budget, card cap, singleton, critical cards) using Scryfall.
2. **Play:** the GM narrates on the right and places cards on the table. Click a suggested action or type anything. Write in any language: the GM answers in yours.
3. **Tests:** when the GM calls for one, a tray opens on the table. Reveal the cards, choose which one you narrate, use Effort if you want, and confirm. The result goes back to the GM.
4. **Your playmat:** play cards from your hand, track HP, Toughness damage, mana and Treasure, take rests, and swap cards with your Reserve. Your table actions are sent to the GM with your next message.
5. **Memory:** at the end of each scene the GM writes to three docs in your campaign folder: *Campaign log*, *World state* and *Characters*. You can edit them by hand; the GM reads them next session.

## Privacy and security

- The page has no server. It runs in your browser and talks directly to Anthropic (the GM), Google Drive (the memory) and Scryfall (card data).
- Your Claude key stays in your browser. It is sent only to `api.anthropic.com`. Unless you tick **Remember**, it is forgotten when you close the tab. A Content Security Policy blocks the page from talking to any other server.
- Use a key with a spend limit, and do not use this page on a shared computer with **Remember** ticked.
- Google access uses the `drive.file` scope: the game sees only the folders and docs it created, plus the files you pick yourself in Google's file picker.

## How it works

| File | What it does |
|---|---|
| `js/rules.js` | The rules engine: tests, affinity, deck budget, damage, rests, combat. No network. |
| `js/gm.js` | The Game Master: Claude Messages API with tools the GM uses to change the table. |
| `js/storage.js` | Campaign storage in Google Drive (or in the browser). |
| `js/scryfall.js` | Card lookups and images, cached in the browser. |
| `js/app.js` | Screens, table, playmat and the test tray. |
| `rules/rulebook.md` | The rulebook the GM follows (v4.1). |

The GM changes the table only through tools (`set_location`, `place_card`, `update_card`, `call_test`, `set_combat`, `adjust_player`, `give_card`, `write_memory`, `offer_actions`). It never invents a test result: `call_test` waits until you reveal your cards.

## Run it on your computer

```bash
python3 -m http.server 4174
```

Then open `http://localhost:4174`. Add `?fake-gm` to the address to play a short scripted scene with no Claude key and no cost.

Run the rules tests with Node 20 or later:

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
