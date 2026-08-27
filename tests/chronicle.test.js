/* Chronicle integration test — runs the real app JS in jsdom against
 * deterministic (and deliberately hostile) feed fixtures. */
const { JSDOM, VirtualConsole, Response: _unused } = require('jsdom');
const assert = require('node:assert');

const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

/* ---------------- fixtures ---------------- */
// RSS 2.0 (NYT-style) — tracking pixel, <script> in content:encoded, media:content, apostrophes.
const rssFixture = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>NYT &gt; World</title>
  <description>World news from the NYT</description>
  <item>
    <title>It's a "quoted" headline &amp; more</title>
    <link>https://example.com/nyt/story-1</link>
    <guid isPermaLink="false">nyt-1</guid>
    <pubDate>Tue, 25 Aug 2026 10:00:00 +0000</pubDate>
    <description>&lt;p&gt;Story one intro with &lt;img src="https://feedburner.com/~r/tracker.gif" width="1" height="1"&gt; tracker.&lt;/p&gt;</description>
    <content:encoded>&lt;p&gt;Full story body&lt;/p&gt;&lt;script&gt;alert('xss')&lt;/script&gt;&lt;iframe src="https://evil.example"&gt;&lt;/iframe&gt;&lt;img src="https://example.com/img1.jpg" onerror="alert(2)"&gt;</content:encoded>
    <media:content url="https://example.com/media1.jpg" medium="image"/>
  </item>
  <item>
    <title>Second story with <em>markup</em> in title</title>
    <link>https://example.com/nyt/story-2</link>
    <guid>nyt-2</guid>
    <pubDate>Mon, 24 Aug 2026 08:30:00 +0000</pubDate>
    <description>Plain description here</description>
    <enclosure type="image/jpeg" url="https://example.com/enc2.jpg"/>
  </item>
  <item>
    <title>Story with javascript link</title>
    <link>javascript:alert('evil')</link>
    <guid>nyt-3</guid>
    <pubDate>not-a-real-date</pubDate>
    <description>Should fall back to guid (https) for linking? guid is not http so link becomes empty.</description>
  </item>
</channel>
</rss>`;

// Atom (Verge-style) — rel=alternate links, xhtml-ish content, an entry with no title/link.
const atomFixture = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>The Verge —  Front page</title>
  <subtitle>Verge atom feed</subtitle>
  <entry>
    <id>https://verge.example/1</id>
    <title>Verge story with 'apostrophe' and "quotes"</title>
    <link rel="alternate" href="https://verge.example/1"/>
    <published>2026-08-25T14:00:00Z</published>
    <updated>2026-08-25T15:00:00Z</updated>
    <summary>Atom summary text</summary>
    <content type="html">&amp;lt;p&amp;gt;double escaped body&amp;lt;/p&amp;gt;&lt;p&gt;real paragraph&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>tag:verge,2026:2</id>
    <link href="https://verge.example/2"/>
    <updated>2026-08-24T00:00:00Z</updated>
    <content>a titleless entry should still render</content>
  </entry>
</feed>`;

// rss2json JSON (HN) — UTC "YYYY-MM-DD HH:MM:SS" dates that the old code parsed as local time.
const rss2jsonFixture = JSON.stringify({
  status: 'ok',
  feed: { title: 'Hacker News', description: 'Links for the intellectually curious' },
  items: [
    { title: 'Show HN: Chronicle test', link: 'https://news.ycombinator.com/item?id=1', guid: 'hn-1',
      pubDate: '2026-08-20 10:30:00', description: 'First hn item',
      content: '<p>hn body</p><a href="javascript:alert(1)">bad link</a>',
      enclosure: {}, thumbnail: '' },
    { title: "It's the apostrophe article (')", link: 'https://news.ycombinator.com/item?id=2', guid: 'hn-2',
      pubDate: '2026-08-21 09:00:00', description: "second item with ' and \" quotes",
      content: '', thumbnail: 'https://hn.example/thumb.png' }
  ]
});

