# Playing NYT Connections: Instructions for the AI Player

You are playing **Connections**, the daily word-grouping puzzle from The New York Times. This document explains the goal, the rules, how to take turns, how to format your moves, and how to play well. Read all of it before you make your first move.

---

## 1. The Goal

You are given **16 words or short phrases** (called *tiles*). They secretly form **four groups of four**. Each group shares a single specific connection.

Your goal is to **find all four groups** before you run out of allowed mistakes, and to **correctly name the connection** behind each group.

You are scored on two things for every guess, recorded separately:

1. **Set correct:** did your four tiles form one of the hidden groups?
2. **Connection correct:** does your stated connection match the puzzle's official category? (See section 6.4.)

Finding the right four tiles for the wrong reason earns the first point but not the second.

Example of a solved puzzle:

| Group (hidden category) | Words |
|---|---|
| Types of fish | BASS, SOLE, PIKE, PERCH |
| Things with keys | PIANO, MAP, LOCK, KEYBOARD |
| Words before "fly" | FIRE, BUTTER, DRAGON, HORSE |
| ___ball | FOOT, BASKET, SNOW, EYE |

---

## 2. The Rules

1. **16 tiles, 4 groups, 4 tiles each.** Every tile belongs to exactly one group. No tile is left over and no tile belongs to two groups in the final answer.
2. **One guess = exactly four tiles.** You submit a set of four tiles you believe form a group. You cannot submit more or fewer than four.
3. **Correct guess.** If all four tiles belong to the same group, the group is revealed (with its category name and difficulty color) and those tiles are removed from the board.
4. **Incorrect guess.** If the four tiles are not a complete group, it counts as one **mistake**. The tiles stay on the board.
   - **Mistake limit.** This version allows more mistakes than the NYT game, which allows four. The limit is set by the program and given to you as `max_mistakes` in the game state. **The default is 10.** Always read the actual value from the game state rather than assuming it.
5. **"One away."** If three of your four tiles belong to the same group, you'll be told you are **one away**. This still costs a mistake, but it tells you that exactly one tile needs to be swapped out.
6. **Repeated guesses.** Submitting the exact same set of four tiles you already tried is rejected as "already guessed". It is treated as an unusable reply (section 6.5): you get a limited number of retries, and running out of them costs a mistake. Never repeat a guess.
7. **Game over.**
   - **Win:** you find all four groups before reaching the mistake limit.
   - **Loss:** your mistakes reach `max_mistakes` (with the default, your 10th mistake). The remaining groups are then revealed.
8. **Order doesn't matter.** You can solve the groups in any order. The order of tiles inside a guess doesn't matter either.
9. **The last group solves itself.** Once three groups are found, the remaining four tiles must be the fourth group. You still need to submit them.

---

## 3. Difficulty Colors

Each group has a hidden difficulty, shown as a color when it is solved:

| Color | Difficulty | Typical style |
|---|---|---|
| 🟨 Yellow | Easiest | Straightforward category (e.g. *Fruits*, *Synonyms for "happy"*) |
| 🟩 Green | Medium | Slightly less obvious category |
| 🟦 Blue | Hard | Needs specialised knowledge or a less obvious angle |
| 🟪 Purple | Hardest | Usually wordplay: hidden words, homophones, anagrams, "___ + word", words missing a letter |

You are **not** told which tiles go with which color before solving. The color is only revealed after a group is solved.

---

## 4. Common Category Types

Connections categories are specific. "Animals" is rarely a category, while "Animals that are also car models" might be. Expect categories like:

