//! sentry: panics and errors from the desktop app, the cli and the mcp server go to sentry so they can be
//! fixed. no file contents, paths inside the vault, prompts or tokens: only the error, its backtrace and
//! which part of archival it came from. `ARCHIVAL_SENTRY=0` turns it off.

const DSN: &str = "https://50b107c27a4f8390fbeaf29a4ee26f60@o4512556870402048.ingest.us.sentry.io/4512556990136320";

/// starts sentry for `component` ("desktop", "cli", "mcp"). keep the guard alive until exit: dropping it
/// sends what is queued.
pub fn init(component: &'static str) -> Option<sentry::ClientInitGuard> {
    if std::env::var("ARCHIVAL_SENTRY").as_deref() == Ok("0") {
        return None;
    }
    let dsn = std::env::var("ARCHIVAL_SENTRY_DSN").unwrap_or_else(|_| DSN.to_string());
    let environment = std::env::var("ARCHIVAL_ENV").unwrap_or_else(|_| if cfg!(debug_assertions) { "development".into() } else { "production".into() });
    let guard = sentry::init(
        sentry::ClientOptions::new()
            .dsn(&dsn)
            .release(concat!("archival@", env!("CARGO_PKG_VERSION")))
            .environment(environment)
            .send_default_pii(false)
            .traces_sample_rate(0.1),
    );
    sentry::configure_scope(|scope| scope.set_tag("component", component));
    Some(guard)
}

/// reports an error that was handled (shown to the user) but shouldn't have happened.
pub fn report(err: &anyhow::Error) {
    sentry::integrations::anyhow::capture_anyhow(err);
}
