# Third-party notices

openbot is MIT-licensed (see [LICENSE](LICENSE)). It is built on the open-source work below. The installers and the engine executable include these packages; each keeps its own license, and the full texts ship with each package's source.

## Ported code

| What | License | Where |
|---|---|---|
| Onyx Agents by GK Labs: the graphics card check, the OpenAI-compatible and Anthropic providers, the web tools and the MCP client | MIT | `engine/src/hardware.ts`, `engine/src/models/`, `engine/src/tools/` |

## The app

| Package | License |
|---|---|
| React, React DOM | MIT |
| react-markdown, remark-gfm, rehype-highlight | MIT |
| highlight.js | BSD-3-Clause |
| uqr (the pairing QR code) | MIT |
| Tauri, its API and its dialog, opener and shell plugins | MIT or Apache-2.0 |
| keyring (Rust) | MIT or Apache-2.0 |
| Bricolage Grotesque, Geist and Geist Mono (via Fontsource) | SIL Open Font License 1.1 |

## The engine

| Package | License |
|---|---|
| Bun (runtime compiled into the engine executable) | MIT; its JavaScriptCore engine is LGPL-2.1 |
| Anthropic TypeScript SDK | Apache-2.0 |
| Model Context Protocol TypeScript SDK | MIT |
| unpdf (PDF text, built on PDF.js) | MIT; PDF.js is Apache-2.0 |
| yaml | ISC |
| zod | MIT |

## Services and names

- Ollama, Tailscale, OpenAI, Anthropic, OpenRouter and Brave Search are trademarks of their owners. openbot works with them and isn't affiliated with or endorsed by any of them.
- The app's tailnet light is openbot's own dot grid, not Tailscale's logo.
- openbot uses no xAI or Grok names, logos or assets.