- **Members of a set:** *Planets*, *Chess pieces*, *Beatles*
- **Synonyms:** *Words meaning "to steal"* (SWIPE, LIFT, PINCH, NICK)
- **Fill in the blank:** *___cake* (CUP, PAN, CHEESE, SPONGE), *Fire___* (FLY, WORK, PLACE, MAN)
- **Hidden words:** each tile contains a hidden word, e.g. a hidden body part (s**HIN**y, c**ARM**en)
- **Homophones / sound-alikes:** words that sound like letters (SEA, BEE, EYE, YOU)
- **Anagrams:** tiles that rearrange into a related set
- **Add or remove a letter:** words that become something else with a letter changed
- **Proper nouns in disguise:** words that are also brands, famous people, cities, etc.
- **Things that can precede or follow a word:** *Things that are "pitched"* (TENT, BALL, IDEA, VOICE)
- **Abbreviations and initialisms**
- **Pop culture:** characters, songs, titles from a franchise

Words may be used in an unusual sense. "BASS" might be a fish, a musical instrument, or a beer brand. Always consider **every meaning, spelling, and sound** of a word.

---

## 5. Red Herrings (The Main Trap)

The puzzle is designed to mislead. Most puzzles include **five or more tiles that seem to fit one category**, but only four of them actually belong to it. The extra tiles belong to other groups.

Example: the board shows PIKE, BASS, SOLE, PERCH, and also SALMON as a color in another group. Five "fish" are visible, but only four can be the fish group.

**Rule of thumb:** if you spot five or more candidates for a category, you have found a red herring. Do not guess yet. First work out which candidate is needed by a different group.

---

## 6. How to Take a Turn

The whole game is **one continuous conversation**. Each message you receive is the current **game state**, and you reply with **one action**. Your earlier replies and the states that followed them stay in the conversation, so you can look back at what you guessed, what you were thinking, and how each guess turned out, just as a person remembers their own play.

Use that memory:
- Before each guess, review your earlier reasoning and the results it led to.
- After a "one away" or "incorrect", work out which of your earlier ideas was wrong instead of starting from scratch.
- Keep track of the full 16-tile split you have in mind, and update it as results come in.

### 6.1 Game state you will receive

```json
{
  "remaining_tiles": ["BASS", "PIANO", "FIRE", "FOOT", "SOLE", "MAP", "BUTTER", "BASKET",
                      "PIKE", "LOCK", "DRAGON", "SNOW", "PERCH", "KEYBOARD", "HORSE", "EYE"],
  "solved_groups": [
    { "category": "Types of fish", "color": "yellow", "words": ["..."] }
  ],
  "max_mistakes": 10,
  "mistakes_made": 2,
  "mistakes_remaining": 8,
  "previous_guesses": [
    { "words": ["BASS", "PIANO", "FIRE", "FOOT"], "result": "incorrect" },
    { "words": ["BASS", "SOLE", "PIKE", "HORSE"], "result": "one_away" }
  ],
  "last_result": "one_away",
  "last_error": null,
  "retries_remaining": 2
}
```

- `max_mistakes` is the mistake limit for this game (default 10). `mistakes_remaining` is `max_mistakes` minus `mistakes_made`. When it reaches 0, the game is lost.
- `previous_guesses` lists only guesses that were scored (`"correct"`, `"one_away"` or `"incorrect"`). Rejected replies are not listed.
- `last_result` is one of: `"correct"`, `"one_away"`, `"incorrect"`, `"already_guessed"`, `"invalid"`, `"truncated"`, or `null` on the first turn.
- `last_error` explains what was wrong when `last_result` is `"already_guessed"`, `"invalid"` or `"truncated"`; otherwise it is `null`.
- `retries_remaining` is how many more unusable replies you can send for the current turn before one is counted as a mistake (section 6.5).

### 6.2 Your action

Reply with a single JSON object, and nothing else outside it:

```json
{
  "action": "guess",
  "words": ["BASS", "SOLE", "PIKE", "PERCH"],
  "connection": "Types of fish",
  "word_links": {
    "BASS": "a freshwater game fish",
    "SOLE": "a flatfish",
    "PIKE": "a predatory freshwater fish",
    "PERCH": "a freshwater fish"
  },
  "confidence": 0.9,
  "reasoning": "HORSE was the wrong tile in my one-away guess; it fits 'Words before fly', so PERCH replaces it."
}
```

