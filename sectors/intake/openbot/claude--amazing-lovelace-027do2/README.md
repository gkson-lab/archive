# openbot

The open-source AI that lives on your PC.

openbot is a desktop chatbot that runs open models (Qwen3, gpt-oss and others) on your own graphics card through Ollama. It only calls GPT, Claude or other services when you connect them: sign in with OpenRouter, or add an OpenAI or Anthropic key. Every agent has a job, its own permissions and its own memory, and all of them share one memory.

**Use it on your phone:** openbot runs on your PC and opens on your phone or laptop over Tailscale. [The guide](guides/tailscale.md) takes about ten minutes; it's also built into the app, under **Phone & other PCs**.

**Status: early development.** openbot is a desktop app (Tauri): the start files below build it and open its window. It builds and runs on Linux. Its Windows and macOS builds come from CI but haven't been tried on those systems yet.

## Start openbot

| On | Do this |
|---|---|
| Windows | Double-click `start.bat`. |
| Mac | Double-click `start.command`. The first time, macOS may ask whether to open it: right-click it, choose **Open**, then **Open** again. |
| Linux | Run `./start.sh`. |

The first start does the setup:

- It installs [Bun](https://bun.sh), if it's missing, after asking.
- It installs openbot's packages.
- It builds the desktop app. That needs [Rust](https://rustup.rs), which it offers to install, and on Linux a few system libraries, which it names along with the command to install them. The first build takes several minutes.

Later starts skip all of that and open in seconds. The start file builds the app again when its source changes.

Each start then checks for [Ollama](https://ollama.com/download), which runs the local models. If Ollama is installed but not running, the start file starts it. If it isn't installed, it says where to get it. Then openbot opens in its own window. Closing the window stops it.

Your chats, memory and settings are kept in your user folder:
- Windows: `%APPDATA%\openbot`
- Mac: `~/Library/Application Support/openbot`
- Linux: `~/.local/share/openbot`

Keys go in the system keychain.

## Updates

Each time openbot opens, it asks GitHub whether there's a newer openbot. If there is, it shows you what changed and asks whether to update. Your chats, memory, settings and keys aren't touched.

- **A git clone** pulls the new commits with git, moving forward only. If you've edited openbot's files yourself, it won't update and tells you why, so nothing of yours is overwritten.
- **A downloaded copy** (the ZIP from GitHub) downloads the newest source and unpacks it over itself.
- **An installer build** opens the new release's page so you can download the installer.

After an update, **Restart now** closes openbot and runs the start file again. The start file rebuilds the app in its own window and opens it. Turn the check off, or check by hand, under **Settings → Updates**. "Check for updates" is also in the command palette (Ctrl K).

## Crash reports

When something breaks, openbot sends a crash report to [Sentry](https://sentry.io): the error, its stack, which part of openbot it came from (engine, app or website) and how long requests took. It never sends your chats, prompts, answers, files, memory or keys: request bodies, user data and console lines are stripped before anything leaves the PC, and anything shaped like a key is replaced with `[key]` (`engine/src/sentry.ts`, `app/src/lib/sentry.ts`).

Turn it off in Settings > Crash reports, or for one run with `OPENBOT_SENTRY=0`. Point it at your own Sentry project with `OPENBOT_SENTRY_DSN`.

## Use it from your phone, or run models on another PC

openbot works over [Tailscale](https://tailscale.com), a private network between your own devices. It can open on your phone or laptop while it runs on your PC, and it can use the graphics card of another PC on your tailnet.

**[Read the Tailscale guide](guides/tailscale.md)** for setup, pairing and safety. The same guide is in the app, on the **Phone & other PCs** screen, beside the switch and the pairing code.

## What it does

- **Models.** Local models run through Ollama, with a check of what fits on your graphics card. For GPT and Claude, sign in with OpenRouter (no key to copy), or add an OpenAI or Anthropic key: openbot opens the page where you make one and checks it before keeping it. OpenAI and Anthropic don't let other apps use a ChatGPT or Claude subscription login, so a key or OpenRouter is the way in.
- **Workspace.** A command palette (Ctrl K, ⌘ K on a Mac), keyboard shortcuts for everything (Ctrl /), pinned chats, search through every chat's questions and answers, saving a chat as Markdown, and comparing two or three models side by side on the same message.
- **Agents.** Coder, Planner, Researcher and Writer come built in, and you can make your own. Each one has allow / ask / deny permissions and a private memory, and all of them share one memory.
- **Modes.** Think and DeepSearch modes, personalities, and image and file attachments.
- **Connectors.** Connectors use MCP and come from the public MCP registry.

## What's here

| Folder | What it is |
|---|---|
| `app/` | The app: React, Vite and Tailwind, in a Tauri shell for the desktop build |
| `engine/` | The engine the app talks to: models, agents, memory, tools and remote access |
| `config/` | Default settings: models, agents, personalities and connectors |
| `guides/` | How-to guides, starting with Tailscale |
| `scripts/` | The one-click start (`start.ts`) that the start files run |
| `site/` | The product website, built with Vite, TypeScript, three.js, GSAP and Lenis |
| `docs/` | The built website, which GitHub Pages serves |

[DESIGN.md](DESIGN.md) records how the app looks and why.

## Develop

**Engine**, from `engine/`:

```bash
bun install
```
```bash
bun test
```

To run the engine on its own:

```bash
bun src/main.ts --port 8787 --token dev
```

**App**, from `app/`:

```bash
npm install
```
```bash
npm run dev
```

`npm run dev` serves the pages at http://localhost:1420 for a browser during development; they talk to an engine started as above (`VITE_ENGINE_URL` and `VITE_ENGINE_TOKEN` point them at another one). `npm run build` type-checks the app and writes its pages to `app/dist`.

**Desktop app**, from `app/`. It needs [Rust](https://rustup.rs) and, on Linux, the [Tauri system libraries](https://v2.tauri.app/start/prerequisites/). First build the engine it runs beside it:

```bash
npm run sidecar
```

Then open the desktop app with live reload:

```bash
npm run tauri dev
```

Or build the installer for this computer:

```bash
npm run tauri build
```

The **App** workflow in GitHub Actions builds the installers for Windows, macOS and Linux. Push a tag like `v0.1.0` and it drafts a release with them attached.

## Run the website

```bash
cd site
```
```bash
npm install
```
```bash
npm run dev
```

`npm run build` type-checks the site and writes it to `site/dist`.

The site is live at https://gkson-lab.github.io/openbot/. GitHub Pages serves the `main` branch as it is, so the built site is kept in `docs/` and the top-level `index.html` forwards there. After changing the site, run `npm run pages` in `site/` and commit `docs/` with the change.

## Credits

- The graphics card check, the model providers, the web tools and the MCP client are ported from Onyx Agents by GK Labs (MIT).
- Fonts are Bricolage Grotesque, Geist and Geist Mono (SIL Open Font License).
- The QR pairing code is drawn with [uqr](https://github.com/unjs/uqr) (MIT).
- The app's design follows the website, checked against [ANTISLOP](https://github.com/miqdadbadjuber/anti-slop).

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
