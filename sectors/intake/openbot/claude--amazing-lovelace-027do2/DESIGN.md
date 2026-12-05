# openbot app design

Reading this as: a desktop workspace for people who run AI models on their own PC and keep it open all day. Calm first: the conversation is the brightest thing on screen, the tools sit at the edges, and color is kept for what can be done or is happening. Dial: ENERGY 2 / RHYTHM 2 / MOTION 2.

Direction from the owner:
- A calm workspace, held to the ANTISLOP rules ([miqdadbadjuber/anti-slop](https://github.com/miqdadbadjuber/anti-slop)).
- An orange, anthracite and sky-blue livery. No brand, team or product is named for it, anywhere.
- GPT and Claude connect by signing in where that exists, not only by pasting a key.
- The Tailscale guide is easy to find.
- Power tools: a command palette, shortcuts, pinned chats, search across chats, Markdown export, comparing models.
- A standalone desktop app. The only browser use is opening openbot on your own phone or laptop over Tailscale.

## The website

The website (`site/`) uses three colors only: pitch black `#000`, white `#fff` and orange `#ff8000` (as text on black, `#ff8a1f`). No dark grays are used as surfaces. Cards are told apart by hairlines, not by lighter fills. Light sections are white with black text.

It is built to be played with:
- **Try it:** a copy of the chat with scripted answers, including agents, @ hand-offs, Think, DeepSearch and memory.
- **Permissions:** a switchboard where Coder runs a task against your allow, ask and deny switches.
- **Phone & other PCs:** flip the switch and pair a phone.
- **Power tools:** a keyboard that lights up with the app's shortcuts.
- **Site palette:** Ctrl K or / opens a command palette for the site itself.

**BLUE secret:** ↑ ↑ ↑ ↓ ↓ ↓ B L U E adds a dog-ear to the bottom-right corner. Peel it and the page folds back to show a blueprint, drawn on purpose in drafting blue, white and cyan. Underneath:
- the agents build openbot's layers with a crane;
- they type code at their terminals;
- a clickable plan explains each part of the app, and a message can be sent through it stop by stop;
- spec notes cover the details.

## Decisions and reasons

- **Livery: anthracite surfaces, one orange, sky blue for outlines.** All colors are theme variables in `app/src/index.css`, so every utility follows Dark and Light. Every text and fill pair below passes WCAG AA (4.5:1).
  - **Dark** (the default):
    - background `#0f1012`; surfaces `#16181b` and `#202327`; raised (menus, dialogs) `#1b1e22`
    - ink `#f2f3f5`, muted `#9aa0a8`, faint `#8a9099`
    - lines: ink at 10% and 18%
    - orange `#ff8000` as a fill, with dark text on it (`#0f1012`); orange as text `#ff9a33`
    - sky `#47c7fc`
  - **Light:**
    - background `#f4f4f2`; surfaces `#fafaf9` and `#e6e6e3`; raised `#ffffff`
    - ink `#15171a`, muted `#5b6068`, faint `#5c6169`
    - orange `#ff8000` as a fill, with dark text on it; orange as text `#9e4a00`
    - sky `#006591`
- **One accent per screen.** Orange marks the one main action (the primary button, New chat while you're on a new chat, the send button), the greeting's first words, the current chat's edge in the list and checked items. Pressed chips and the current rail item use a surface fill, not orange.
- **Sky is never a fill.** It draws the rail's icon outlines, the source numbers, the search glyph and the tailnet dots.
- **Status colors only for permissions and real states.**
  - As text: allow `#5cc26e`, ask `#e5b53a`, deny `#f0645c` on dark, and `#276b32` / `#8a6400` / `#b3261e` on light.
  - As fills (the permission switch's thumb, the "fits the card" pill): `#2f7d3b`, `#d9a322`, `#b3261e`.
  - A dot appears only next to a real state. It never glows and never pulses forever.
- **Type: three faces, each with one job.** All are bundled, so the app works offline.
  - **Bricolage Grotesque**, in its condensed display cut, sets one thing: the greeting on an empty chat.
  - **Geist** is for everything people read, screen and section titles included (semibold, slightly tight). Answers are 16 px at line height 1.65.
  - **Geist Mono** sets small labels above lists and fields, and machine facts: model ids, sizes, token counts, timings, shortcuts, paths and code.
- **Sentence case everywhere.** Weight and size do the work.
- **Layout: a workspace in columns.**
  - **Rail** (56 px, left edge): the bot face, New chat, Search and the chat list toggle at the top; Agents, Memory, Connectors and Models in the middle; **Phone & other PCs** and Settings at the bottom. Tooltips carry each shortcut.
  - **Chat list** (260 px, folds with Ctrl B): a search field, then Pinned, Today, This week and Earlier. Typing searches every question and answer on this PC, not only titles, and shows the matching words underlined in orange.
  - **Header bar** (48 px): the chat title, which renames on click; Pin, Compare, Save as Markdown and the side panel toggle.
  - **Conversation**: one column, 760 px at most. The composer is docked at the bottom and keeps its size whether the chat is empty or not, so nothing jumps.
  - **Side panel** (320 px, Ctrl .): Sources, Steps, Files and Memory for the open chat. In the conversation, sources shrink to one line ("4 sources · tailscale.com · …") that opens the panel.
  - **Phone-sized windows**: the rail and list become a drawer behind a menu button; the side panel becomes a sheet from the bottom. Escape closes either.
- **The empty chat** shows the bot face, the greeting, a first-run checklist and three ideas to start with.
  - The checklist is three hairline rows: Get a local model, Connect GPT or Claude, Use openbot on your phone. Each opens where it's done, ticks itself when it is, and the list can be hidden (kept in the `checklist.dismissed` setting).
- **Each screen opens with facts, not cards.** A mono meta line of real facts, a 32 px title, one sentence on what the screen is for. No stat cards.
- **Lists are hairline rows, not boxed cards.** Boxes are kept for things that really are separate: the think block, code, approval cards and the QR code.
- **Buttons are pills whose fill wipes up on hover** (450 ms). Primary: orange with dark text. Secondary: a hairline. Ghost: muted text. Danger: a hairline, wiping to red. Disabled reads as "not yet", never as a faded orange.
- **Rail and list items are 10 px-radius squares**, so the edges of the workspace read as tools and the pills stay for actions.
- **Chips are hairline pills; pressed is a solid ink fill.** Switches follow the same rule. Permission switches color the thumb green, amber or red.
- **Fields are underlined.** Long text gets a hairline box with a 14 px radius.
- **The composer** is a 24 px-radius field with a hairline that grows with its text. Under the text: attach, the agent and personality chips, Think and DeepSearch, the model picker, send. Everything a turn depends on is visible before you press Enter.
- **Power tools.** One table of shortcuts (`app/src/lib/keys.ts`) feeds the key handler, the tooltips, the palette and the shortcuts sheet, so a shortcut reads the same everywhere. ⌘ replaces Ctrl on a Mac.

  | Keys | Action |
  |---|---|
  | Ctrl N | New chat |
  | Ctrl K | Command palette |
  | Ctrl Shift F | Search all chats |
  | Ctrl B | Fold the chat list |
  | Ctrl . | Side panel |
  | Ctrl / | Shortcuts sheet |
  | Esc | Stop the answer |
  | Alt ↑ / Alt ↓ | Previous or next chat |
  | Ctrl Shift C | Copy the last answer |
  | Ctrl Shift P | Pin or unpin the chat |

  - **Command palette**: one field that finds chats, screens, agents, models and actions by a few letters, in order. Actions show their shortcut, so the palette teaches them.
  - **Compare**: two or three models answer the same message side by side, each seeing the chat so far. "Keep this one" makes that answer the chat; the others are dropped. Comparisons nobody kept are dropped at the next start.
- **Connecting GPT and Claude.** One sheet, three choices.
  - **Sign in with OpenRouter** is a real sign-in (OAuth with PKCE): the browser opens OpenRouter, you approve openbot, and the browser comes back to this PC with a code the engine trades for a key. One account reaches GPT, Claude and more.
  - **OpenAI** and **Anthropic** don't let other apps sign people in or use a ChatGPT or Claude subscription. For those two the sheet opens the key page, waits for a paste, checks the key with the service at once and shows the models it unlocked. The sheet says this plainly.
  - Keys go to the OS keychain and only ever to their own service.
- **Phone & other PCs.** Its own screen in the rail, so it's found without opening Settings. It puts the three steps first (Tailscale on this PC, the switch, the addresses and pairing code), then the whole Tailscale guide, bundled into the app from `guides/tailscale.md` so it reads the same offline.
- **Identity motif: the bot face, the only glossy art in the app.** openbot's own face is anthracite with sky-blue eyes and an orange antenna. Every agent is a rounded head with a dark glass face, glowing eyes, ear pods and a piece of gear that says what it does (Coder: a headset, Planner: a hard hat, Researcher: a monocle, Writer: a beret). Everything else is a plain line glyph.
- **Radius.** Pills (999) for buttons, chips and switches; 10 px for rail and list items and small fields; 14 px for code blocks and notices; 16 px for the think block, the palette and panels; 20 px for dialogs, the bottom sheet and the person's message bubble (20 20 6 20); 24 px for the composer. Answers sit on the page with no bubble.
- **Shadow only on things that float**: menus, dialogs, the palette, sheets and toasts.
- **Reasoning is shown, folded.** "Thought for 12 s · 3 steps" is one row in a hairline box above the answer; the same steps are listed in the side panel's Steps tab.
- **Tool use is shown as steps, never hidden.** A step that needs permission becomes an approval card with the exact command or file named, and Allow once, Always allow for this agent, and Deny.
- **Motion.** Every loop marks something live and stops with it.
  - Answers stream in as they're written, with no typewriter effect.
  - Only the big face on the empty screen blinks and turns slightly toward the cursor.
  - The think dot breathes only while reasoning streams.
  - The tailnet dots on the rail's phone icon light up once, rippling out from the middle, when Tailscale comes into use, then stay still.
  - Button fills, thumbs and knobs slide in 300–450 ms. Menus and the palette rise 4 px.
  - Reduced motion (the OS setting, or Settings) stops all of it.
- **Themes.** Dark is the default. Settings and the palette switch to Light; Settings also offers Match system.
- **States.** Each one says what is going on and what to do next: starting, engine lost (a banner with Restart), Ollama not running, no model downloaded, empty lists, an error in a turn (in plain words, with Retry, and what you typed goes back in the composer).
- **CSS structure.** Component classes (`.btn`, `.chip`, `.field`, `.display`, `.title`, `.label`, `.shadow-float`) sit in `@layer components`, so a utility on the same element always wins over them.
- **Hidden extra.** The code ↑ ↑ ↓ ↓ ← → ← → B A unlocks the Prototype look, the same secret as on the website.