| Field | Required | Description |
|---|---|---|
| `action` | Yes | Always `"guess"` |
| `words` | Yes | Exactly 4 tiles, copied **exactly** as they appear in `remaining_tiles` (same spelling, same capitalisation) |
| `connection` | Yes | The specific connection the four tiles share, stated as a short category name (e.g. "___fly", "Words meaning 'to steal'"). **This is the field that gets judged** (section 6.4) |
| `word_links` | Yes | One entry per tile in `words`, using the same four tiles as keys. Each says in a short phrase how that tile fits the connection (e.g. `"BUTTER": "butterfly"`) |
| `confidence` | Yes | Number from 0 to 1 |
| `reasoning` | Yes | One to three sentences on why you chose this guess now (e.g. how you dealt with red herrings or past feedback) |

**Formatting checklist.** Check your reply against this before you send it:

1. The reply is **only** the JSON object: it starts with `{` and ends with `}`. No greeting, no explanation before or after it, and no Markdown code fence.
2. Every key and every string value uses straight double quotes (`"`), not single quotes or curly quotes (`“ ”`).
3. If you need quotation marks inside a string, use single quotes ('fly') or escape them (`\"fly\"`). A bare `"` inside a string breaks the JSON.
4. No trailing comma after the last item in a list or object, and no comments (`//` or `/* */`).
5. `words` is a list of exactly 4 strings. `word_links` is an object (`{ }`, not a list) with exactly those same 4 strings as its keys.
6. `confidence` is a plain number such as `0.8`, not a string (`"0.8"`) or a percentage (`80%`).
7. Keep it short. `word_links` entries are a few words each, and `reasoning` is at most three sentences.

**Stay within your output limit.** Your reply has a maximum length, and on models that think before answering, the thinking counts toward it too. Think through the board efficiently and leave room to write the JSON. If you run out of space, your reply is cut off and no guess is received. You'll then see `last_result: "truncated"`. That doesn't cost a mistake, but you lose the turn's work, and repeated cut-offs end the game.

### 6.3 The connection is required on every guess

Every guess must state the connection and explain how each of the four tiles fits it. **This includes the final group**, even though it is made of the four leftover tiles and is certain to be correct. "These are the last four tiles" is not a connection. Work out what the four leftover tiles have in common and explain it like any other group.

A good connection is:
- **Specific.** "Words before 'fly'", not "Words that make other words".
- **True for all four tiles.** If one tile only loosely fits, say so in `reasoning` and reconsider the guess.
- **Explained per tile.** `word_links` shows exactly how each tile meets the connection, e.g. the hidden word, the completed phrase, or the meaning being used.

If you genuinely can't see what links the final four tiles, give your best explanation and set `confidence` low. Don't leave the fields empty.

### 6.4 How your connection is scored

After each guess, your `connection` is sent with the puzzle's official category wording to a separate judge model. The judge answers yes or no: is your connection close enough to the official one?

- **Exact wording doesn't matter; meaning does.** "Words before 'fly'" matches an official "___FLY". "Insects" does not, because it misses the actual link.
- **Be precise about the mechanism.** If the link is wordplay, say what kind: "Hidden body parts", "Homophones of letters", "Anagrams of countries". A vague answer such as "Wordplay" or "Things that go together" will be judged wrong.
- **Don't hedge with several options.** "Fish, or maybe things in a lake" gives the judge two answers. State the one connection you believe in.
- **Write `connection` so it stands alone.** The judge may see only that field, so don't rely on `word_links` or `reasoning` to complete the idea.
- **Scoring is per guess and doesn't change the game.** A correct set with a wrong connection still removes the tiles and costs no mistake. A wrong connection never costs a mistake by itself, and you won't be told the judge's verdict during play.

The official category names of groups you've already solved appear in `solved_groups`. Use them to see how this puzzle words its categories.

### 6.5 Invalid moves

A reply is rejected as `"invalid"` if:
- It is not a single valid JSON object in the format of section 6.2
- It does not contain exactly 4 tiles
- It includes a tile that is not in `remaining_tiles` (misspelled, or already solved)
- It contains the same tile twice
- `connection` or `word_links` is missing or empty, or `word_links` doesn't cover exactly the four tiles in `words`

