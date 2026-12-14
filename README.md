# The Gathering System

A mock virtual tabletop for a homebrew role-playing game that is played with real Magic: The Gathering cards.

**Status: mock.** It is one static page, made to evaluate the look and the flow of a session. The game master is scripted, nothing is saved, and there is one player.

## What is on the page

- **Story table (centre):** the place, the characters and the objects of the scene, as cards. Click a card to mark damage, tap it or remove it.
- **Game Master (right):** tells the scene and offers actions. Each action calls for a test of one color against a difficulty.
- **Destiny test:** reveal the top two cards of your deck, choose which one you narrate, and add them up. No dice.
- **Playmat (bottom):** your character, hit points, mana, battlefield, hand, deck (the Grimoire), graveyard and reserve. Rests and combat turns work.

Card images are loaded from [Scryfall](https://scryfall.com) in your browser. Each card name is looked up once, with a pause between lookups.

## Run it

Open the published page, or serve the folder locally:

```bash
python3 -m http.server 4173
```

Then open `http://localhost:4173`.

## What the real version needs

- A live AI game master in place of the scripted scene.
- Campaign memory that survives between sessions (planned: Google Docs).
- More than one player at the table.
- Advantage, Disadvantage and Forced Breath from the rules.

## Notice

The Gathering System is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.

Card images and card data are provided by Scryfall. This project is not produced by or endorsed by Scryfall.
