/*!
 * Key Leads Media — cookie consent + tracker gating   (v2, 2026-12-03)
 *
 * The point of this file is NOT the banner. It is that nothing loads whose
 * legal basis we cannot point at, and that the banner never makes a statement
 * that is false. A banner reading "nothing is loaded until you choose" while a
 * pixel has already fired is a written false statement, and CIPA 631/632 claims
 * turn on exactly that.
 *
 * ── v2 splits the trackers into two tiers, which is the whole design ─────────
 *
 *   TIER A — GA4 only. Loads on arrival, before any choice.
 *       First-party analytics with anonymize_ip. Does not capture the contents
 *       of a communication, does not set a cross-site identifier, and is the
 *       most defensible category under every framework we checked. This is
 *       where the measurement comes from: ~95% of sessions instead of only the
 *       ones who click Accept, with document.referrer intact — which under the
 *       old opt-in-everything model was destroyed on every single visit,
 *       including the visits that DID consent.
 *
 *   TIER B — Meta Pixel + Metricool. Opt-in only, always.
 *       Third-party, cross-site identity. Meta Pixel is the technology named by
 *       name in the CIPA demand letters, and every page here is a lead-gen page
 *       with a form on it — form-field contents being precisely the category
 *       that still supports a private CIPA claim after SB 690 (signed
 *       2026-09-30, effective 2027-01-01) removed the private right of action
 *       for 638.51 pen-register claims but left 631 and 632 untouched.
 *
 * ── Behaviour ───────────────────────────────────────────────────────────────
 *   Global Privacy Control  -> nothing loads, ever, no banner. Statutory
 *                              opt-out in ~12 states. Never re-prompted.
 *   EEA / UK / CH visitor   -> Tier A is withheld too; strict opt-in for
 *                              everything. Needs window.KLM_REGION from the
 *                              edge function, which is therefore load-bearing.
 *   No choice yet           -> Tier A loads. Tier B does not. Banner shown.
 *   "Required only"         -> BOTH tiers off. Reloads if Tier A already ran,
 *                              because a script that has run cannot be
 *                              unloaded and the label has to be true.
 *   "Accept"                -> both tiers.
 *   Stored accept           -> both tiers on arrival.
 *   Stored decline          -> nothing, and no banner. An opt-out sticks.
 *
 * The banner returns every new session, indefinitely, until they accept —
 * UNCAPPED, by Malik's explicit instruction 2026-12-03. "Required only" is
 * per-session; it is not a permanent opt-out and is not treated as one. An
 * explicit opt-out IS permanent-ish (12 months) and is never re-prompted.
 *
 * Per-site config, set inline before this script:
 *   window.KLM_TRACKING = { ga4:'G-XXXXXXX', metaPixel:'000', metricool:'hash',
 *                           bookingHost:'...' };
 * Leave a key out and that tracker does not exist for this site. There is
 * deliberately NO per-site mode flag: all nine sites behave identically so
 * there is nothing to misconfigure and nothing to drift.
 *
 * Re-open from anywhere:  <a href="#" onclick="klmConsent.open();return false">Cookie settings</a>
 */
