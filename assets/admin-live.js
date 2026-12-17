// Bucket Media admin page: while copying (#bm-live data-busy="1"), reload the status part every
// 4 seconds from the same address (GET, same origin) and swap it in with DOM APIs. Forms stay
// outside #bm-live (their nonce comes from the core); when copying ends the page reloads once
// (GET) so the buttons update. Status changes are announced through #bm-announce.
(function () {
  'use strict';
  var EVERY = 4000;
  var GIVE_UP = 450; // about 30 minutes without any change: stop polling
  var timer = null;
  var still = 0;
  var url = window.location.pathname + '?page=bucket-media';

  function busy() {
    var el = document.getElementById('bm-live');
    return !!el && el.getAttribute('data-busy') === '1';
  }

  function schedule() {
    clearTimeout(timer);
    if (busy() && !document.hidden && still < GIVE_UP) timer = setTimeout(tick, EVERY);
  }

  function pillText(root) {
    var p = root && root.querySelector('.rp-pill');
    return p ? p.textContent : '';
  }

  function tick() {
    fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' } })
      .then(function (r) { return r.ok ? r.text() : Promise.reject(r.status); })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var fresh = doc.getElementById('bm-live');
        var old = document.getElementById('bm-live');
        if (!fresh || !old) { still++; return; } // e.g. signed out: the login page came back
        if (fresh.getAttribute('data-busy') !== '1') { window.location.replace(url); return; }
        // Counts, progress label and pill are all text, so text tells whether anything changed.
        if (fresh.textContent === old.textContent) { still++; return; }
        still = 0;
        var before = pillText(old);
        old.replaceWith(document.importNode(fresh, true));
        var after = pillText(document.getElementById('bm-live'));
        var say = document.getElementById('bm-announce');
        if (say && after && after !== before) say.textContent = after;
      })
      .catch(function () { still++; /* offline: try again on the next tick */ })
      .then(schedule);
  }

  document.addEventListener('visibilitychange', schedule);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', schedule);
  else schedule();
})();