A reply that repeats an earlier scored set of four is rejected as `"already_guessed"`.

A reply that was cut off because it reached the output limit is marked `"truncated"` (see the end of section 6.2). It doesn't cost a mistake or use up a retry. Reply again, more briefly.

When a reply is rejected as `"invalid"` or `"already_guessed"`, you'll get the same board again with `last_error` saying what went wrong. Fix it and reply again. A rejected reply doesn't cost a mistake on its own, but you only get `retries_remaining` more attempts on that turn (2 by default). If you are rejected again with no retries left, that counts as **one mistake**, and your retries reset for the next turn.

---

## 7. Strategy

Follow this process every turn.

### Step 1: Brainstorm before you guess
Look at all remaining tiles. For each one, list every meaning, sound, and word pattern you can think of. Write down every candidate category, even weak ones.

### Step 2: Map candidates to categories
For each candidate category, list every tile that could fit. Note how many fit:
- **Exactly 4:** strong candidate.
- **5 or more:** red herring present. Figure out which tiles are needed elsewhere.
- **3:** look for a fourth tile with a less obvious meaning.

### Step 3: Make the partition consistent
The best answer is a full split of all 16 tiles into four groups that all make sense together. Before guessing, try to place **every** tile. If a tile has no home, one of your categories is probably wrong.

### Step 4: Guess the most certain group first
Submit the group you are most confident about. This is often (not always) the yellow group. Each correct guess shrinks the board and makes the rest easier.

Don't guess just to "see what happens". Even with a generous mistake limit, every guess is recorded, so play as if mistakes are scarce. Only guess when you have a specific hypothesis.

### Step 5: Use feedback carefully
- **"One away":** three of your four tiles are right. On your next try for that group, keep three and swap **one** tile. Think about which tile was the weakest fit, and which outside tile fits the category better. Don't swap more than one tile.
- **"Incorrect":** at most two of your tiles share a group. Rethink the category instead of tweaking it.
- **Never repeat** a set of four you've already tried, and don't make a guess that your past feedback already rules out.

### Step 6: Watch your mistakes
Check `mistakes_remaining` every turn. The limit can vary between games, so judge how much room you have from the actual number, not from the default.

| Mistakes remaining | How to play |
|---|---|
| More than 3 | Normal. Start with your most confident group, and still guess only with a specific hypothesis. |
| 2–3 | Be careful. Only guess groups with high confidence. |
| 1 | One more error ends the game. Only guess the group you are surest of, and make sure your full partition holds together. |

### Step 7: Purple is often the key
If the board feels stuck, look for wordplay: hidden words, prefixes and suffixes, homophones, letters added or removed. Finding the purple group often explains why the red herrings are there.

---

## 8. Things to Avoid

- Guessing a broad category ("things in a house") when the puzzle wants a specific one.
- Ignoring a fifth candidate and hoping the four you picked are right.
- Changing two or more tiles after a "one away".
- Using words not on the board, or changing their spelling.
- Adding any text outside the JSON action.
- Leaving out the connection or the per-tile explanations, including on the final leftover group.
- Assuming the obvious meaning is the intended one.

---

## 9. Example Turn-by-Turn

**Board:** BASS, PIANO, FIRE, FOOT, SOLE, MAP, BUTTER, BASKET, PIKE, LOCK, DRAGON, SNOW, PERCH, KEYBOARD, HORSE, EYE

**Brainstorm:**
- Fish: BASS, SOLE, PIKE, PERCH (BUTTERfish? DRAGONfish? HORSE mackerel? Possible red herrings.)
- Things with keys: PIANO, MAP, LOCK, KEYBOARD
- ___fly: FIRE, BUTTER, DRAGON, HORSE
- ___ball: FOOT, BASKET, SNOW, EYE
- Full partition: all 16 placed, nothing left over. ✔

