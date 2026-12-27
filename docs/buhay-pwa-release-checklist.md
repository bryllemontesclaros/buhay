# Public app-shell caching and update checklist

The build generates a version-specific service worker with an allowlist of
public generated assets, static index, manifest and icons. It does not cache
navigation responses, arbitrary URLs, authenticated API requests, Firebase
responses, uploads, financial records or receipt objects. A public shell may
load offline after successful installation, but authenticated financial data
may still require a connection. Local transaction persistence remains
explicitly opt-in, UID-scoped, plaintext browser storage: trust only a
personal device. Resolve pending/unknown/held records before backup or restore.
Browsers without Web Locks cannot safely coordinate those operations; this
local coordination does not cover other devices.

## Before release

- Run security, integrity, ledger and navigation suites, production build,
  compiled CSP check, then `node --test test_pwa.mjs`.
- In a separate Firebase staging project with synthetic accounts, verify
  login, signup, password reset, verification and App Check token delivery.
  Test A-to-B-to-A auth switches while the data SDK loads and multi-tab logout.
- Inspect CacheStorage: only prebuilt public assets; no financial data,
  Firebase responses, private files or arbitrary URLs. Verify cold public
  shell offline with authenticated data still gated.
- Test Safari/iOS PWA and Chrome trusted and untrusted offline queue behavior,
  reconnect, failure/hold, denial of storage/Web Locks, and backup blocking.
- Simulate two releases with two open tabs, one containing a dirty financial
  form or in-flight write. New worker waits until old tabs close; reopen
  and verify new build. Test missing lazy chunk offline and after reconnect.
- Measure mobile LCP, INP, CLS, and actual transferred bytes. Build gzip
  sizes are not measured network transfers or browser timings.
- Verify preview response headers, deployed Firebase rules and App Check,
  and Storage cleanup failures in staging; never bypass unverified deletion.

## Existing-worker migration

Older clients automatically reloaded on controller changes and sent a generic
SKIP_WAITING message. The new worker ignores that command and does not force
activation, but older tabs may still run their old refresh/cache-clearing
logic until reopened. Before upgrading a previously installed PWA, save and
finish pending work, close all existing Buhay tabs/PWA windows, and reopen
online. Do not manually erase arbitrary caches, credentials or financial queues.