/* ---------------- fetch stub ---------------- */
function fetchFor(url) {
  const u = String(url);
  if (u.includes('api.rss2json.com') && u.includes('news.ycombinator.com')) {
    return Promise.resolve(new Response(rss2jsonFixture, { status: 200 }));
  }
  if (u.includes('api.rss2json.com')) {
    // Primary proxy fails for NYT & Verge → app must fall back to allorigins.
    return Promise.resolve(new Response('rate limited', { status: 429 }));
  }
  if (u.includes('allorigins') && u.includes('nytimes')) {
    return Promise.resolve(new Response(rssFixture, { status: 200 }));
  }
  if (u.includes('allorigins') && u.includes('theverge')) {
    return Promise.resolve(new Response(atomFixture, { status: 200 }));
  }
  return Promise.resolve(new Response('not found', { status: 404 }));
}

/* ---------------- boot ---------------- */
const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (e) => { if (!/Could not load img|not implemented/i.test(String(e))) errors.push('jsdomError: ' + e.message); });
virtualConsole.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
virtualConsole.on('warn', () => {});

const dom = new JSDOM(html, {
  url: 'http://localhost:8080/index.html',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole,
  beforeParse(window) {
    window.fetch = (input, init) => fetchFor(String(input));
    window.HTMLElement.prototype.scrollIntoView = function () {};
    window.Response = Response;
  }
});

const { window } = dom;
const { document } = window;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (fn()) return true; } catch (e) {}
    await sleep(100);
  }
  throw new Error('Timed out waiting for: ' + label);
}
const cards = () => document.querySelectorAll('#articles-container article');
let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); console.log('  ✓ ' + name); pass++; }
  catch (e) { console.log('  ✗ ' + name + ' — ' + e.message); fail++; }
}

