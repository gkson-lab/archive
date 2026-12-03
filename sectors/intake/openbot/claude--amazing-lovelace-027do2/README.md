# openbot

The open-source AI that lives on your PC.

openbot is a chatbot that runs open models (Qwen3, gpt-oss and others) on your own graphics card through Ollama. It only calls GPT, Claude or other services when you add a key for them. Every agent has a job, its own permissions and its own memory, and all of them share one memory.

**Status: early development.** The engine and the app run today: start them with one of the start files below, and openbot opens in your browser. The desktop app (Tauri) builds and runs on Linux. Its Windows and macOS installers are built by CI but haven't been tried on those systems yet.

## Start openbot

| On | Do this |
|---|---|
| Windows | Double-click `start.bat`. |
| Mac | Double-click `start.command`. The first time, macOS may ask whether to open it: right-click it, choose **Open**, then **Open** again. |
| Linux | Run `./start.sh`. |

The first start does the setup:

- It installs [Bun](https://bun.sh), if it's missing, after asking.
- It installs openbot's packages.
- It builds the app's pages.

Later starts skip all of that and open in seconds.

Each start then checks for [Ollama](https://ollama.com/download), which runs the local models. If Ollama is installed but not running, the start file starts it. If it isn't installed, it says where to get it. openbot then opens at http://127.0.0.1:4747. Closing the window stops it.

Your chats, memory and settings are kept in your user folder:
- Windows: `%APPDATA%\openbot`
- Mac: `~/Library/Application Support/openbot`
- Linux: `~/.local/share/openbot`

Keys go in the system keychain.

To pass options to the engine, add them after the start file, for example `./start.sh --port 4800`.

## Use it from your phone, or run models on another PC

openbot works over [Tailscale](https://tailscale.com), a private network between your own devices. It can open on your phone or laptop while it runs on your PC, and it can use the graphics card of another PC on your tailnet.

**[Read the Tailscale guide](guides/tailscale.md)** for setup, pairing and safety.

## What it does

- **Models.** Local models run through Ollama, with a check of what fits on your graphics card. GPT, Claude, OpenRouter or any OpenAI-compatible server work with your own key.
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

`npm run build` type-checks the app and writes its pages to `app/dist`. `bun ../engine/src/main.ts --open` serves those pages and opens them, as the start files do.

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
