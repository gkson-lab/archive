// Sign in with OpenRouter: OAuth with PKCE. OpenRouter asks the person to approve openbot in their browser, sends the
// browser back to this PC with a code, and the engine trades the code for a key tied to their OpenRouter account. One
// OpenRouter account reaches GPT, Claude, Gemini and many more, billed by OpenRouter.
//
// OpenAI and Anthropic offer nothing like this to other apps, so those two connect with a key (see the app's connect
// sheet, which opens their key pages and checks the key before keeping it).
import { createHash, randomBytes } from 'node:crypto';

const AUTH_URL = 'https://openrouter.ai/auth';
const KEYS_URL = 'https://openrouter.ai/api/v1/auth/keys';
/** How long a started sign-in waits for the browser to come back. */
const TTL_MS = 15 * 60_000;

export class OpenRouterSignIn {
  private readonly pending = new Map<string, { verifier: string; at: number }>();

  constructor(private readonly o: { fetch?: typeof fetch; authUrl?: string; keysUrl?: string } = {}) {}

  /**
   * The address to open in the browser. `callbackBase` is where the engine listens on this PC. The check value goes
   * in the callback's path rather than its query, since OpenRouter adds its own `?code=` to the address.
   */
  start(callbackBase: string): { url: string; state: string } {
    const now = Date.now();
    for (const [k, v] of this.pending) if (now - v.at > TTL_MS) this.pending.delete(k);
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(18).toString('base64url');
    this.pending.set(state, { verifier, at: now });
    const url = new URL(this.o.authUrl ?? AUTH_URL);
    url.searchParams.set('callback_url', `${callbackBase.replace(/\/$/, '')}/oauth/openrouter/${state}`);
    url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
    url.searchParams.set('code_challenge_method', 'S256');
    return { url: url.toString(), state };
  }

  /** Trades the code from the callback for a key. Only a sign-in this engine started, in the last 15 minutes, is accepted. */
  async finish(state: string, code: string): Promise<string> {
    const p = this.pending.get(state);
    if (!p || Date.now() - p.at > TTL_MS) throw new Error('This sign-in has expired or wasn’t started by openbot. Start it again from openbot.');
    this.pending.delete(state);
    const res = await (this.o.fetch ?? fetch)(this.o.keysUrl ?? KEYS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: p.verifier, code_challenge_method: 'S256' }),
      signal: AbortSignal.timeout(20000),
    }).catch((e: Error) => {
      throw new Error(`Couldn’t reach OpenRouter: ${e.message}`);
    });
    const text = await res.text();
    if (!res.ok) {
      let reason = text.slice(0, 200);
      try {
        reason = JSON.parse(text)?.error?.message ?? reason;
      } catch {}
      throw new Error(`OpenRouter didn’t accept the sign-in (${res.status}): ${reason}`);
    }
    const key = (JSON.parse(text) as { key?: unknown }).key;
    if (typeof key !== 'string' || !key) throw new Error('OpenRouter answered without a key.');
    return key;
  }
}
