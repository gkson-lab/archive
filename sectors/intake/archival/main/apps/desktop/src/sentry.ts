// sentry: errors and load timings from the window, so breakages get noticed. no vault contents, file names or
// prompts: console lines and breadcrumb data stay out. the rust side reports its own panics (telemetry.rs).
import * as Sentry from "@sentry/react";

Sentry.init({
  dsn: "https://50b107c27a4f8390fbeaf29a4ee26f60@o4512556870402048.ingest.us.sentry.io/4512556990136320",
  environment: import.meta.env.MODE,
  initialScope: { tags: { component: "window" } },
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 0.1,
  tracePropagationTargets: [],
  beforeBreadcrumb: (b) => (b.category === "console" ? null : { ...b, message: undefined, data: undefined }),
});
