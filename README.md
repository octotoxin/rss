# Chronicle — Expressive RSS Reader

A premium, privacy-friendly, **fully client-side** RSS reader built with Material 3
Expressive guidelines. No backend, no accounts, no tracking: your subscriptions,
bookmarks, and read-state live entirely in your browser's local storage, and the
app works offline as an installable PWA.

## Running

It's a static site — serve the folder with any web server:

```bash
npm start          # python3 -m http.server 8080
# or
npx serve .
```

Then open http://localhost:8080. Deploy the three files (`index.html`,
`manifest.json`, `sw.js`) to any static host.

## Features

- **RSS 2.0 + Atom** support with robust media extraction (`media:content`,
  `media:thumbnail`, enclosures, lazy-loaded images, `srcset` handling)
- **Multi-proxy fetching with silent fallback** — if your primary CORS proxy
  (rss2json by default) fails or rate-limits, Chronicle automatically retries
  AllOrigins and Codetabs before giving up
- **Unread tracking** with per-feed badges, unread-only filter, and mark-all-read
- **Bookmarks** persisted locally, viewable even after feeds drop articles
- **Folders** for grouping subscriptions, with collapse state remembered
- **Full-text article view** with strict HTML sanitization (allowlist-based)
- **Search, sort** (newest / oldest / A–Z), relative timestamps
- **OPML import/export** plus Chronicle JSON backups
- **Per-feed status & error reporting** with one-click retry
- **Auto-refresh** interval (off / 5 / 15 / 30 / 60 min)
- **Offline-first service worker** — app shell network-first, CDN assets
  stale-while-revalidate, feed APIs never cached
- **Keyboard friendly**: `/` focuses search, `Esc` closes dialogs, full focus
  trapping in modals, `Enter` opens the focused card
- **Image pipeline**: proxy + resize via wsrv.nl, two-stage error fallback,
  tracker/1×1-pixel filtering, dominant-color card tinting, local SVG
  placeholders (no third-party "random image" leaks)

## Privacy

Feed fetches go through public CORS proxies (rss2json / AllOrigins / Codetabs)
because browsers block direct cross-origin XML. Article images are resized
through wsrv.nl. Nothing else leaves your browser — no analytics, no accounts.

## Development & tests

The whole app is one HTML file with an inline script; there is no build step.

```bash
npm install   # dev-only dependency: jsdom
npm test      # 35-assertion integration suite (fetch stubs, XSS fixtures,
              #   proxy fallback chain, bookmarks, OPML, modals, storage…)
```

The test suite runs the real application JavaScript inside jsdom against
deterministic feed fixtures, including hostile inputs (script injection,
`javascript:` URLs, apostrophe-laden titles/folders, tracker pixels, invalid
dates, rate-limited proxies) to prevent regressions.