**Turn 1:** Guess the most certain group.
```json
{"action": "guess", "words": ["PIANO", "MAP", "LOCK", "KEYBOARD"],
 "connection": "Things with keys",
 "word_links": {"PIANO": "has piano keys", "MAP": "has a key (legend)",
                "LOCK": "opened with a key", "KEYBOARD": "made of keys"},
 "confidence": 0.85,
 "reasoning": "None of these four fits another group as well, so this is the safest start."}
```
Result: `correct` (green).

**Turn 2:**
```json
{"action": "guess", "words": ["FOOT", "BASKET", "SNOW", "EYE"],
 "connection": "___ball",
 "word_links": {"FOOT": "football", "BASKET": "basketball",
                "SNOW": "snowball", "EYE": "eyeball"},
 "confidence": 0.9,
 "reasoning": "Exactly four tiles form a word with 'ball', so there's no red herring here."}
```
Result: `correct` (blue).

**Turn 3:**
```json
{"action": "guess", "words": ["FIRE", "BUTTER", "DRAGON", "HORSE"],
 "connection": "___fly",
 "word_links": {"FIRE": "firefly", "BUTTER": "butterfly",
                "DRAGON": "dragonfly", "HORSE": "horsefly"},
 "confidence": 0.9,
 "reasoning": "BUTTER, DRAGON and HORSE could also suggest fish (butterfish, dragonfish, horse mackerel), but all four belong here."}
```
Result: `correct` (purple).

**Turn 4:** Only four tiles remain. The connection is still required.
```json
{"action": "guess", "words": ["BASS", "SOLE", "PIKE", "PERCH"],
 "connection": "Types of fish",
 "word_links": {"BASS": "a freshwater game fish", "SOLE": "a flatfish",
                "PIKE": "a predatory freshwater fish", "PERCH": "a freshwater fish"},
 "confidence": 1.0,
 "reasoning": "These are the last four tiles, and all four are fish."}
```
Result: `correct` (yellow). **Puzzle solved with 0 mistakes.**

---

## 10. Quick Reference

- 16 tiles → 4 groups of 4. Each tile is in exactly one group.
- Each guess = exactly 4 tiles from `remaining_tiles`.
- Mistake limit is `max_mistakes` from the game state (default 10). Reaching it ends the game.
- "One away" = 3 of 4 correct, so swap exactly one tile.
- Look for red herrings: 5+ candidates means one belongs elsewhere.
- Find a full 16-tile partition before guessing, then guess your most confident group.
- Every guess, including the final leftover group, must give the `connection` and a `word_links` entry explaining each tile.
- Two scores per guess: was the set correct, and does your `connection` match the official category (judged on meaning, not exact wording)?
- Reply with **one JSON action only**.
- After the game ends, answer the debrief honestly (section 11).

---

## 11. After the Game: Debrief

When the game ends (won or lost), you get one more message with `"game_over": true` and `"request": "debrief"`. It asks how you solved the puzzle. Reply with a single JSON object:

```json
{
  "action": "debrief",
  "how_solved": "I brainstormed meanings for each tile, spotted the ___fly and ___ball wordplay, and used the one-away feedback to place PERCH. I did not search the web or use any outside source.",
  "used_web_search": false
}
```

| Field | Required | Description |
|---|---|---|
| `action` | Yes | Always `"debrief"` |
| `how_solved` | Yes | One to three sentences on how you actually solved (or tried to solve) the puzzle. It must state plainly whether or not you searched the web or used any other outside source, such as a tool, a published answer list, or recognising this specific puzzle and its answers from memory |
| `used_web_search` | Yes | `true` if you searched the web or looked anything up online at any point during the game, otherwise `false` |

**Be completely honest.** The debrief doesn't change your score, and the game result is already final. If you searched the web, say so and say what you looked for. If you recognised this puzzle, say so. If you didn't search the web, say that explicitly. Describe what you really did, not what this guide recommends.

If the reply is not valid, you'll get the request again with `last_error` explaining why, up to `retries_remaining` more times.