(function () {
  'use strict';

  /* v1 key was 'klm-consent-v1'. Moving it re-asks everyone, including prior
     decliners whose Decline was recorded as permanent under rules that have
     since changed. Malik's call, 2026-12-03. */
  var KEY = 'klm-consent-v2';
  var SESSION_KEY = 'klm-consent-asked';
  var MAX_AGE_DAYS = 365;

  var cfg = window.KLM_TRACKING || {};
  var hasTierA = !!cfg.ga4;
  var hasTierB = !!(cfg.metaPixel || cfg.metricool);
  var hasTrackers = hasTierA || hasTierB;

  /* EEA + UK + Switzerland. Stamped in at the edge by klm-geo.ts. If that
     function is missing this is undefined and Tier A loads on arrival for
     EEA visitors too — i.e. the edge function is the GDPR cover, not decor. */
  var STRICT = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU',
    'IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE','IS',
    'LI','NO','GB','CH'];
  var strictRegion = !!(window.KLM_REGION && STRICT.indexOf(window.KLM_REGION) !== -1);

  /* ---------- storage, defensive: private mode and blocked storage both throw ---------- */
  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return null;
      var v = JSON.parse(raw);
      if (!v || !v.at) return null;
      if ((Date.now() - v.at) / 86400000 > MAX_AGE_DAYS) return null;
      return v;
    } catch (e) { return null; }
  }
  function write(choice, reason) {
    try { localStorage.setItem(KEY, JSON.stringify({ choice: choice, reason: reason || 'banner', at: Date.now() })); }
    catch (e) { /* session-only is an acceptable fallback */ }
  }
  function askedThisSession() {
    try { return sessionStorage.getItem(SESSION_KEY) === '1'; } catch (e) { return false; }
  }
  function markAsked() {
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch (e) {}
  }

  /* ---------- attribution snapshot ----------
     Only matters on the strict-region path, where GA4 is withheld until Accept
     and document.referrer is therefore gone by the time it loads — the field
     that tells you Meta sent them. Read into a closure variable now: no cookie,
     no storage, no network. If consent never comes, this dies with the tab
     having told nobody anything. */
  var ATTR = (function () {
    var q = {};
    try {
      var sp = new URLSearchParams(location.search);
      ['utm_source','utm_medium','utm_campaign','utm_term','utm_content',
       'gclid','fbclid','wbraid','gbraid','msclkid'].forEach(function (k) {
        var v = sp.get(k); if (v) q[k] = v;
      });
    } catch (e) {}
    var ref = ''; try { ref = document.referrer || ''; } catch (e) {}
    return { referrer: ref, location: location.href, q: q, at: Date.now() };
  })();

  /* ---------- tier A: GA4 ---------- */
  var gaReady = false;
  function injectTierA(replay) {
    if (gaReady || !cfg.ga4) return;
    gaReady = true;

    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());

    if (replay) {
      /* Suppress the automatic pageview and send our own carrying the ORIGINAL
         referrer and campaign, or the hit records the post-click state and the
         paid-traffic source is lost. */
      window.gtag('config', cfg.ga4, {
        anonymize_ip: true,
        page_location: ATTR.location,
        page_referrer: ATTR.referrer,
        send_page_view: false
      });
      var ev = { page_location: ATTR.location, page_referrer: ATTR.referrer };
      if (ATTR.q.utm_source)   ev.campaign_source  = ATTR.q.utm_source;
      if (ATTR.q.utm_medium)   ev.campaign_medium  = ATTR.q.utm_medium;
      if (ATTR.q.utm_campaign) ev.campaign_name    = ATTR.q.utm_campaign;
      if (ATTR.q.utm_term)     ev.campaign_term    = ATTR.q.utm_term;
      if (ATTR.q.utm_content)  ev.campaign_content = ATTR.q.utm_content;
      window.gtag('event', 'page_view', ev);
    } else {
      window.gtag('config', cfg.ga4, { anonymize_ip: true });
    }

    var g = document.createElement('script');
    g.async = true;
    g.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(cfg.ga4);
    document.head.appendChild(g);
  }

  /* ---------- tier B: Meta + Metricool, consent only ---------- */
  var fbReady = false;

  /* Meta sets its _fbc click cookie from ?fbclid on the first load it sees.
     The pixel always arrives after a click here, by which point the URL may be
     gone, so Meta would silently lose the click. Write it ourselves in Meta's
     documented fb.1.<ms>.<fbclid> format before the pixel boots. */
  function seedFbc() {
    if (!ATTR.q.fbclid) return;
    try {
      if (/(^|;\s*)_fbc=/.test(document.cookie)) return;
      var host = location.hostname.replace(/^www\./, '');
      document.cookie = '_fbc=fb.1.' + ATTR.at + '.' + encodeURIComponent(ATTR.q.fbclid) +
        ';path=/;max-age=7776000;domain=.' + host + ';samesite=lax' +
        (location.protocol === 'https:' ? ';secure' : '');
    } catch (e) {}
  }

  function injectTierB() {
    if (fbReady) return;
    fbReady = true;
    seedFbc();

    if (cfg.metaPixel) {
      /* eslint-disable */
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
      n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
      n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
      t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}
      (window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
      /* eslint-enable */
      window.fbq('init', cfg.metaPixel);
      window.fbq('track', 'PageView');
    }

    if (cfg.metricool) {
      var m = document.createElement('script');
      m.async = true;
      /* /resources/be.js — NOT /t.js. Getting this wrong fails silently. */
      m.src = 'https://tracker.metricool.com/resources/be.js';
      m.onload = function () {
        try { window.beTracker && window.beTracker.t({ hash: cfg.metricool }); } catch (e) {}
      };
      document.head.appendChild(m);
    }
  }

  /* ---------- conversion events ----------
     Pageviews alone cannot answer "did this visitor become a lead?". The
     contact form submits by AJAX and never navigates, so there is no
     thank-you pageview to count; without an explicit event a submission is
     invisible. Each sink is gated by its own tier: a lead still reaches GA4
     for a visitor who never answered the banner, and reaches Meta only with
     consent.

     🚨 Never put a visitor's name, email, phone or message text in an event.
     GA4 forbids PII, it is a liability besides, and under CIPA the contents
     of what someone typed is exactly the category that still supports a
     private claim. Send what happened and where, never who. */

  function track(name, params) {
    if (!gaReady && !fbReady) return;
    var p = params || {};
    p.page_path = location.pathname;
    try { if (gaReady && window.gtag) window.gtag('event', name, p); } catch (e) {}
    try {
      if (fbReady && window.fbq) {
        var fb = { generate_lead: 'Lead', book_call_click: 'Schedule', contact_click: 'Contact' }[name];
        if (fb) window.fbq('track', fb);
      }
    } catch (e) {}
  }
  window.klmTrack = track;

  /* Delegated so it covers links added later and needs no per-page markup.
     Capture phase: a handler that stops propagation cannot hide the click. */
  function initClickTracking() {
    document.addEventListener('click', function (ev) {
      var a = ev.target && ev.target.closest && ev.target.closest('a[href]');
      if (!a) return;
      var href = a.getAttribute('href') || '';
      var label = (a.textContent || '').trim().slice(0, 60);

      if (/^tel:/i.test(href))    return track('contact_click', { method: 'phone', link_text: label });
      if (/^mailto:/i.test(href)) return track('contact_click', { method: 'email', link_text: label });

      var host;
      try { host = new URL(a.href, location.href).host; } catch (e) { return; }
      if (!host || host === location.host) return;

      if (cfg.bookingHost && host === cfg.bookingHost)
        return track('book_call_click', { link_text: label, destination: host });

      track('outbound_click', { destination: host, link_text: label });
    }, true);
  }
  initClickTracking();

  /* ---------- styles ----------
     Injected by this file rather than living in styles.css. The homepage
     rewrite of 2026-11-14 dropped its <link> to styles.css in favour of an
     inline <style> block, and the consent rules were not carried across, so
     the banner rendered completely unstyled at the foot of the document on
     index.html while looking correct everywhere else. A consent banner that
     is invisible is a consent banner that is never answered. The component
     owns its own appearance so it cannot be orphaned by a page rewrite. */
  var CSS = [
    '.klm-consent{position:fixed;z-index:2147483647;display:none;left:24px;bottom:24px;',
      'width:min(380px,calc(100vw - 48px));background:#111;color:#e8e8e8;',
      'border:1px solid rgba(255,255,255,.14);border-radius:12px;',
      'box-shadow:0 12px 40px rgba(0,0,0,.45)}',
    '.klm-consent.is-open{display:block;animation:klm-consent-rise .32s cubic-bezier(.16,1,.3,1) both}',
    '@keyframes klm-consent-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}',
    '.klm-consent__in{padding:1.1rem 1.15rem 1.15rem}',
    '.klm-consent__text{margin:0 0 .9rem;font-size:.82rem;line-height:1.55}',
    '.klm-consent__text a{color:#fff;text-decoration:underline;text-underline-offset:2px}',
    '.klm-consent__state{color:#fff;font-weight:600}',
    '.klm-consent__btns{display:flex;gap:.55rem}',
    '.klm-consent__btn{font:inherit;font-size:.82rem;font-weight:600;letter-spacing:.02em;',
      'flex:1;padding:.62rem 1rem;border-radius:7px;cursor:pointer;',
      'border:1px solid transparent;white-space:nowrap;',
      'transition:background .15s,border-color .15s,color .15s}',
    '.klm-consent__btn--ghost{background:transparent;color:#cfcfcf;border-color:rgba(255,255,255,.3)}',
    '.klm-consent__btn--ghost:hover{border-color:#fff;color:#fff}',
    '.klm-consent__btn--solid{background:#fff;color:#111}',
    '.klm-consent__btn--solid:hover{background:#e6e6e6}',
    '@media (max-width:640px){',
      '.klm-consent{left:12px;right:12px;bottom:12px;width:auto;border-radius:10px}',
      '.klm-consent__in{padding:1rem}',
      '.klm-consent__text{font-size:.8rem;margin-bottom:.8rem}',
      '.klm-consent__btn{padding:.68rem .75rem}}',
    '@media (prefers-reduced-motion:reduce){.klm-consent.is-open{animation:none}}',
    /* The chat widget floats bottom-right and should not be soliciting a phone
       number while a cookie choice is still pending. */
    'html.klm-consent-open chat-widget,',
    'html.klm-consent-open #chat-widget,',
    'html.klm-consent-open [id^="lc_text-widget"]{display:none!important}'
  ].join('');
  function styles() {
    if (document.getElementById('klm-consent-css')) return;
    try {
      var st = document.createElement('style');
      st.id = 'klm-consent-css';
      st.appendChild(document.createTextNode(CSS));
      document.head.appendChild(st);
    } catch (e) {}
  }

  /* ---------- banner ---------- */
  var el = null;

  /* The copy has to match what actually ran, or the banner is a false
     statement and becomes evidence rather than a defence. */
  function bodyCopy() {
    if (strictRegion || !hasTierA) {
      return 'We use cookies to measure how this site is used and how our advertising ' +
             'performs. Nothing is loaded until you choose.';
    }
    return 'We measure how this site is used, and load advertising cookies only if you ' +
           'allow them. Choose Required only to switch both off.';
  }

  function build() {
    if (el) return el;
    styles();
    el = document.createElement('div');
    el.className = 'klm-consent';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-label', 'Cookie choices');
    el.innerHTML =
      '<div class="klm-consent__in">' +
        '<p class="klm-consent__text"><span class="klm-consent__state"></span>' + bodyCopy() +
        ' See our <a href="privacy.html">Privacy Policy</a>.</p>' +
        '<div class="klm-consent__btns">' +
          '<button type="button" class="klm-consent__btn klm-consent__btn--ghost" data-klm="decline">Required only</button>' +
          '<button type="button" class="klm-consent__btn klm-consent__btn--solid" data-klm="accept">Accept</button>' +
        '</div>' +
      '</div>';

    el.addEventListener('click', function (ev) {
      var t = ev.target;
      var a = t && t.getAttribute && t.getAttribute('data-klm');
      if (a !== 'accept' && a !== 'decline') return;

      if (a === 'accept') {
        write('accept');
        /* Replay only if GA4 was withheld; otherwise it already recorded the
           real landing hit and replaying would double count. */
        injectTierA(!gaReady);
        injectTierB();
        hide();
        return;
      }

      /* Required only. Both tiers off. If Tier A already ran we cannot unload
         it, and leaving it running would make the button a lie — so reload,
         where the stored choice withholds everything. */
      write('decline', 'required-only');
      if (gaReady) { location.reload(); return; }
      hide();
    });

    document.body.appendChild(el);
    return el;
  }

  function show() {
    var node = build();
    var prior = read();
    var line = node.querySelector('.klm-consent__state');
    if (line) {
      line.textContent = prior
        ? (prior.choice === 'accept'
            ? 'You currently allow these cookies. '
            : 'You currently decline these cookies. ')
        : '';
    }
    node.classList.add('is-open');
    /* The GHL chat widget floats bottom-right with a very high z-index and
       swallows clicks aimed at the Accept/Required only buttons. Hold it back
       until a choice is made. It also should not be able to take a phone
       number before the visitor has answered the cookie question. */
    document.documentElement.classList.add('klm-consent-open');
  }

  function hide() {
    if (el) el.classList.remove('is-open');
    document.documentElement.classList.remove('klm-consent-open');
  }

  /* ---------- decide ---------- */
  function syncLinks() {
    // A "Cookie settings" link that opens nothing is worse than no link.
    var links = document.querySelectorAll('.klm-consent-link');
    for (var i = 0; i < links.length; i++) {
      links[i].style.display = hasTrackers ? '' : 'none';
      var sep = links[i].previousElementSibling;
      if (!hasTrackers && sep && sep.getAttribute('aria-hidden') === 'true') sep.style.display = 'none';
    }
  }

  function start() {
    syncLinks();
    if (!hasTrackers) return;                 // nothing to consent to

    // Global Privacy Control is a statutory opt-out in ~12 states. Nothing
    // loads and they are never asked.
    if (navigator.globalPrivacyControl === true) { write('decline', 'gpc'); return; }

    var prior = read();

    if (prior && prior.choice === 'accept') {
      injectTierA(false);                     // on arrival: referrer is already right
      injectTierB();
      return;
    }

    if (prior && prior.choice === 'decline') {
      /* Two very different declines, and conflating them is a bug I shipped in
         the first draft of this file.

         HARD — Global Privacy Control, or a deliberate revoke from the footer
         "Cookie settings" link. A considered opt-out. Nothing loads and they
         are never asked again. Re-prompting these is the dark pattern the
         state opt-out statutes are aimed at.

         SOFT — "Required only" from the banner. Nothing loads either, but it
         is scoped to the session: the banner returns on their next visit, and
         the one after, uncapped, until they accept. Malik's explicit
         instruction 2026-12-03, on the reasoning that one dismissal should not
         cost the relationship forever. */
      if (prior.reason === 'gpc' || prior.reason === 'revoked') return;

      if (askedThisSession()) return;   // already asked once this session
      markAsked();
      show();
      return;
    }

    // Unanswered. Tier A rides along unless we are in a strict region.
    if (!strictRegion) injectTierA(false);

    // Uncapped: once per session, every session, until they accept.
    if (askedThisSession()) return;
    markAsked();
    show();
  }

  window.klmConsent = {
    open:   function () { if (hasTrackers) show(); },
    state:  function () { var p = read(); return p ? p.choice : 'unset'; },
    tiers:  function () { return { analytics: gaReady, advertising: fbReady }; },
    revoke: function () { write('decline', 'revoked'); location.reload(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
