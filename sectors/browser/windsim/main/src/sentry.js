// Sentry: errors and page-load timings, so breakages get noticed. No session replay, no cookies or IP addresses,
// and console lines stay out of the breadcrumbs. Imported first in main so it sees errors from everything after it.
import * as Sentry from '@sentry/browser';

Sentry.init({
  dsn: 'https://3668d6c42adb3995aa0164409228f8b1@o4512556870402048.ingest.us.sentry.io/4512556990529536',
  environment: import.meta.env.MODE,
  initialScope: { tags: { component: 'web' } },
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 0.1,
  beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
});
