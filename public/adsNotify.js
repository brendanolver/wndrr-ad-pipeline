// v2.5.3 (WNDRR, 10 Dec 2026): "would be good if we could get it to send a notification onto the screen so the user can go do
// something else on their laptop and they get notified when its done".
// Watches the ads this person started (GET /api/ai-cloud/my-jobs), from any page of the app, while any are being made. When a set
// is made (or couldn't be), it shows the computer's own notification (the browser asks once, the first time a Make button is
// pressed), a message in the app, and a ✅ in the tab's title until the tab is looked at. Clicking the notification opens that
// product. Several tabs open: the notification shows once (same tag; each job is noted as told in localStorage).
(function () {
  const WATCH_KEY = 'wndrr-ads-watching';
  const TOLD_KEY = 'wndrr-ads-told';
  const EVERY_MS = 20 * 1000;
  // Requests that start ads: Make ads, Redo (Make again with these changes), Song & hook, Make my ads, Overall Drop Creative,
  // and the AI Ads Builder page's own clips (v3.1.0).
  const STARTS = /^\/(ai-cloud\/(jobs|redo|remake|mine)|drop-creatives\/\d+\/make-ads|ai-uploads\/(make|retry)|ai-builder\/jobs)(\?|$)/;
  // The buttons that start them all begin with "Make" ("+ Make ads", "Make again", "Make it with these", "Make my ads", ...).
  const MAKE_BUTTON = /^\+?\s*make\b/i;

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const whatOf = (j) => {
    const concept = !j.concept_name ? 'Ads' : j.concept_name === 'AI Pick' ? 'Ad' : j.concept_name; // AI Pick: no style picked (lib/clipUploads.js)
    const product = j.product_name || j.folder_name || '';
    return product ? `${concept} for ${product}` : concept;
  };
  const linkOf = (j) => (j.drop_id && j.product_code ? `#drops/${j.drop_id}/product/${encodeURIComponent(j.product_code)}`
    : j.drop_id ? `#drops/${j.drop_id}` : j.upload_set ? '#ai-builder' : '');

  // What changed since last time: the watched jobs that are now made or failed (a cancelled one, or one gone from the list, is
  // just dropped), and what is still being made.
  function diff(watching, jobs, told = new Set()) {
    const byId = new Map(jobs.map((j) => [Number(j.id), j]));
    const next = new Map();
    const finished = [];
    for (const j of jobs) if (j.status === 'queued' || j.status === 'working') next.set(Number(j.id), true);
    for (const id of watching.keys()) {
      const j = byId.get(Number(id));
      if (!j || next.has(Number(id))) continue;
      if ((j.status === 'done' || j.status === 'failed') && !told.has(Number(id))) finished.push(j);
    }
    return { next, finished };
  }

  // The notification's words for the jobs that just finished.
  function messageOf(finished) {
    const made = finished.filter((j) => j.status === 'done');
    const failed = finished.filter((j) => j.status === 'failed');
    if (finished.length === 1) {
      const j = finished[0];
      if (j.status === 'failed') return { title: "Ads couldn't be made", body: `${whatOf(j)}${j.error ? `: ${j.error}` : ''}`, link: linkOf(j) };
      return { title: j.videos === 1 ? 'Your ad is ready' : 'Your ads are ready', body: `${whatOf(j)}${j.videos ? ` · ${plural(j.videos, 'ad')}` : ''}`, link: linkOf(j) };
    }
    const title = failed.length && made.length ? `${plural(made.length, 'set')} of ads ready, ${failed.length} couldn't be made`
      : failed.length ? `${plural(failed.length, 'set')} of ads couldn't be made`
        : `${plural(made.length, 'set')} of ads ready`;
    const links = [...new Set(finished.map(linkOf))];
    return { title, body: finished.map(whatOf).join('\n'), link: links.length === 1 ? links[0] : '' };
  }

  const exported = { diff, messageOf, STARTS, MAKE_BUTTON };
  if (typeof window === 'undefined') { module.exports = exported; return; }

  let watching = new Map();
  let timer = null;
  let running = false;
  let titleBase = null;

  const readJSON = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; } };
  const writeJSON = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };
  const loadWatching = () => new Map(readJSON(WATCH_KEY, []).map((id) => [Number(id), true]));
  const saveWatching = () => writeJSON(WATCH_KEY, [...watching.keys()]);
  const toldSet = () => new Set(readJSON(TOLD_KEY, []).map(Number));
  const markTold = (ids) => writeJSON(TOLD_KEY, [...toldSet(), ...ids].slice(-100));

  const canNotify = () => typeof window.Notification === 'function';
  const ask = () => {
    if (!canNotify() || Notification.permission !== 'default') return;
    try {
      const p = Notification.requestPermission();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* an old browser */ }
  };

  const markTitle = (text) => {
    if (titleBase === null) titleBase = document.title;
    document.title = `${text} · ${titleBase}`;
  };
  const clearTitle = () => {
    if (titleBase !== null) { document.title = titleBase; titleBase = null; }
  };

  function tell(finished) {
    const msg = messageOf(finished);
    const lookingAtIt = document.visibilityState === 'visible' && document.hasFocus();
    if (!lookingAtIt && canNotify() && Notification.permission === 'granted') {
      try {
        const n = new Notification(msg.title, {
          body: msg.body,
          icon: 'brand/favicon-32.png',
          tag: `wndrr-ads-${finished.map((j) => j.id).join('-')}`,
        });
        n.onclick = () => {
          window.focus();
          if (msg.link === '#ai-builder') window.switchTab('ai-builder'); // that page has no address of its own
          else if (msg.link) window.location.hash = msg.link;
          n.close();
        };
      } catch { /* the in-app message below still shows */ }
    }
    const allFailed = finished.every((j) => j.status === 'failed');
    if (!lookingAtIt) markTitle(allFailed ? "⚠️ Ads couldn't be made" : '✅ Ads ready');
    if (typeof toast === 'function') toast(`${msg.title}: ${msg.body.replace(/\n/g, ', ')}`, allFailed);
  }

  async function check() {
    timer = null;
    if (!running) return;
    let jobs;
    try {
      const res = await fetch('/api/ai-cloud/my-jobs', { credentials: 'same-origin' });
      if (res.status === 401 || res.status === 403) { stop(); return; } // signed out, or no access to AI ads
      if (!res.ok) throw new Error(String(res.status));
      jobs = (await res.json()).jobs || [];
    } catch {
      schedule(); // the app was unreachable for a moment: try again
      return;
    }
    const { next, finished } = diff(watching, jobs, toldSet());
    if (finished.length) {
      markTold(finished.map((j) => Number(j.id)));
      tell(finished);
    }
    watching = next;
    saveWatching();
    schedule();
  }

  function schedule() {
    if (!running || timer || !watching.size) return; // nothing being made: no checking until something starts
    timer = setTimeout(check, EVERY_MS);
  }

  function checkSoon(ms = 1500) {
    if (!running) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(check, ms);
  }

  function start() {
    if (running) return;
    running = true;
    watching = loadWatching();
    checkSoon(3000); // what's being made now, and anything that finished while the app was closed
  }

  function stop() {
    running = false;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  // After the sign-out: another person may use this computer next.
  function forget() {
    stop();
    watching = new Map();
    try { localStorage.removeItem(WATCH_KEY); } catch { /* private mode */ }
  }

  // Called by api() (app.js) after each request that worked.
  function afterRequest(path, opts) {
    if (opts && String(opts.method || '').toUpperCase() === 'POST' && STARTS.test(path)) checkSoon();
  }

  // The browser only lets a page ask to show notifications while someone is clicking.
  document.addEventListener('click', (e) => {
    const button = e.target && e.target.closest && e.target.closest('button');
    if (button && MAKE_BUTTON.test(button.textContent.trim())) ask();
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { clearTitle(); if (watching.size) checkSoon(500); }
  });
  window.addEventListener('focus', clearTitle);

  window.adsNotify = { ...exported, start, stop, forget, afterRequest, checkSoon };
})();
