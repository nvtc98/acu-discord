# acu-discord: Card Battle Bot

A Discord bot for a dark, story-driven trading-card game. Players follow the story with `/story` (conversations, choices, a map and card duels), collect cards, build a 16-card deck and fight on a 3x3 board. Cards and battles are drawn as images. A second, optional bot on the same deployment only has `/say`.

It runs on **Vercel + Neon** (free plans). Running it as a long-lived process on your own machine or a NAS still works.

## Where it runs

| | |
| --- | --- |
| Production address | <https://acu-discord-seven.vercel.app> |
| Deployed branch | `vercel` (a push to it deploys) |
| Main bot (the game) | Application ID `1556603340857675776` ([Developer Portal](https://discord.com/developers/applications/1556603340857675776/information)) |
| Side bot (`/say` only) | **Evil Eyes**, Application ID `823859055796944907` ([Developer Portal](https://discord.com/developers/applications/823859055796944907/information)) |
| Interactions Endpoint URL, main bot | `https://acu-discord-seven.vercel.app/api/interactions` |
| Interactions Endpoint URL, side bot | `https://acu-discord-seven.vercel.app/api/say` |

Invite link for the main bot:
<https://discord.com/oauth2/authorize?client_id=1556603340857675776&scope=bot+applications.commands>

## Commands

The bot's whole interface is in English.

| Command | What it does |
| --- | --- |
| `/story [restart]` | Begin the story or continue where you left off. `restart` (owner only) erases your progress |
| `/invite [user]` | Invite another player to meet the stranger |
| `/daily` | Once a day: 3 cards and 20 gold. Unlocks after you take your first cards in the story |
| `/collection [user]` | Browse cards, 3 per page |
| `/card <name>` | A card's cost, power and ability |
| `/deck` | Pick the 16 cards you take into battle. Missing slots are filled with borrowed guest cards |
| `/shop` | Spend gold on a random card (100) or a card colour variant (40) |
| `/profile [user]` | Gold, wins and losses |
| `/say <content>` | The bot says exactly what you type, without pinging anyone |
| `/battle [difficulty]` | **Owner only.** Practice battle against the AI. Players fight through `/story` |
| `/dm <message> [user] [user-id]` | **Owner only.** Send a direct message as the bot |
| `/admin summary [user]` | **Owner only.** List players, or look at one |

"Owner" means the application's owner in the Developer Portal, or any member of the owning team.

## The game

**Story.** A stranger asks whether you are one of The Eyes, learns your name, and leads you to The Eyes Of Wisdom, where a book gives your first 16 cards (2 eternal, 4 bargain, 10 common). The road then goes to the land of the Bò Tuôi and the first duel, in a cave, with a tutorial. Progress is saved after every choice. The text is in `src/story/prologue.ts`, the engine in `src/story/engine.ts`.

**Battle.**

- Each side has a 16-card deck and a hand of at most 6. The first player opens with 2 cards, the second with 3, and each turn starts with a draw.
- Energy equals your own turn number, up to 9.
- The board has 3 lanes of 3 cells. A card enters a lane from your edge and pushes the cards ahead of it; a card pushed off the far end is destroyed.
- HP is one shared meter (by default 100, split 50/50). At the end of **every turn** it moves by the difference in total power on the board.
- You win by taking the whole meter. If nobody has after 18 turns, the side with more HP wins.

The design documents are in [docs/superpowers/specs](docs/superpowers/specs). Where they disagree with the code, the code is right: the rules changed after they were written.

## Deploy on Vercel + Neon

Discord sends each command and button press to the deployment as an HTTP request, so nothing has to stay running.

Differences from a long-running bot:

- The bot shows as **online only for about 5 minutes after someone uses it**, offline the rest of the time. Commands and buttons work either way. The function stays alive for that time, which counts against the Vercel plan's monthly quota. `/say` on the side bot does not do this.
- Players, battles and logs are in Postgres. Card art is resized to 640 px wide during the build.
- DM messages people type are **read back later** (at their next button press there, and once a day if `CRON_SECRET` is set). A message deleted before then is not logged.
- The tutorial's **Continue** button is awaited for about 4 minutes, then the board returns by itself. Meanwhile that player's other commands answer "still busy".

### Setup from scratch

1. **Discord:** <https://discord.com/developers/applications> → New Application. Enable **User Install** and **Guild Install** under Installation. No privileged intents are needed.
2. **Vercel:** New Project, import this repository, and set the production branch to `vercel` (Settings → Environments → Production → Branch Tracking).
3. **Neon:** in the project, Storage → add **Neon** (Free plan, region US East, next to the function's `iad1`). It sets `DATABASE_URL`. Realtime and Auth are not needed. Tables are created on first use.
4. **Environment variables** (Production), then **redeploy**:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | set by Neon |
   | `DISCORD_TOKEN` | main bot: Developer Portal → Bot → Reset Token |
   | `DISCORD_PUBLIC_KEY` | main bot: General Information → Public Key |
   | `SAY_PUBLIC_KEY` | side bot's Public Key (only if you use it) |
   | `CRON_SECRET` | optional, any long random text. Enables the daily DM read-back |
   | `BOT_TZ` | optional, default `Asia/Ho_Chi_Minh` |
   | `LOG_CONTENT` | optional, `false` hides message text in logs |

5. **Connect Discord:** General Information → **Interactions Endpoint URL** = `https://<production domain>/api/interactions` → Save. Discord tests the address and refuses to save it if something is wrong.
6. **Register the commands** from your computer (see below): `npm run deploy`.

### Activity (web page inside Discord)

The card battle as a web page inside Discord: cards are dragged into lanes, and every push is animated. The first screen shows the player's progress and deck, starts the story's duel (and practice battles, for the owner), and has a tile for each thing the commands do: the daily pack, the shop, the collection, the deck and a list of all cards. Once `DISCORD_CLIENT_SECRET` is set, every battle is played here: `/battle` and the story's duel only send an **Open the game** button. The battle drawn as images in the chat is on hold and runs only where there is no Activity (without that variable, or with `npm run dev`).

What happens in the Activity goes on in the chat (`src/serverless/activity-chat.ts`): when the duel ends, or the daily pack the story waits for is claimed, the bot sends the next scene to the player's DM. The first duel's lessons are shown in the game, and sent to the DM as well.

Duels between two people in the same running Activity (`src/serverless/activity-duel.ts`, `src/activity/duel.ts`) are hidden: only the application's owner and its team see and play them, until `mayDuel` in `src/serverless/activity-token.ts` lets everyone in. To try one locally, open `?as=owner` and `?as=rival` in two windows.

Music and sounds are synthesised in `src/activity/score.ts`, so there are no audio files; players set the volumes under **Sound**.

The page is `src/activity/` and `public/`, its API is `src/serverless/activity.ts`, `activity-battle.ts` and, for everything between battles, `activity-player.ts`. The server runs the rules; the page only sends moves and never learns the enemy's hand. To work on it without Discord or the real database, run `npm run dev:activity` and open `http://127.0.0.1:3100` (`?as=duel` for the story's duel, `?as=new` for a new player). Set `ACTIVITY_PORT` to use another port.

1. **Vercel:** add `DISCORD_CLIENT_ID` (the main bot's Application ID) and `DISCORD_CLIENT_SECRET` (OAuth2 → Client Secret, keep it as secret as the token), then redeploy.
2. **OAuth2 → Redirects:** add `https://127.0.0.1` and save. Discord requires one; it is not used.
3. **Activities → URL Mappings:** prefix `/`, target `acu-discord-seven.vercel.app` (no `https://`).
4. **Activities → Settings:** turn on **Enable Activities** and tick the supported platforms. Discord adds a **Launch** command; `npm run deploy` keeps it.
5. In Discord, turn on User Settings → Advanced → **Developer Mode**, then open the app from the App Launcher.

Until the Activity is distributed, only the application's owner or members of its developer team can open it.

### Side bot with only `/say`

A second Discord application shares the deployment. It uses no database and no token on Vercel, and keeps no log.

1. Add `SAY_PUBLIC_KEY` on Vercel and redeploy.
2. Set its Interactions Endpoint URL to `https://<production domain>/api/say`.
3. Put `SAY_BOT_TOKEN` and `SAY_CLIENT_ID` in your local `.env`, then run `npm run deploy:say`. This **replaces all of that application's global commands** with `/say`.

### Bringing data over from a NAS

Only if you want to keep old progress. Stop the NAS bot, copy its `data/players.json` and `logs/` to your computer, put `DATABASE_URL` in `.env`, then run `npm run migrate:neon`. Players already in the database are kept unless you add `-- --overwrite`.

### When something is wrong

- **Vercel → project → Logs** shows the error for each request. `Missing environment variable ...` means a variable is missing or you did not redeploy after adding it.
- A request without Discord's signature must get `401` from `/api/interactions` and `/api/say`. A `500` means the function could not start.
- **"Interactions endpoint url could not be verified":** check that you are on the right application, that `/api/interactions` and `/api/say` are not swapped, and that the public key on Vercel belongs to that application.

## Local setup

Needs Node 20.6 or newer (the tests need Node 22).

```bash
cp .env.example .env
```

```bash
npm install
```

Put `DISCORD_TOKEN` and `DISCORD_CLIENT_ID` in `.env`. Both must belong to the same bot.

| Task | Command |
| --- | --- |
| Register the `/` commands | `npm run deploy` |
| Register the side bot's `/say` | `npm run deploy:say` |
| Run the bot as a process (reloads on changes) | `npm run dev` |
| Run the bot as a process (no reload) | `npm start` |
| Tests · type check | `npm test` · `npm run typecheck` |
| Render sample images to `preview/` | `npm run preview` |
| AI vs AI balance games | `npm run simulate` |
| Fix the white background of a Dextrous frame | `npm run frame:cutout -- in.png out.png [layout.json]` |
| Regenerate colour variant frames | `npm run frames:variants` |

Run `npm run deploy` after adding, removing or renaming a command or its options. With `DEV_GUILD_ID` set, commands are registered for that one server only (instant, but not usable in DMs); without it they are global.

**The token is a secret.** Keep it in `.env` and in Vercel's environment variables only. If it leaks, use **Reset Token** and update both.

### Running as a process (local or NAS)

A bot token is served either by a process or by Vercel, not both. To switch a bot back to a process, clear its Interactions Endpoint URL, then run `npm start`. Progress stays where it was made: the process uses `data/players.json`, Vercel uses Neon.

On a Synology NAS: install Node.js, copy the project with `assets/`, create `.env`, run `npm ci --omit=dev`, then add a boot-up task in Control Panel → Task Scheduler:

```bash
cd /volume1/cardbot && npm start >> bot.log 2>&1
```

## Card images

A card is drawn in three layers:

1. **Art:** `assets/cards/<card id>.png` (png, webp or jpg). A missing file gets a placeholder.
2. **Frame:** `assets/frames/variant-<id>.png`, with transparency. A missing variant falls back to `variant-metal.png`, then to a built-in frame.
3. **Text:** name, ability, cost and power, placed by `assets/frames/layout.json`.

Frames are designed in [Dextrous](https://www.dextrous.com.au/decks) at 750 x 1050 (any 5:7 size of at least 480 x 672). Dextrous exports a white background, so run `npm run frame:cutout` on the export. Art file names are listed in [assets/cards/README.md](assets/cards/README.md). Fonts (SIL OFL) are in `assets/fonts/`.

If images cannot be rendered, the bot falls back to text embeds and the game stays playable.

## Logs

Game events (`game` stream) and everything the bot receives and sends (`messages` stream) are recorded: in the `logs` table on Vercel, or in `logs/*.jsonl` files for a process. Read the database in Neon's SQL Editor:

```sql
SELECT ts, type, data FROM logs WHERE stream = 'messages' ORDER BY id DESC LIMIT 50;
```

Logs contain private conversations. Treat them accordingly and tell the people who use the bot that it keeps logs.

## Development

- **Cards:** `src/data/cards.json` is the source of truth. The card id comes from the name, so **renaming a card breaks saved collections**.
- **New ability:** add the type in `src/engine/types.ts`, its rules text in `src/engine/abilities.ts`, its behaviour in `src/engine/rules.ts`, and a test.
- **New command:** add a file in `src/discord/commands/`, list it in `index.ts`, then run `npm run deploy`.
- **Vercel code:** `src/serverless/`, bundled by `scripts/build-vercel.ts` and exposed through `api/`.
