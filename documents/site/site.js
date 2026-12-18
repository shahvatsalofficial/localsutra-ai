(function () {
  var body = document.body;
  // Theme lives in the head boot script (localsutra-theme). Do not reset it here.
  var mb = document.getElementById('menu-btn');
  function menu(open) { body.classList.toggle('nav-open', open); if (mb) { mb.setAttribute('aria-expanded', String(open)); mb.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); } }
  if (mb) mb.addEventListener('click', function () { menu(!body.classList.contains('nav-open')); });
  var scrim = document.querySelector('.scrim'); if (scrim) scrim.addEventListener('click', function () { menu(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') menu(false); });
  document.querySelectorAll('.side a').forEach(function (a) { a.addEventListener('click', function () { menu(false); }); });
  window.matchMedia('(min-width:960px)').addEventListener('change', function (m) { if (m.matches) menu(false); });

  function copy(text, btn) {
    var done = function () { btn.classList.add('done'); var l = btn.querySelector('.lbl'); if (l) l.textContent = 'Copied'; setTimeout(function () { btn.classList.remove('done'); if (l) l.textContent = 'Copy'; }, 1600); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, function () {});
    else { var t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (e) { /* ignore */ } t.remove(); }
  }
  document.querySelectorAll('[data-copy]').forEach(function (b) { b.addEventListener('click', function () { copy(b.getAttribute('data-copy'), b); }); });
  document.querySelectorAll('.codewrap').forEach(function (w) {
    var pre = w.querySelector('pre'); if (!pre) return;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'copy'; b.setAttribute('aria-label', 'Copy code');
    var s = document.createElement('span'); s.className = 'lbl'; s.textContent = 'Copy'; b.appendChild(s); b.addEventListener('click', function () { copy(pre.innerText.replace(/\n$/, ''), b); }); w.appendChild(b);
  });

  var links = document.querySelectorAll('.toc-r a');
  if (links.length && 'IntersectionObserver' in window) {
    var map = {}; links.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { links.forEach(function (l) { l.classList.remove('on'); }); var a = map[e.target.id]; if (a) a.classList.add('on'); } });
    }, { rootMargin: '-80px 0px -70% 0px' });
    Object.keys(map).forEach(function (id) { var h = document.getElementById(id); if (h) io.observe(h); });
  }

  // Optional docs visit count: Consent Mode defaults stay denied until Accept.
  // Decline never loads GTM/GA. The CLI is unrelated and still sends nothing.
  var cfg = window.__LS_ANALYTICS || {};
  var KEY = cfg.key || 'ls-docs-analytics';
  var GTM = cfg.gtm || 'GTM-KRFCN2HG';
  var GA = cfg.ga || 'G-Y4PL5XP428';
  var PRIVACY = (body.getAttribute('data-privacy-href') || '06-security-and-privacy.html') + '#optional-visit-count';
  var gtmLoaded = false;
  var banner = null;
  var lastFocus = null;

  function gtag() {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(arguments);
  }
  window.gtag = window.gtag || gtag;

  function readChoice() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function writeChoice(value) {
    try { localStorage.setItem(KEY, value); } catch (e) { /* private mode */ }
  }
  function loadGtm() {
    if (gtmLoaded || document.querySelector('script[data-ls-gtm]')) {
      gtmLoaded = true;
      return;
    }
    gtmLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
    var first = document.getElementsByTagName('script')[0];
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(GTM);
    s.setAttribute('data-ls-gtm', GTM);
    if (first && first.parentNode) first.parentNode.insertBefore(s, first);
    else document.head.appendChild(s);
  }
  function grant() {
    gtag('consent', 'update', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
    writeChoice('1');
    loadGtm();
    gtag('event', 'localsutra_consent_granted', { send_to: GA });
    hideBanner();
  }
  function deny() {
    gtag('consent', 'update', {
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
    writeChoice('0');
    hideBanner();
  }
  function hideBanner() {
    if (!banner) return;
    banner.classList.remove('is-open');
    banner.setAttribute('hidden', '');
    body.classList.remove('consent-open');
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }
  function showBanner(force) {
    if (!banner) buildBanner();
    if (!force && (readChoice() === '1' || readChoice() === '0')) return;
    lastFocus = document.activeElement;
    banner.removeAttribute('hidden');
    requestAnimationFrame(function () { banner.classList.add('is-open'); });
    body.classList.add('consent-open');
    var prefer = banner.querySelector('[data-consent-decline]');
    if (prefer) prefer.focus();
  }
  function buildBanner() {
    banner = document.createElement('div');
    banner.id = 'ls-consent';
    banner.className = 'ls-consent';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-modal', 'false');
    banner.setAttribute('aria-labelledby', 'ls-consent-title');
    banner.setAttribute('aria-describedby', 'ls-consent-desc');
    banner.setAttribute('hidden', '');
    banner.innerHTML =
      '<div class="ls-consent-card">' +
        '<div class="ls-consent-mark" aria-hidden="true"></div>' +
        '<div class="ls-consent-copy">' +
          '<p class="ls-consent-kicker">Docs site only</p>' +
          '<h2 id="ls-consent-title">Optional visit count</h2>' +
          '<p id="ls-consent-desc">This docs site can use Google Tag Manager (' + GTM +
            ') and Google Analytics 4 (' + GA +
            ') to count page views. The CLI still sends nothing. Decline keeps the trackers off.</p>' +
          '<p class="ls-consent-more"><a href="' + PRIVACY + '">Privacy details</a></p>' +
        '</div>' +
        '<div class="ls-consent-actions">' +
          '<button type="button" class="ls-consent-btn ghost" data-consent-decline>Decline</button>' +
          '<button type="button" class="ls-consent-btn primary" data-consent-accept>Accept analytics</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(banner);
    banner.querySelector('[data-consent-accept]').addEventListener('click', grant);
    banner.querySelector('[data-consent-decline]').addEventListener('click', deny);
  }

  var choice = readChoice();
  if (choice === '1') {
    gtag('consent', 'update', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
    loadGtm();
  } else if (choice !== '0') {
    showBanner(false);
  }

  document.querySelectorAll('[data-consent-open]').forEach(function (el) {
    el.addEventListener('click', function (e) {
      e.preventDefault();
      showBanner(true);
    });
  });

  // One orchestrated scroll reveal for landing sections (respects reduced motion via CSS).
  var revealNodes = document.querySelectorAll('.section, .stats, .band');
  if (revealNodes.length && 'IntersectionObserver' in window) {
    revealNodes.forEach(function (n) { n.classList.add('ls-reveal'); });
    var rio = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('is-in');
          rio.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    revealNodes.forEach(function (n) { rio.observe(n); });
  } else {
    revealNodes.forEach(function (n) { n.classList.add('is-in'); });
  }
})();
