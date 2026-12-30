// v3.2.8: reading wndrr.com's own public pages (the bundle page, and the search a shopper uses). One request at a time with a gap between them,
// as the website answers "too many requests" to a burst. After one of those nothing is asked for 10 minutes. Read-only.
const SITE = 'https://www.wndrr.com';
const GAP_MS = 600;
const TIMEOUT_MS = 8000;
const REST_MS = 10 * 60 * 1000;
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; wndrr-ad-pipeline)' };

const state = { line: Promise.resolve(), restUntil: 0 };
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

// -> the page's text. Throws when the website says no or can't be reached.
function read(path, { fetchImpl = fetch, gapMs = GAP_MS, now = Date.now } = {}) {
  const run = async () => {
    if (now() < state.restUntil) throw new Error('the website asked for a break');
    const res = await fetchImpl(`${SITE}${path}`, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 429 || res.status === 430) state.restUntil = now() + REST_MS;
    if (!res.ok) throw new Error(`the website answered ${res.status}`);
    return res.text();
  };
  const mine = state.line.then(run);
  state.line = mine.then(() => pause(gapMs), () => pause(gapMs));
  return mine;
}

module.exports = { SITE, read, _state: state };
