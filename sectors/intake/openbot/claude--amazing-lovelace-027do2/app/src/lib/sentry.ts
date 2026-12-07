// Crash reports from the app window: errors, their stacks and page-load timings. Never chat text, prompts, answers,
// file names or keys. Breadcrumbs keep only their category (the click or request happened), not what was in it.
// Follows the crash.reports setting; a copy sits in localStorage so it applies before the engine answers.
import * as Sentry from '@sentry/react';

const DSN = 'https://cd7301ba37fd6f9420dbe79b105f753a@o4512556870402048.ingest.us.sentry.io/4512556891439104';
const KEY = 'openbot.crash';
const SECRET = /\b(sk-[\w-]{8,}|sk_[\w-]{8,}|ghp_\w{20,}|gh[ousr]_\w{20,}|xox[abp]-[\w-]+|AIza[\w-]{20,}|Bearer\s+[\w.~+/-]+=*|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g;
const redact = (s: string) => s.replace(SECRET, '[key]');

let on = localStorage.getItem(KEY) !== '0';

export function startSentry(): void {
  Sentry.init({
    dsn: DSN,
    release: `openbot@${__APP_VERSION__}`,
    environment: import.meta.env.MODE,
    initialScope: { tags: { component: 'app' } },
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampler: () => (on ? 0.2 : 0),
    // Requests to the engine on this PC carry no trace headers out anywhere else.
    tracePropagationTargets: [],
    beforeSend(event) {
      if (!on) return null;
      delete event.user;
      delete event.extra;
      if (event.request) event.request = { url: event.request.url?.replace(/[?#].*$/, '') };
      if (event.message) event.message = redact(event.message);
      for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = redact(ex.value);
      return event;
    },
    beforeBreadcrumb: (b) => (b.category === 'console' ? null : { ...b, message: undefined, data: undefined }),
    beforeSendLog: (log) => (on ? { ...log, message: redact(String(log.message)) } : null),
  });
}

export function setCrashReports(enabled: boolean): void {
  on = enabled;
  try {
    localStorage.setItem(KEY, enabled ? '1' : '0');
  } catch {
    // Private windows can refuse storage; the setting still holds for this run.
  }
}

export const ErrorBoundary = Sentry.ErrorBoundary;
