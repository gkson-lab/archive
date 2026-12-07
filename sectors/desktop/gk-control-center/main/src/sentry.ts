// Sentry: errors and page-load timings, so breakages get noticed. No session replay, no cookies or IP addresses,
// and console lines stay out of the breadcrumbs. Imported first in main so it sees errors from everything after it.
import * as Sentry from '@sentry/react'

Sentry.init({
  dsn: 'https://d425b3deaa69ba18c1550ca9286d57ee@o4512556870402048.ingest.us.sentry.io/4512556992364544',
  environment: import.meta.env.MODE,
  initialScope: { tags: { component: 'app' } },
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 0.1,
  beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
})
