# openbot app design

Reading this as: a desktop chat app for people who run AI models on their own PC and leave it open all day. It speaks the website's language (graphite and frost, one blue, pill buttons, hairline rows, mono labels, a condensed display face) at dial ENERGY 2 / RHYTHM 2 / MOTION 2.

Direction from the owner:
- Grok-style: a near-black screen, little chrome and a big centered composer, with openbot's own name, marks and colors. No xAI or Grok marks.
- "Use the website's UI as an example + the ANTISLOP skill" ([miqdadbadjuber/anti-slop](https://github.com/miqdadbadjuber/anti-slop)).
- No colored icons in the sidebar. Its screen icons are blue outlines.

Dial: ENERGY 2 / RHYTHM 2 / MOTION 2

## Decisions and reasons

- **Palette: the website's, so the app and the site read as one product.** All colors are theme variables in `app/src/index.css`, so every utility follows Dark and Light.
  - **Dark** (the default):
    - background `#08090c`
    - surfaces `#0e1015` and `#161920`; raised (menus, dialogs) `#14171d`
    - ink `#eef1f6`, muted `#8b93a5`, faint `#7a8295`
    - lines: ink at 12% and 22%
    - accent: `#4466ff` for fills, `#8199ff` for accent text
  - **Light:**
    - background `#ecf0f6`
    - surfaces `#f6f8fb` and `#dfe4ec`; raised `#ffffff`
    - ink `#0b0e15`, muted `#5a6275`, faint `#646c7e`
    - lines: ink at 14% and 26%
    - accent: `#3355ee` for fills, `#2c48d6` for accent text
  - Faint text still passes AA for small text: 5.2:1 on dark, 4.6:1 on light.
- **One accent, used where something can be done or is happening.**
  - It marks the primary button on a screen and the send button.
  - It colors the greeting's first words, links, focus rings and citation numbers.
  - It also fills the sidebar's screen icons, the tailnet dots, and the dot or spinner of something running.
  - Pressed chips (Think on, DeepSearch on) and the current sidebar item use ink, not blue, as on the website. Blue stays rare enough to mean something.
- **Status colors only for permissions and real states.**
  - As text: allow `#5cc26e`, ask `#e5b53a`, deny `#f0645c` on dark, and `#276b32` / `#8a6400` / `#b3261e` on light.
  - As fills (the permission switch's thumb, the "fits the card" pill): `#2f7d3b`, `#d9a322`, `#b3261e`.
  - A dot appears only next to a real state (Connected, a connector's status). It never glows and never pulses forever.
- **Type: three faces, each with one job.** All are bundled, so the app works offline.
  - **Bricolage Grotesque** (the website's display face) sets screen titles in its condensed display cut (`opsz` 96, `wdth` 82, tight tracking, line height 0.9). It also sets section titles, agent and model names, and the greeting.
  - **Geist** is for everything people read. Answers are 16 px at line height 1.65.
  - **Geist Mono** sets small 12 px labels above fields and titles, as on the website. It also sets machine facts: model ids, sizes, token counts, timings, paths and code.
- **Sentence case everywhere.** Weight and size do the work; nothing is set in wide-tracked capitals.
- **Each screen opens with facts, not cards.**
  - A screen starts with a mono meta line of real facts (for example, "NVIDIA GeForce RTX 4070 · 12 GB · 32 GB memory · Ollama 0.13.1" or "5 agents · 1 shared memory").
  - The title follows, set huge.
  - Then one sentence saying what the screen is for.
  - There are no stat cards.
- **Lists are hairline rows, not boxed cards.** Agents, models, connectors, memories and settings sit in rows divided by 1 px lines (`rowsCls`), as on the website. Boxes are kept for things that really are separate: the think block, code, source cards and the QR code.
- **Buttons are pills whose fill wipes up on hover**, as on the website (the fill rises from below in 450 ms).
  - Primary: blue, wiping to ink.
  - Secondary: a hairline, wiping to an ink fill.
  - Ghost: muted text, wiping to a surface.
  - Danger: a hairline, wiping to red.
  - Disabled reads as "not yet" (a surface fill with faint text), never as a faded blue.
- **Chips are hairline pills; pressed is a solid ink fill.** Switches follow the same rule: on is an ink pill with a dark knob, off is a hairline with a muted knob. Segmented controls slide a thumb to the chosen option. Permission switches color the thumb green, amber or red, as on the website's agent builder.
- **Fields are underlined, as on the website.** A mono label sits above, and the line turns ink on focus. Long text (a personality, an agent's job) gets a hairline box with a 14 px radius.
- **Layout: Grok's.**
  - A slim sidebar holds the wordmark, New chat, the chat list (Today, Yesterday, Earlier) and the five screens: Agents, Memory, Connectors, Models, Settings.
  - The chat column is 780 px at most.
  - An empty chat puts the greeting and one big composer in the middle. After the first message, the composer moves to the bottom and stays there.
  - On a short window or a phone, the empty screen scrolls instead of cutting the greeting off.
- **Sidebar.**
  - The current item is a filled pill in medium weight, marked `aria-current`.
  - New chat is a pill that turns solid ink while you're on a new chat.
  - Screen icons are 1.6 px blue outline glyphs (the owner's call). They draw 1.9 px on the current screen.
  - Folded, the sidebar is a 64 px rail of 40 px round buttons.
  - On a phone, it becomes a sheet: Escape closes it, focus returns to the menu button, and rows are 44 px tall.
- **The composer is the focal point of the chat screen.** It is a 24 px-radius field with a hairline that grows with its text. Under the text sit:
  - attach
  - the agent chip and the personality chip
  - Think and DeepSearch
  - the model picker
  - send

  Everything a turn depends on is visible before you press Enter. On a narrow screen the chips scroll sideways and fade at the edge, while Send stays in place.
- **Identity motif: the bot face, the only glossy art in the app.** Every agent is a rounded head with a dark glass face, glowing eyes, ear pods and a piece of gear that says what it does:
  - Coder: a headset
  - Planner: a hard hat
  - Researcher: a monocle
  - Writer: a beret

  Faces mark who answered, the agent chip, the agent list, the memory filters and approval cards. Everything else is a plain line glyph. The multicolor semi-3D icons were removed (ANTISLOP: no decorative multicolor icons).
- **Radius.**
  - Pills (999) for buttons, chips and switches.
  - 10 px for small inline fields.
  - 14 px for code blocks, source cards and notices.
  - 16 px for the think block and panels.
  - 20 px for dialogs, and for the person's message bubble (20 20 6 20).
  - 24 px for the composer.

  The agent's answers sit on the page with no bubble.
- **Shadow only on things that float**: menus, dialogs and toasts. Everything else sits flat with a 1 px line. Toasts are an ink pill.
- **Reasoning is shown, folded.** "Thought for 12 s · 3 steps" is one row in a hairline box above the answer. While the model works, a blue dot breathes in that row. Opened, it lists each step with a mono number, then the reasoning in muted mono text.
- **Tool use is shown as steps, never hidden.** Each step names what happened ("Searched the web for …", "Read example.com", "Asked Writer"). A step that needs permission becomes an approval card in the chat with the exact command or file named, and three choices: Allow once, Always allow for this agent, and Deny.
- **DeepSearch shows its sources first.** The source cards sit above the answer as `[n] domain` in mono accent, with the page title. The [n] marks in the text link to them.
- **Motion.** Every loop marks something live and stops with it.
  - Answers stream in as they're written, with no typewriter effect on top.
  - Only the big face on the empty screen blinks, and it turns slightly toward the cursor (8° at most). Faces elsewhere hold still.
  - The think dot breathes (1.4 s) only while reasoning streams.
  - The tailnet dots light up once, rippling out from the middle when Tailscale comes into use, then stay lit and still. There is no endless shimmer.
  - Button fills, segmented thumbs and switch knobs slide in 300–450 ms. Menus rise 4 px.
  - Reduced motion (the OS setting, or Settings) stops all of it.
- **Tailnet light.**
  - While Tailscale is in use, an "On your tailnet" badge appears above the screens in the sidebar, as a 3×3 grid of blue dots. In use means remote access is on, Ollama runs on another PC of the tailnet, or this window is itself opened over the tailnet.
  - The same grid appears in Settings and on the pairing page.
  - It is openbot's own mark, not Tailscale's logo.
- **Themes.** Dark is the default. Settings offers Dark, Light and Match system.
- **States.** Each one says what is going on and what to do next.
  - **Starting:** a mono "Starting openbot" label with a spinner.
  - **Engine lost:** a banner with a warning glyph and Restart.
  - **Ollama not running:** shown in the composer and on Models, with how to start or install it.
  - **No model downloaded:** the composer offers Qwen3 4B with a Download button.
  - **Empty:** no chats, no memories, no connectors. One line on what goes there and the action that fills it.
  - **Error in a turn:** the error in plain words, with Retry. What you typed goes back in the composer.
- **CSS structure.** Component classes (`.btn`, `.chip`, `.field`, `.display`, `.title`, `.label`, `.shadow-float`) sit in `@layer components`, so a utility on the same element always wins over them.
- **Hidden extra.** The code ↑ ↑ ↓ ↓ ← → ← → B A unlocks the Prototype look (black shell, square red eyes), the same secret as on the website.
