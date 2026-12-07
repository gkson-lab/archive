// Errors and page-load timings from the website, so a broken section gets noticed. No session replay, no personal
// data: the SDK doesn't collect IP addresses or cookies here, and console lines and input values stay out.
import * as Sentry from '@sentry/browser';

Sentry.init({
  dsn: 'https://cd7301ba37fd6f9420dbe79b105f753a@o4512556870402048.ingest.us.sentry.io/4512556891439104',
  environment: import.meta.env.MODE,
  initialScope: { tags: { component: 'site' } },
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 0.1,
  beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
});