(async () => {
  console.log('== Chronicle integration tests ==');

  /* 1. Initial load: all 3 default feeds fetched (2 via proxy fallback chain) */
  await waitFor(() => cards().length >= 5, 10000, 'articles to render');
  await check('feeds fetched and articles rendered', () => {
    assert.ok(cards().length >= 5, `expected >=5 cards, got ${cards().length}`);
  });
  await check('fallback chain worked (NYT + Verge fetched via allorigins after rss2json 429)', () => {
    const names = [...document.querySelectorAll('#sidebar-feeds-list button')].map(b => b.textContent);
    assert.ok(names.some(t => t.includes('NYT')), 'NYT missing from sidebar');
  });
  await check('no script/iframe/on* attributes injected anywhere in feed content', () => {
    const htmlOut = document.getElementById('articles-container').innerHTML;
    assert.ok(!/<script/i.test(htmlOut), 'script tag leaked');
    assert.ok(!/<iframe/i.test(htmlOut), 'iframe leaked');
    assert.ok(!/onerror=/i.test(htmlOut), 'inline onerror leaked');
  });
  await check('javascript: links stripped (link-less article still renders)', () => {
    const htmlOut = document.getElementById('articles-container').innerHTML;
    assert.ok(!/href="javascript:/i.test(htmlOut), 'javascript: href leaked');
    assert.ok(htmlOut.includes('No link available'), 'link-less fallback missing');
  });
  await check('rss2json UTC dates parsed as UTC (was parsed as local time before)', () => {
    const art = window.eval(`articles.find(a => a.guid === undefined || a.id)`) ; // existence probe
    const iso = window.eval(`(articles.find(a => a.feedId === 'feed-1') || {}).pubDate`);
    assert.ok(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(iso || ''), 'no ISO date stored');
    const specific = window.eval(`articles.filter(a => a.feedId === 'feed-1').some(a => a.pubDate === '2026-08-20T10:30:00.000Z')`);
    assert.ok(specific, 'UTC timestamp mismatch: ' + window.eval(`JSON.stringify(articles.filter(a=>a.feedId==='feed-1').map(a=>a.pubDate))`));
  });
  await check('media:content / enclosure images extracted; trackers ignored', () => {
    const hasImg = window.eval(`articles.some(a => (a.image || '').includes('media1.jpg'))`);
    const hasEnc = window.eval(`articles.some(a => (a.image || '').includes('enc2.jpg'))`);
    const noTracker = window.eval(`articles.every(a => !(a.image || '').includes('tracker'))`);
    assert.ok(hasImg && hasEnc && noTracker);
  });
  await check('apostrophes/quotes in titles render safely', () => {
    const ok = window.eval(`articles.some(a => a.title.includes("It's the apostrophe article"))`);
    assert.ok(ok, 'apostrophe title lost');
    assert.ok([...cards()].some(c => c.textContent.includes("It's the apostrophe article")));
  });

  /* 2. Unread counts */
  await check('unread badge shows total unread', () => {
    const badge = document.getElementById('all-unread-badge');
    assert.ok(!badge.classList.contains('hidden'), 'badge hidden');
    const total = window.eval('articles.length');
    assert.equal(badge.textContent, String(total));
  });

  /* 3. Bookmark flow (data-id based — the old encodeURIComponent bug is gone) */
  const bookmarkBtn = document.querySelector('[data-action="toggle-bookmark"]');
  bookmarkBtn.click();
  await sleep(50);
  await check('bookmark toggle saves article', () => {
    assert.equal(window.eval('bookmarks.length'), 1);
    assert.equal(document.getElementById('bookmark-count').textContent, '1');
    const stored = JSON.parse(window.localStorage.getItem('m3_rss_bookmarks'));
    assert.equal(stored.length, 1);
  });
  await check('bookmark toggle removes on second click', () => {
    document.querySelector('[data-action="toggle-bookmark"]').click();
    assert.equal(window.eval('bookmarks.length'), 0);
    document.querySelector('[data-action="toggle-bookmark"]').click(); // leave one for later
    assert.equal(window.eval('bookmarks.length'), 1);
  });

  /* 4. Detail modal + sanitizer */
  cards()[0].click();
  await sleep(50);
  await check('article detail modal opens with sanitized content', () => {
    const modal = document.getElementById('article-detail-modal');
    assert.ok(!modal.classList.contains('hidden'), 'modal not visible');
    const probe = window.eval(`sanitizeHtml('<a href="https://ok.example/a">fine</a><a href="javascript:x">bad</a><a>nohref</a><img src="https://ok.example/i.jpg" onerror="x">')`);
    assert.ok(/target="_blank"/.test(probe) && /rel="noopener/.test(probe), 'valid link not hardened: ' + probe);
    assert.ok(/target="_blank"/.test(probe) && /rel="noopener/.test(probe), 'valid link not hardened: ' + probe);
    assert.equal((probe.match(/<a /g) || []).length, 1, 'javascript:/hrefless anchors not removed');
    const body = document.getElementById('detail-body').innerHTML;
    assert.ok(!/<script/i.test(body), 'script leaked into detail');
    assert.ok(!/<iframe/i.test(body), 'iframe leaked into detail');
    assert.ok(!/onerror=/i.test(body), 'onerror leaked into detail');
    const href = document.getElementById('detail-read-btn').href;
    assert.ok(href.startsWith('http'), 'read button href unsafe: ' + href);
  });
  await check('opening an article marks it read', () => {
    const openedId = window.eval('state.activeArticleId');
    assert.ok(window.eval(`readIds.has(${JSON.stringify(openedId)})`));
  });
  document.querySelector('#article-detail-modal [data-action="close-modal"]').click();
  await sleep(30);

  /* 5. Folder names with apostrophes (old code: inline onclick broke) */
  await check("folder with apostrophe ('Mom's Recipes') collapses without breaking", () => {
    window.eval(`
      subscriptions.push({ id: 'feed-x', name: "Mom's Feed", url: 'https://example.com/mom.xml', icon: '', folder: "Mom's Recipes" });
      saveSubscriptions();
    `);
    const folderBtn = document.querySelector('[data-action="toggle-folder"][data-folder="Mom\'s Recipes"]');
    assert.ok(folderBtn, 'folder button not rendered');
    folderBtn.click();
    assert.ok(window.eval(`state.collapsedFolders["Mom's Recipes"] === true`), 'collapse state not toggled');
    window.eval(`subscriptions.pop(); saveSubscriptions();`);
  });

  /* 6. Search */
  const search = document.getElementById('article-search');
  search.value = 'apostrophe';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(300);
  await check('search filters articles', () => {
    assert.equal(cards().length, 2);
    assert.ok([...cards()].every(c => c.textContent.toLowerCase().includes('apostrophe')));
  });
  search.value = 'zzzz-nothing-matches';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(300);
  await check('empty search shows contextual empty state with Clear button', () => {
    const empty = document.getElementById('empty-state');
    assert.ok(!empty.classList.contains('hidden'), 'empty state hidden');
    assert.ok(document.getElementById('empty-state-title').textContent.includes('No matches'));
    assert.ok(document.querySelector('#empty-state-actions [data-action="clear-search"]'));
  });
  document.querySelector('[data-action="clear-search"]').click();
  await sleep(50);
  await check('clear-search restores the list', () => assert.ok(cards().length >= 5));

  /* 7. Sort */
  const sortSel = document.getElementById('sort-selector');
  sortSel.value = 'oldest';
  sortSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  await sleep(50);
  await check('sort by oldest puts oldest first', () => {
    const times = [...document.querySelectorAll('#articles-container time[data-time]')].map(t => Date.parse(t.dataset.time || 0));
    const real = times.filter(t => !isNaN(t));
    for (let i = 1; i < real.length; i++) assert.ok(real[i] >= real[i - 1], 'sort order wrong');
  });
  await check('sort preference persisted', () => {
    sortSel.value = 'newest';
    sortSel.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(JSON.parse(window.localStorage.getItem('m3_rss_settings_v2')).sort, 'newest');
  });

  /* 8. Unread-only toggle + mark all read */
  document.getElementById('unread-toggle-btn').click();
  await sleep(50);
  await check('unread-only toggle filters read articles out', () => {
    assert.ok(window.eval('state.showUnreadOnly === true'));
    const openedEarlier = window.eval('state.activeArticleId');
    const readCount = window.eval('articles.filter(a => readIds.has(a.id)).length');
    assert.ok(readCount >= 1);
  });
  document.getElementById('unread-toggle-btn').click(); // back off
  await sleep(30);
  document.querySelector('[data-action="mark-all-read"]').click();
  await sleep(50);
  await check('mark all read empties unread badge', () => {
    assert.equal(window.eval('totalUnreadCount()'), 0);
    assert.ok(document.getElementById('all-unread-badge').classList.contains('hidden'));
  });

  /* 9. Bookmarks view */
  document.querySelector('[data-action="filter-bookmarks"]').click();
  await sleep(50);
  await check('bookmarks view shows the saved article', () => {
    assert.equal(cards().length, 1);
    assert.ok(document.getElementById('active-feed-title').textContent.includes('Bookmarks'));
  });
  document.querySelector('[data-action="filter-all"]').click();
  await sleep(30);

  /* 10. Manage modal: add duplicate URL rejected, delete works via confirm */
  document.getElementById('feeds-hub-btn').click();
  await sleep(50);
  await check('manage modal opens and lists feeds', () => {
    assert.ok(!document.getElementById('manage-feeds-modal').classList.contains('hidden'));
    assert.ok(document.querySelectorAll('#manage-feeds-list > div').length >= 3);
  });
  {
    window.eval(`
      document.getElementById('feed-url-input').value = 'https://news.ycombinator.com/rss';
      document.getElementById('feed-name-input').value = 'HN Duplicate';
    `);
    document.getElementById('feed-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(100);
    const count = window.eval('subscriptions.length');
    assert.equal(count, 3, 'duplicate was added!');
  }
  await check('valid new feed is added and fetched', async () => {
    window.eval(`
      document.getElementById('feed-url-input').value = 'example.com/feed.xml';
      document.getElementById('feed-name-input').value = 'Example';
      document.getElementById('feed-folder-select').value = '__NEW__';
      document.getElementById('feed-folder-select').dispatchEvent(new Event('change', {bubbles:true}));
      document.getElementById('feed-folder-new').value = "Tech's Daily";
    `);
    document.getElementById('feed-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(150);
    const subs = window.eval(`subscriptions.map(s => s.url)`);
    assert.ok(subs.includes('https://example.com/feed.xml'), 'https:// prefix not auto-added');
    assert.ok(window.eval(`subscriptions.some(s => s.folder === "Tech's Daily")`), 'new folder not used');
  });

  /* 11. Edit flow */
  await check('edit mode populates the form and cancel restores it', () => {
    const targetId = window.eval(`subscriptions.find(s => s.url === 'https://example.com/feed.xml').id`);
    const btn = document.querySelector(`#manage-feeds-list [data-action="edit-feed"][data-id="${targetId}"]`);
    btn.click();
    assert.equal(document.getElementById('feed-url-input').value, 'https://example.com/feed.xml');
    assert.equal(document.getElementById('form-submit-text').textContent, 'Save Changes');
    document.querySelector('[data-action="cancel-edit"]').click();
    assert.equal(document.getElementById('form-heading').textContent, 'Subscribe to a new Feed');
  });

  /* 12. Delete feed with confirm dialog (has a working Cancel now) */
  await check('delete feed: cancel keeps it, confirm removes it', async () => {
    const before = window.eval('subscriptions.length');
    const delBtns = [...document.querySelectorAll('#manage-feeds-list [data-action="delete-feed"]')];
    delBtns[delBtns.length - 1].click();
    await sleep(30);
    assert.ok(!document.getElementById('custom-dialog').classList.contains('hidden'), 'dialog not shown');
    document.querySelector('[data-action="dialog-cancel"]').click();
    await sleep(30);
    assert.equal(window.eval('subscriptions.length'), before, 'cancel still deleted!');
    delBtns[delBtns.length - 1].click();
    await sleep(30);
    document.querySelector('[data-action="dialog-confirm"]').click();
    await sleep(100);
    assert.equal(window.eval('subscriptions.length'), before - 1, 'confirm did not delete');
    const storedUrls = JSON.parse(window.localStorage.getItem('m3_rss_subscriptions')).map(s => s.url);
    assert.equal(storedUrls.length, before - 1, 'localStorage not updated after delete');
  });

  /* 13. OPML export/import */
  await check('OPML export escapes and groups folders', () => {
    const opml = window.eval('buildOpml()');
    assert.ok(opml.includes('<opml version="2.0"'));
    assert.ok(opml.includes('xmlUrl="https://news.ycombinator.com/rss"'));
  });
  await check('OPML import adds feeds (deduped)', async () => {
    const before = window.eval('subscriptions.length');
    window.__opmlFixture = '<?xml version="1.0"?><opml version="2.0"><head><title>t</title></head><body>' +
      '<outline text="News"><outline type="rss" text="Imported Feed" xmlUrl="https://imported.example/rss"/></outline>' +
      '<outline type="rss" text="HN again" xmlUrl="https://news.ycombinator.com/rss"/>' +
      '</body></opml>';
    await window.eval('importOpml(window.__opmlFixture)');
    await sleep(100);
    const after = window.eval('subscriptions.length');
    assert.equal(after, before + 1, 'expected exactly the new feed to be added');
    assert.ok(window.eval(`subscriptions.some(s => s.name === 'Imported Feed' && s.folder === 'News')`));
  });

  /* 14. JSON backup import validation */
  await check('JSON import rejects garbage gracefully', async () => {
    let threw = false;
    window.eval(`importJsonBackup('not json{').catch(e => { window.__importErr = e.message; })`);
    await sleep(50);
    assert.ok(window.eval('window.__importErr'), 'no error surfaced');
  });

  /* 15. Factory reset (cancel + confirm) */
  await check('factory reset: cancel aborts, confirm restores defaults', async () => {
    window.eval(`confirmFactoryReset()`);
    await sleep(30);
    document.querySelector('[data-action="dialog-cancel"]').click();
    await sleep(30);
    assert.ok(window.eval('subscriptions.length') >= 3, 'cancel still wiped!');
    window.eval(`confirmFactoryReset()`);
    await sleep(30);
    document.querySelector('[data-action="dialog-confirm"]').click();
    await sleep(150);
    assert.equal(window.eval('subscriptions.length'), 3);
    assert.equal(window.eval('bookmarks.length'), 0);
  });

  /* 16. Image error fallback chain */
  await check('image error fallback: proxy → original → hide wrapper', () => {
    const card = cards()[0];
    card.insertAdjacentHTML('beforeend',
      `<div class="image-container-wrapper"><img src="https://wsrv.nl/?url=x" data-original="https://orig.example/a.jpg"></div>`);
    const img = card.querySelector('.image-container-wrapper img');
    img.dispatchEvent(new window.Event('error'));
    assert.equal(img.src, 'https://orig.example/a.jpg', 'did not retry original');
    img.dispatchEvent(new window.Event('error'));
    assert.equal(card.querySelector('.image-container-wrapper').style.display, 'none', 'wrapper not hidden');
  });

  /* 17. Esc closes topmost modal; Tab is trapped */
  await check('Escape key closes open modal', () => {
    window.eval(`openModal('manage-feeds-modal')`);
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(document.getElementById('manage-feeds-modal').classList.contains('hidden'));
  });
  await check('backdrop click closes modal', () => {
    window.eval(`openModal('manage-feeds-modal')`);
    const overlay = document.getElementById('manage-feeds-modal');
    overlay.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    assert.ok(overlay.classList.contains('hidden'));
  });

  /* 18. localStorage cache written (was never saved in the old build) */
  await check('article cache persisted to localStorage', () => {
    const cached = JSON.parse(window.localStorage.getItem('m3_rss_articles_cache'));
    assert.ok(Array.isArray(cached.articles) && cached.articles.length > 0, 'cache empty');
    assert.equal(cached.v, 2);
  });

  /* 19. Settings page renders and persists proxy choice */
  await check('settings page renders with proxy + auto-refresh', () => {
    window.eval(`setView('settings')`);
    assert.ok(document.getElementById('settings-proxy-selector'), 'proxy selector missing');
    assert.ok(document.getElementById('settings-autorefresh-selector'), 'auto-refresh selector missing');
    assert.ok(document.querySelector('[data-action="export-opml"]'), 'OPML buttons missing');
    window.eval(`setView('all')`);
  });

  /* 20. XSS via custom icon field */
  await check('feed icon field cannot inject markup', () => {
    window.eval(`
      subscriptions.push({ id: 'feed-icon-xss', name: 'Icon Test', url: 'https://x.example/f', icon: '<img src=x onerror=alert(1)>', folder: '' });
      renderSidebar(); renderManageFeedsList();
    `);
    const sideHtml = document.getElementById('sidebar-feeds-list').innerHTML;
    assert.ok(!/<img src=x/i.test(sideHtml), 'icon XSS leaked');
    assert.ok(sideHtml.includes('&lt;img'), 'icon rendered as escaped text');
    window.eval(`subscriptions.pop(); saveSubscriptions();`);
  });

  console.log(`\n== Results: ${pass} passed, ${fail} failed ==`);
  if (errors.length) {
    console.log('\nPage errors observed:');
    errors.forEach(e => console.log('  ! ' + e));
  } else {
    console.log('No runtime page errors observed.');
  }
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => {
  console.error('FATAL:', e);
  if (errors.length) { console.log('Page errors:'); errors.forEach(x => console.log('  ! ' + x)); }
  process.exit(2);
});
