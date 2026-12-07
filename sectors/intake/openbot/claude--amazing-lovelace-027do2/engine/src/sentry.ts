// Crash reports. When something in the engine breaks, Sentry gets the error, its stack and a timing trace, so it can be
// fixed. It never gets what you wrote: chat text, prompts, answers, file contents, memory, keys and request bodies are
// stripped before anything leaves the PC (scrub below). Turn it off in Settings (crash.reports), or for one run with
// OPENBOT_SENTRY=0. OPENBOT_SENTRY_DSN points it at another Sentry project.
import * as Sentry from '@sentry/bun';
import type { ErrorEvent, Log } from '@sentry/bun';

const DSN = 'https://cd7301ba37fd6f9420dbe79b105f753a@o4512556870402048.ingest.us.sentry.io/4512556891439104';

let on = false;
const DROP = ['RequestData', 'Console', 'LocalVariables', 'LocalVariablesAsync'];

// Things that look like keys or tokens, in any text that does go out (error messages, stack frames, log lines).
const SECRET = /\b(sk-[\w-]{8,}|sk_[\w-]{8,}|ghp_\w{20,}|gh[ousr]_\w{20,}|xox[abp]-[\w-]+|AIza[\w-]{20,}|Bearer\s+[\w.~+/-]+=*|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g;
export const redact = (s: string) => s.replace(SECRET, '[key]');

/** Removes everything personal from an event: request, user, extra data, breadcrumb payloads, local variables. */
export function scrub<T extends ErrorEvent>(event: T): T | null {
  if (!on) return null;
  delete event.request;
  delete event.user;
  delete event.extra;
  delete event.server_name;
  if (event.message) event.message = redact(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = redact(ex.value);
    for (const f of ex.stacktrace?.frames ?? []) delete f.vars;
  }
  event.breadcrumbs = (event.breadcrumbs ?? []).map((b) => ({ ...b, message: b.message ? redact(b.message) : b.message, data: undefined }));
  return event;
}

export function startSentry(o: { version: string }): void {
  if (process.env.OPENBOT_SENTRY === '0') return;
  on = true;
  Sentry.init({
    dsn: process.env.OPENBOT_SENTRY_DSN || DSN,
    release: `openbot@${o.version}`,
    environment: process.env.OPENBOT_ENV ?? (process.env.NODE_ENV === 'production' ? 'production' : 'development'),
    // A fifth of requests get a timing trace, none while crash reports are off.
    tracesSampler: () => (on ? 0.2 : 0),
    includeServerName: false,
    initialScope: { tags: { component: 'engine' } },
    beforeSend: (e) => scrub(e),
    beforeSendLog: (log: Log) => (on ? { ...log, message: redact(String(log.message)) } : null),
    // Only stack, timing and error data: no request bodies, no headers, no console lines, and none of the AI
    // integrations, which can record prompts and answers.
    integrations: (all) => all.filter((i) => !DROP.includes(i.name) && !/ai|anthropic|openai|google|langchain|langgraph|mcp|mistral|groq|eve|mastra/i.test(i.name)),
  });
}

/** Follows the crash.reports setting. Events are dropped while it's off; nothing is queued for later. */
export function setCrashReports(enabled: boolean): void {
  on = enabled && process.env.OPENBOT_SENTRY !== '0' && !!Sentry.getClient();
}

export function report(e: unknown, where: string): void {
  if (!on) return;
  Sentry.captureException(e, { tags: { where } });
}

export const log = {
  info: (msg: string, attrs?: Record<string, string | number | boolean>) => on && Sentry.logger.info(redact(msg), attrs),
  warn: (msg: string, attrs?: Record<string, string | number | boolean>) => on && Sentry.logger.warn(redact(msg), attrs),
  error: (msg: string, attrs?: Record<string, string | number | boolean>) => on && Sentry.logger.error(redact(msg), attrs),
};

export const flush = (ms = 2000) => Sentry.flush(ms);
