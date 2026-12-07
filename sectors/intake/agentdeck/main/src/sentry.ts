// Sentry: the server's errors, request timings and warnings go to Sentry so breakages get noticed. Agent prompts,
// replies, transcripts, request bodies and keys are never sent: the AI integrations, which can record prompts, are left
// out, and anything shaped like a key is replaced. AGENTDECK_SENTRY=0 turns it off.
import * as Sentry from "@sentry/node";
import { readFileSync } from "node:fs";

const DSN = "https://b9c38f8cd7b8551e63dfb8e3bf546a7e@o4512556870402048.ingest.us.sentry.io/4512556989349888";
const SECRET = /\b(sk-[\w-]{8,}|Bearer\s+[\w.~+/-]+=*|ghp_\w{20,})/g;
const redact = (s: string) => s.replace(SECRET, "[key]");
const version = (() => {
  try {
    return (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
  } catch {
    return "unknown";
  }
})();

if (process.env.AGENTDECK_SENTRY !== "0") {
  Sentry.init({
    dsn: process.env.AGENTDECK_SENTRY_DSN || DSN,
    release: `agentdeck@${version}`,
    environment: process.env.AGENTDECK_ENV ?? (process.env.AGENTDECK_DESKTOP ? "desktop" : "web"),
    includeServerName: false,
    tracesSampleRate: 0.1,
    integrations: (all) => all.filter((i) => !/ai|anthropic|openai|google|langchain|langgraph|mcp|mistral|groq|mastra|RequestData|LocalVariables/i.test(i.name)),
    beforeSend(event) {
      delete event.request;
      delete event.user;
      delete event.extra;
      if (event.message) event.message = redact(event.message);
      for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = redact(ex.value);
      return event;
    },
    beforeSendLog: (log) => ({ ...log, message: redact(String(log.message)) }),
  });
}

export { Sentry };
