/* =====================================================================
   E-CON Premium UI controller
   - Hash routing for Profile, Settings and Group information pages
   - Realtime-presence presentation + connection state
   - Offline overlay and safe messaging retry
   - Data Saver preference + network usage measurement
   - Emoji composer, image compression helper, mobile bottom navigation
   This file only enhances or coordinates existing functions; it never
   replaces authentication, messaging, calls, groups or community writes.
   ===================================================================== */
(function () {
  'use strict';
  var W = window;
  var $ = function (id) { return document.getElementById(id); };
  var E = W.esc || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var avatar = W.avatarMarkup || function (p) { return E(((p && (p.display_name || p.username)) || 'E').slice(0, 1).toUpperCase()); };
  var toast = function (m) { try { if (typeof W.showToast === 'function') W.showToast(m); else console.log(m); } catch (_) {} };
  var SB = function () { return W.supabase || W.supabaseClient || null; };
  var U = function () { return W.user || null; };
  var P = function () { return W.profile || null; };
  var FR = function () { return W.friendRows || []; };
  var onlineIds = new Set();
  var lastSeenCache = {};
  var APP_VERSION = '2.0.0';

  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (_) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (_) {} }
  };

  /* ---------------------------------------------------------------
     Local preferences
     --------------------------------------------------------------- */
  function dataSaver() { return LS.get('econ-data-saver', '0') === '1'; }
  function applyPrefs() {
    var root = document.documentElement;
    root.dataset.dataSaver = dataSaver() ? 'on' : 'off';
    root.dataset.motion = LS.get('econ-motion-reduced', '0') === '1' ? 'reduced' : 'full';
    var app = $('app');
    if (app) app.classList.toggle('econ-compact', LS.get('econ-compact', '0') === '1');
  }
  function setPref(key, on) {
    LS.set(key, typeof on === 'boolean' ? (on ? '1' : '0') : String(on));
    applyPrefs();
    try { W.dispatchEvent(new CustomEvent('econ-pref', { detail: { key: key, on: !!on } })); } catch (_) {}
  }
  W.econDataSaver = dataSaver;

  /* ---------------------------------------------------------------
     Image compression (client-side, saves mobile data)
     --------------------------------------------------------------- */
  function loadImage(blobOrFile) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blobOrFile);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Image could not be read')); };
      img.src = url;
    });
  }
  W.econCompressImage = async function (file, opts) {
    opts = opts || {};
    if (!file || !/^image\//i.test(file.type || '')) return file;
    if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
    var maxDim = opts.maxDim || 1600;
    var quality = opts.quality || 0.82;
    if (file.size <= (opts.minBytes || 220 * 1024)) return file;
    try {
      var img = await loadImage(file);
      var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      if (!w || !h) return file;
      var scale = Math.min(1, maxDim / Math.max(w, h));
      var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      var canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      var ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, cw, ch);
      var mime = opts.mime || (file.type === 'image/png' && opts.keepPng ? 'image/png' : 'image/webp');
      var blob = await new Promise(function (resolve) {
        canvas.toBlob(function (b) { resolve(b); }, mime, quality);
      });
      if (!blob || blob.size >= file.size) return file;
      var ext = mime === 'image/webp' ? 'webp' : mime === 'image/png' ? 'png' : 'jpg';
      var base = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_') || 'image';
      return new File([blob], base + '.' + ext, { type: mime, lastModified: Date.now() });
    } catch (e) {
      console.warn('E-CON image optimisation skipped', e && e.message);
      return file;
    }
  };

  /* ---------------------------------------------------------------
     Presence presentation
     --------------------------------------------------------------- */
  function normalizeOnline(ids) {
    onlineIds = new Set(Array.isArray(ids) ? ids : []);
    paintPresence();
  }
  function paintPresence() {
    document.querySelectorAll('.presence-dot[data-presence-dot]').forEach(function (dot) {
      var id = dot.getAttribute('data-presence-dot');
      if (id) dot.classList.toggle('online', onlineIds.has(id));
    });
    var ap = W.activePerson || null;
    var handle = $('chatHandle');
    if (handle && ap && !ap.is_group) {
      var base = ap.username ? '@' + ap.username : '';
      if (onlineIds.has(ap.id)) handle.textContent = (base ? base + ' · ' : '') + 'Online';
      else if (lastSeenCache[ap.id]) handle.textContent = (base ? base + ' · ' : '') + 'Last seen ' + relativeTime(lastSeenCache[ap.id]);
      else handle.textContent = base;
    }
    var pill = $('infoPresence');
    if (pill && ap && !ap.is_group && ap.id) {
      if (onlineIds.has(ap.id)) { pill.textContent = 'Online'; pill.className = 'presence-pill online'; }
    }
    var profileLine = document.querySelector('[data-profile-online]');
    if (profileLine) {
      var me = U();
      profileLine.innerHTML = '<span class="presence-dot online"></span>' + (dataSaver() ? 'Active now' : 'Active now on E-CON');
    }
    document.querySelectorAll('[data-group-online-count]').forEach(function (el) {
      var count = el.getAttribute('data-group-online-count');
      var total = +el.getAttribute('data-group-members') || 0;
      var n = 0;
      if (el._memberIds) el._memberIds.forEach(function (id) { if (onlineIds.has(id)) n++; });
      el.textContent = n + ' of ' + total + ' online';
    });
  }
  W.addEventListener('econ-presence', function (e) {
    normalizeOnline(e.detail && e.detail.onlineIds);
  });
  W.econOnlineIds = function () { return Array.from(onlineIds); };

  function relativeTime(iso) {
    var t = new Date(iso).getTime();
    if (!t) return '';
    var d = Date.now() - t;
    if (d < 60000) return 'just now';
    if (d < 3600000) return Math.floor(d / 60000) + 'm ago';
    if (d < 86400000) return Math.floor(d / 3600000) + 'h ago';
    if (d < 604800000) return Math.floor(d / 86400000) + 'd ago';
    return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function refreshPeerLastSeen(id) {
    var sb = SB();
    if (!sb || !id) return;
    sb.from('user_presence').select('is_online,last_seen_at').eq('user_id', id).maybeSingle().then(function (r) {
      if (r && r.data && r.data.last_seen_at) {
        lastSeenCache[id] = r.data.last_seen_at;
        paintPresence();
      }
    }).catch(function () {});
  }
  W.EconUI = W.EconUI || {};
  W.EconUI.refreshPeerLastSeen = refreshPeerLastSeen;

  /* ---------------------------------------------------------------
     Connection / offline experience
     --------------------------------------------------------------- */
  var offlineEl, connEl, offlineBar;
  function buildOffline() {
    offlineEl = document.createElement('div');
    offlineEl.id = 'econOffline';
    offlineEl.className = 'hidden';
    offlineEl.innerHTML =
      '<div class="econ-offline-card" role="alert" aria-live="assertive">' +
        '<div class="econ-offline-icon" aria-hidden="true">' +
          '<svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 8.8a16 16 0 0 1 20 0"/><path d="M5 12.5a11 11 0 0 1 14 0"/><path d="M8.5 16a6 6 0 0 1 7 0"/><path d="M12 20h.01"/><path d="m3 3 18 18"/></svg>' +
        '</div>' +
        '<h2>No Internet Connection</h2>' +
        '<p>Check your internet connection and try again. Messaging will resume automatically when E-CON reconnects.</p>' +
        '<div class="econ-offline-actions">' +
          '<button class="econ-btn primary" id="econOfflineRetry" type="button">Retry Connection</button>' +
          '<button class="econ-btn" id="econOfflineDismiss" type="button">View cached screen</button>' +
        '</div>' +
        '<div class="econ-offline-status"><i></i><span id="econOfflineStatus">You are offline</span></div>' +
      '</div>';
    document.body.appendChild(offlineEl);
    $('econOfflineRetry').addEventListener('click', function () { retryConnection(true); });
    $('econOfflineDismiss').addEventListener('click', function () { offlineEl.classList.add('hidden'); });
  }
  function showOffline(show) {
    if (!offlineEl) return;
    offlineEl.classList.toggle('hidden', !show);
    if (connEl) {
      connEl.classList.add('show');
      connEl.classList.toggle('good', !show);
      connEl.querySelector('span').textContent = show ? 'Offline' : 'Online';
    }
    var composerBar = document.querySelector('.composer');
    if (composerBar) composerBar.classList.toggle('hidden', !show);
  }
  function buildConn() {
    var host = document.querySelector('.side-actions');
    if (!host || $('econConn')) return;
    connEl = document.createElement('div');
    connEl.id = 'econConn';
    connEl.className = 'econ-conn good';
    connEl.innerHTML = '<i></i><span>Online</span>';
    host.insertBefore(connEl, host.firstChild);
  }
  function isProbablyOnline() { return navigator.onLine !== false; }
  async function retryConnection(showResult) {
    var status = $('econOfflineStatus');
    if (status) status.textContent = 'Checking connection…';
    try {
      var ctrl = new AbortController();
      var t = setTimeout(function () { ctrl.abort(); }, 6000);
      var res = await fetch('manifest.webmanifest?ping=' + Date.now(), { method: 'GET', cache: 'no-store', signal: ctrl.signal });
      clearTimeout(t);
      if (!res || !res.ok) throw new Error('No response');
      showOffline(false);
      toast('Connection restored. Welcome back.');
      refreshAfterReconnect();
    } catch (e) {
      showOffline(true);
      if (status) status.textContent = 'Still offline — check Wi-Fi or mobile data';
      if (showResult) toast('Still offline. Check your connection and try again.');
    }
  }
  var _reconnectTimer = null;
  function refreshAfterReconnect() {
    clearTimeout(_reconnectTimer);
    _reconnectTimer = setTimeout(function () {
      try { if (U() && typeof W.loadChats === 'function') W.loadChats(); } catch (_) {}
      try { if (U()) { var rb = $('refreshCommunity'); if (rb) rb.click(); } } catch (_) {}
    }, 400);
  }
  W.addEventListener('online', function () { retryConnection(false); });
  W.addEventListener('offline', function () { showOffline(true); });
  function initConnection() {
    buildOffline();
    buildConn();
    showOffline(!isProbablyOnline());
  }

  function blockWhenOffline(formId, message) {
    var form = $(formId);
    if (!form || form._econOfflineBound) return;
    form._econOfflineBound = true;
    form.addEventListener('submit', function (e) {
      if (isProbablyOnline()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      showOffline(true);
      toast(message || 'You are offline. This was not sent — retry after reconnecting.');
    }, true);
    form.addEventListener('change', function (e) {
      if (isProbablyOnline()) return;
      if (e.target && e.target.matches && e.target.matches('input[type=file]')) {
        e.preventDefault(); e.stopImmediatePropagation();
        try { e.target.value = ''; } catch (_) {}
        toast('You are offline. Media cannot be uploaded until you reconnect.');
      }
    }, true);
  }

  /* ---------------------------------------------------------------
     Mobile bottom navigation
     --------------------------------------------------------------- */
  function buildBottomNav() {
    if ($('econBottomNav')) return;
    var nav = document.createElement('nav');
    nav.id = 'econBottomNav';
    nav.setAttribute('aria-label', 'Primary');
    nav.innerHTML =
      '<div class="bn-inner">' +
        '<button type="button" data-view="chats" class="active"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.9-.9L3 21l1.9-5.1a8.4 8.4 0 0 1-.9-3.9A8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5Z"/></svg><span>Chats</span></button>' +
        '<button type="button" data-view="groups"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg><span>Groups</span></button>' +
        '<button type="button" data-view="community"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 19V5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M14 3v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg><span>Community</span></button>' +
        '<button type="button" data-view="calls"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.15 12.81 19.79 19.79 0 0 1 1.08 4.16 2 2 0 0 1 3.06 2h3a2 2 0 0 1 2 1.72c.13 1 .37 1.98.72 2.92a2 2 0 0 1-.45 2.11L7.09 10a16 16 0 0 0 6.91 6.91l1.27-1.27a2 2 0 0 1 2.11-.45c.94.35 1.92.59 2.92.72A2 2 0 0 1 22 17.92z"/></svg><span>Calls</span></button>' +
        '<button type="button" data-view="profile"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg><span>Profile</span></button>' +
      '</div>';
    var app = $('app');
    if (app && app.parentNode) app.insertAdjacentElement('afterend', nav);
    else document.body.appendChild(nav);
    nav.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-view]');
      if (!b) return;
      var view = b.dataset.view;
      setBottomActive(view);
      if (view === 'profile') { go('#/profile'); return; }
      closeAllPages();
      if (view === 'chats') $('navChats').click();
      if (view === 'groups') $('navGroups').click();
      if (view === 'community') $('navCommunity').click();
      if (view === 'calls') $('navCalls').click();
      var appEl = $('app');
      if (appEl) appEl.classList.remove('mobile-chat');
    });
    var total = $('unreadTotal');
    if (total && W.MutationObserver) {
      new MutationObserver(function () {
        var n = +(total.textContent || 0);
        var b = nav.querySelector('[data-view="chats"]');
        var old = b.querySelector('.bn-badge');
        if (old) old.remove();
        if (n > 0) {
          var s = document.createElement('span');
          s.className = 'bn-badge'; s.textContent = n > 99 ? '99+' : n;
          b.appendChild(s);
        }
      }).observe(total, { childList: true, characterData: true, subtree: true });
    }
  }
  function setBottomActive(view) {
    document.querySelectorAll('#econBottomNav button[data-view]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === view);
    });
  }
  function setRailActive(id) {
    document.querySelectorAll('#sidebar .rail-link').forEach(function (b) {
      b.classList.toggle('active', b.id === id);
    });
  }
  function visibleRailId() {
    if ($('communityHub') && !$('communityHub').classList.contains('hidden')) return 'navCommunity';
    if ($('callsHub') && !$('callsHub').classList.contains('hidden')) return 'navCalls';
    if ($('groupHub') && !$('groupHub').classList.contains('hidden')) return 'navGroups';
    return 'navChats';
  }

  /* ---------------------------------------------------------------
     Hash routing
     --------------------------------------------------------------- */
  var currentPage = null;
  function parseRoute() {
    var h = location.hash || '';
    if (h === '#/profile') return { name: 'profile' };
    if (h === '#/settings') return { name: 'settings' };
    var m = h.match(/^#\/group\/(.+)$/);
    if (m) return { name: 'group', id: decodeURIComponent(m[1]) };
    return { name: 'app' };
  }
  function go(hash) {
    if (location.hash === hash) { applyRoute(); return; }
    location.hash = hash;
  }
  W.EconUI.go = go;
  W.EconUI.showGroupInfo = function (id) { if (id) go('#/group/' + encodeURIComponent(id)); };

  function ensurePage(name, title) {
    var id = 'econPage_' + name;
    var page = $(id);
    var chat = $('chat');
    if (!page && chat) {
      page = document.createElement('section');
      page.id = id;
      page.className = 'econ-page hidden';
      page.setAttribute('role', 'region');
      page.setAttribute('aria-label', title || name);
      chat.appendChild(page);
    }
    return page;
  }
  function closeAllPages() {
    document.querySelectorAll('.econ-page').forEach(function (p) { p.classList.add('hidden'); });
    currentPage = null;
  }
  function pageShell(page, title, sub, body, backHash) {
    page.innerHTML =
      '<header class="econ-page-head">' +
        '<button class="econ-page-back" type="button" data-page-back aria-label="Back">' +
          '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>' +
        '</button>' +
        '<h1>' + E(title) + '</h1>' +
        (sub ? '<span class="econ-chip">' + E(sub) + '</span>' : '') +
      '</header>' +
      '<div class="econ-page-body"><div class="econ-page-inner">' + body + '</div></div>';
    page.querySelector('[data-page-back]').addEventListener('click', function () {
      if (backHash !== undefined) go(backHash);
      else if (location.hash) go('');
      else closeAllPages();
    });
  }
  function applyRoute() {
    var route = parseRoute();
    var app = $('app');
    if (!app || app.classList.contains('hidden') || !U()) {
      if (route.name !== 'app') {
        closeAllPages();
        history.replaceState(null, '', location.pathname + location.search);
      }
      return;
    }
    var previousPage = currentPage;
    closeAllPages();
    if (route.name === 'app') {
      if (app.classList.contains('mobile-chat') && !W.activeId) app.classList.remove('mobile-chat');
      if ($('settingsBtn') && $('settingsBtn').classList.contains('active')) setRailActive(visibleRailId());
      setBottomActive('chats');
      return;
    }
    var chat = $('chat');
    if (chat && W.innerWidth <= 860) app.classList.add('mobile-chat');
    if (route.name === 'profile') { renderProfile(); setBottomActive('profile'); }
    if (route.name === 'settings') { renderSettings(previousPage); setBottomActive('profile'); setRailActive('settingsBtn'); }
    if (route.name === 'group') { renderGroup(route.id); setBottomActive('groups'); }
  }
  W.addEventListener('hashchange', applyRoute);

  /* ---------------------------------------------------------------
     Profile page
     --------------------------------------------------------------- */
  function friendIds() {
    var me = U(); if (!me) return [];
    var set = new Set();
    FR().forEach(function (r) {
      if (r.status !== 'accepted') return;
      var other = r.sender_id === me.id ? r.recipient_id : r.sender_id;
      if (other && other !== me.id) set.add(other);
    });
    return Array.from(set);
  }
  function renderProfile() {
    var me = U(), pr = P();
    if (!me || !pr) return;
    var page = ensurePage('profile', 'Profile');
    var about = pr.bio || 'No bio added yet. Tap edit profile to introduce yourself.';
    var email = me.email || '—';
    var memberSince = pr.created_at ? new Date(pr.created_at).toLocaleDateString([], { month: 'long', year: 'numeric' }) : '—';
    var hideOnline = LS.get('econ-hide-presence', '0') === '1';
    var hideLast = LS.get('econ-hide-lastseen', '0') === '1';
    var body =
      '<section class="econ-profile-hero">' +
        '<div class="avatar">' + avatar(pr) + '</div>' +
        '<div class="econ-profile-meta">' +
          '<h2>' + E(pr.display_name || pr.username || 'E-CON member') + '</h2>' +
          '<div class="handle">@' + E(pr.username || '') + '</div>' +
          '<p class="bio">' + E(about) + '</p>' +
          '<div class="econ-online-line" data-profile-online><span class="presence-dot online"></span>Active now on E-CON</div>' +
          '<div class="econ-hero-actions">' +
            '<button class="econ-btn primary" type="button" data-profile-edit>Edit profile</button>' +
            '<button class="econ-btn" type="button" data-profile-settings>Settings</button>' +
            '<button class="econ-btn" type="button" data-profile-share>Share profile</button>' +
          '</div>' +
        '</div>' +
      '</section>' +
      '<div class="econ-stat-grid" id="econProfileStats">' +
        '<div class="econ-stat"><small>Friends</small><strong>' + friendIds().length + '</strong></div>' +
        '<div class="econ-stat"><small>Chats</small><strong id="econStatChats">—</strong></div>' +
        '<div class="econ-stat"><small>Groups</small><strong id="econStatGroups">—</strong></div>' +
      '</div>' +
      '<div class="econ-section-title">Account information</div>' +
      '<div class="econ-rows">' +
        row('mail', 'Email address', E(email), 'Your sign-in email is private.') +
        row('shield', 'Username', '@' + E(pr.username || ''), 'People can find you with this handle.') +
        row('calendar', 'Member since', E(memberSince), 'Thanks for being part of E-CON.') +
        row('key', 'Account ID', '<span style="font-family:var(--mono);font-size:11px">' + E(String(me.id).slice(0, 8)) + '…</span>', 'Used for support and account recovery.') +
      '</div>' +
      '<div class="econ-section-title">Profile privacy</div>' +
      '<div class="econ-rows">' +
        toggleRow('eye', 'Show my online status', 'Turn off to appear offline while still using E-CON.', !hideOnline, 'privacy-online') +
        toggleRow('clock', 'Share my last seen time', 'When off, E-CON stops updating your last seen time.', !hideLast, 'privacy-lastseen') +
      '</div>' +
      '<div class="econ-card"><div class="econ-empty"><div class="ee-icon">' +
        '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/></svg>' +
      '</div><strong>Your data stays yours</strong><p>E-CON uses Supabase authentication and row-level security. Your email is never shown to other members.</p></div></div>';
    pageShell(page, 'Profile', 'Your account', body);
    page.classList.remove('hidden');
    currentPage = 'profile';

    page.querySelector('[data-profile-edit]').addEventListener('click', function () {
      if (typeof W.econOpenEditProfile === 'function') W.econOpenEditProfile();
      else { var b = $('settingsBtn'); if (b) b.click(); }
    });
    page.querySelector('[data-profile-settings]').addEventListener('click', function () { go('#/settings'); });
    page.querySelector('[data-profile-share]').addEventListener('click', function () {
      var link = location.origin + '/?ref=' + encodeURIComponent((P() && P().username) || '');
      var text = 'Connect with me on E-CON.';
      if (navigator.share) navigator.share({ title: 'E-CON', text: text, url: link }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(link).then(function () { toast('Profile link copied.'); }).catch(function () { toast(link); });
    });
    page.querySelectorAll('[data-toggle-pref]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var k = btn.dataset.togglePref;
        var on = !btn.classList.contains('on');
        setPref(k, on);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (k === 'econ-hide-presence') {
          if (typeof W.econPresenceRefresh === 'function') { try { W.econPresenceRefresh(); } catch (_) {} }
          toast(on ? 'You will appear offline to others.' : 'Your online status is visible again.');
        }
        if (k === 'econ-hide-lastseen') toast(on ? 'Last seen sharing paused.' : 'Last seen sharing enabled.');
      });
    });
    loadProfileCounts();
  }
  function loadProfileCounts() {
    var sb = SB(), me = U();
    if (!sb || !me) return;
    sb.from('conversation_members').select('conversation_id').eq('user_id', me.id).then(function (r) {
      var ids = (r && r.data || []).map(function (x) { return x.conversation_id; }).filter(Boolean);
      var chats = $('econStatChats');
      if (chats) chats.textContent = String(ids.length);
      if (!ids.length) { var g = $('econStatGroups'); if (g) g.textContent = '0'; return; }
      sb.from('conversations').select('id,is_group').in('id', ids).then(function (q) {
        var groups = (q && q.data || []).filter(function (c) { return c.is_group; }).length;
        var g = $('econStatGroups'); if (g) g.textContent = String(groups);
        var c = $('econStatChats'); if (c) c.textContent = String((q && q.data || []).length);
      });
    });
  }

  /* ---------------------------------------------------------------
     Settings page
     --------------------------------------------------------------- */
  function renderSettings(previousPage) {
    var me = U(), pr = P();
    if (!me) return;
    var page = ensurePage('settings', 'Settings');
    var dark = (document.documentElement.dataset.theme || 'dark') !== 'light';
    var privacyOnline = LS.get('econ-hide-presence', '0') !== '1';
    var privacyLast = LS.get('econ-hide-lastseen', '0') !== '1';
    var motionReduced = LS.get('econ-motion-reduced', '0') === '1';
    var body =
      '<div class="econ-card" style="display:flex;align-items:center;gap:14px">' +
        '<div class="avatar" style="width:56px;height:56px;flex-basis:56px;font-size:20px">' + avatar(pr || {}) + '</div>' +
        '<div style="min-width:0;flex:1"><strong style="display:block;font-size:15px">' + E((pr && (pr.display_name || pr.username)) || 'Your account') + '</strong>' +
        '<small style="color:var(--muted);font-size:12px">@' + E((pr && pr.username) || '') + ' · ' + E(me.email || '') + '</small></div>' +
        '<button class="econ-btn" type="button" data-settings-edit>Edit</button>' +
      '</div>' +
      '<div class="econ-section-title">' + ico('user') + 'Account</div>' +
      '<div class="econ-rows">' +
        rowAction('user', 'Edit profile', 'Name, username, photo and bio', 'Edit', 'data-settings-edit') +
        rowAction('shield', 'Privacy and safety', 'Control what other members can see', 'Below', 'data-scroll=\"privacy\"') +
        row('mail', 'Email address', E(me.email || '—'), 'Managed by Supabase authentication.') +
      '</div>' +
      '<div class="econ-section-title" id="econPrivacyAnchor">' + ico('shield') + 'Privacy</div>' +
      '<div class="econ-rows">' +
        toggleRow('eye', 'Show online status', 'Use Realtime Presence to show a green dot.', privacyOnline, 'privacy-online') +
        toggleRow('clock', 'Share last seen', 'Stop updating your last seen time.', privacyLast, 'privacy-lastseen') +
      '</div>' +
      '<div class="econ-section-title">' + ico('bell') + 'Notifications</div>' +
      '<div class="econ-rows">' +
        rowAction('bell', 'Phone notifications', 'Enable push alerts for new messages.', 'Enable', 'data-settings-push') +
        rowAction('volume', 'Sound settings', 'Choose from 10 message tones and 10 call ringtones.', 'Choose', 'data-scroll="sounds"') +
      '</div>' +
      '<div class="econ-section-title" id="econSoundAnchor">' + ico('volume') + 'Sounds</div>' +
      '<div class="econ-rows">' +
        toneRow('message', 'Message tone', 'Plays for incoming and outgoing messages.') +
        toneRow('call', 'Call ringtone', 'Plays for incoming calls and outgoing ringback.') +
      '</div>' +
      '<div class="econ-section-title">' + ico('palette') + 'Appearance</div>' +
      '<div class="econ-rows">' +
        toggleRow('moon', 'Dark theme', 'Switch between the premium dark and light palettes.', dark, 'theme-dark') +
        toggleRow('zap', 'Reduce motion', 'Faster, calmer transitions for low-end devices.', motionReduced, 'motion-reduced') +
        wallpaperRow('chat', 'Chat wallpaper', 'Background for direct conversations.') +
        wallpaperRow('group', 'Group wallpaper', 'Background for group and community chats.') +
      '</div>' +
      '<div class="econ-section-title">' + ico('database') + 'Data and storage</div>' +
      '<div class="econ-rows">' +
        toggleRow('wifi', 'Data Saver', 'Load images only when you tap them and use smaller previews.', dataSaver(), 'data-saver') +
        rowAction('archive', 'Clear cached app shell', 'Frees cached static files. Your account stays signed in.', 'Clear', 'data-settings-clear') +
      '</div>' +
      '<div class="econ-card" id="econUsageCard">' +
        '<div class="econ-section-title" style="padding-top:0">Network usage this session</div>' +
        '<div class="econ-stat-grid" id="econUsageStats"><div class="econ-stat"><small>Downloaded</small><strong>Measuring…</strong></div></div>' +
        '<div class="econ-hero-actions"><button class="econ-btn" type="button" data-usage-refresh>Refresh measurement</button></div>' +
      '</div>' +
      '<div class="econ-section-title">' + ico('help') + 'Help and support</div>' +
      '<div class="econ-rows">' +
        rowAction('help', 'How offline mode works', 'E-CON shows a clear offline screen and never pretends messages were sent.', 'Info', 'data-settings-offline-help') +
        rowAction('share', 'Share E-CON', 'Invite friends to join you on E-CON.', 'Share', 'data-settings-share') +
        rowAction('download', 'Install the app', 'Add E-CON to your home screen for a native-like experience.', 'Install', 'data-settings-install') +
        rowAction('flag', 'Send a complaint', 'Tell our support team about an issue or concern.', 'Write', 'data-settings-complaint') +
        row('info', 'App version', 'E-CON ' + APP_VERSION + ' · PWA', 'Premium messaging for every connection.') +
      '</div>' +
      '<div class="econ-rows"><button class="econ-row" type="button" data-settings-logout style="justify-content:center;color:#ff8fa0;font-weight:650">Sign out of E-CON</button></div>';
    pageShell(page, 'Settings', 'E-CON ' + APP_VERSION, body,
      previousPage === 'profile' ? '#/profile' : '');
    page.classList.remove('hidden');
    currentPage = 'settings';

    bindSettings(page);
    renderUsage();
  }
  function ico(name) {
    var paths = {
      user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
      shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
      bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
      moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
      zap: '<path d="M13 2 3 14h8l-1 8 10-12h-8l1-8Z"/>',
      database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
      help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
      palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 1 0 0 20 2 2 0 0 0 2-2 2 2 0 0 1 2-2h2a4 4 0 0 0 4-4 10 10 0 0 0-10-10Z"/>',
      mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-10 6L2 7"/>',
      flag: '<path d="M4 22V4"/><path d="M4 4c6-4 10 4 16 0v12c-6 4-10-4-16 0"/>',
      calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
      key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
      clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
      volume: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
      wifi: '<path d="M2 8.8a16 16 0 0 1 20 0"/><path d="M5 12.5a11 11 0 0 1 14 0"/><path d="M8.5 16a6 6 0 0 1 7 0"/><path d="M12 20h.01"/>',
      archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
      share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
      download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
      info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'
    };
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || paths.info) + '</svg>';
  }
  function row(icon, title, value, sub) {
    return '<div class="econ-row"><div class="er-icon">' + ico(icon) + '</div><div class="er-meta"><strong>' + E(title) + '</strong>' + (sub ? '<small>' + E(sub) + '</small>' : '') + '</div><div class="er-value">' + value + '</div></div>';
  }
  function rowAction(icon, title, sub, actionLabel, attr) {
    return '<button class="econ-row" type="button" ' + attr + ' style="width:100%;text-align:left"><div class="er-icon">' + ico(icon) + '</div><div class="er-meta"><strong>' + E(title) + '</strong><small>' + E(sub) + '</small></div><span class="er-action">' + E(actionLabel) + '</span></button>';
  }
  function toggleRow(icon, title, sub, on, prefKey) {
    return '<div class="econ-row"><div class="er-icon">' + ico(icon) + '</div><div class="er-meta"><strong>' + E(title) + '</strong><small>' + E(sub) + '</small></div>' +
      '<button class="econ-toggle' + (on ? ' on' : '') + '" type="button" role="switch" aria-pressed="' + (on ? 'true' : 'false') + '" data-toggle-pref="' + E(prefKey) + '" aria-label="' + E(title) + '"></button></div>';
  }
  function toneRow(kind, title, sub) {
    var sounds = W.econSounds;
    var list = sounds && typeof sounds.list === 'function' ? sounds.list(kind) : [];
    var current = sounds && typeof sounds.get === 'function' ? sounds.get(kind) : '';
    var opts = list.map(function (t) {
      return '<option value="' + E(t.id) + '"' + (t.id === current ? ' selected' : '') + '>' + E(t.name) + '</option>';
    }).join('');
    if (!opts) opts = '<option value="">Default tone</option>';
    return '<div class="econ-row econ-tone-row"><div class="er-icon">' + ico(kind === 'call' ? 'bell' : 'volume') + '</div>' +
      '<div class="er-meta"><strong>' + E(title) + '</strong><small>' + E(sub) + '</small></div>' +
      '<div class="econ-tone-controls"><select class="econ-tone-select" data-tone-kind="' + E(kind) + '" aria-label="' + E(title) + '">' + opts + '</select>' +
      '<button class="econ-btn" type="button" data-tone-preview="' + E(kind) + '">Preview</button></div></div>';
  }
  function wallpaperRow(kind, title, sub) {
    var current = '';
    try { current = LS.get('econ-wallpaper-' + kind, 'default'); } catch (_) { current = 'default'; }
    var names = {
      default: 'Default',
      midnight: 'Midnight',
      ocean: 'Ocean',
      forest: 'Forest',
      sunset: 'Sunset',
      lavender: 'Lavender',
      sand: 'Sand',
      doodle: 'WhatsApp-style doodles',
      doodleLight: 'Light doodles',
      doodleNature: 'Nature doodles'
    };
    var hasCustom = false;
    try { hasCustom = !!localStorage.getItem('econ-wallpaper-custom-' + kind); } catch (_) {}
    if (hasCustom) names.custom = 'My gallery photo';
    var opts = Object.keys(names).map(function (id) {
      return '<option value="' + E(id) + '"' + (id === current ? ' selected' : '') + '>' + E(names[id]) + '</option>';
    }).join('');
    var customLabel = kind === 'group' ? 'Choose group photo' : 'Choose chat photo';
    return '<div class="econ-row econ-wallpaper-row"><div class="er-icon">' + ico('palette') + '</div>' +
      '<div class="er-meta"><strong>' + E(title) + '</strong><small>' + E(sub) + '</small></div>' +
      '<div class="econ-wallpaper-controls"><select class="econ-tone-select" data-wallpaper-kind="' + E(kind) + '" aria-label="' + E(title) + '">' + opts + '</select>' +
      '<label class="econ-btn econ-wallpaper-upload">' + E(customLabel) + '<input type="file" accept="image/*" data-wallpaper-upload="' + E(kind) + '" hidden></label></div></div>';
  }
  function openComplaintForm() {
    var profile = P() || {};
    var existing = $('econComplaintBackdrop');
    if (existing) existing.remove();
    var backdrop = document.createElement('div');
    backdrop.id = 'econComplaintBackdrop';
    backdrop.className = 'modal-backdrop econ-complaint-backdrop';
    backdrop.innerHTML =
      '<section class="modal econ-complaint-modal" role="dialog" aria-modal="true" aria-labelledby="econComplaintTitle">' +
        '<header class="modal-head"><div><h2 id="econComplaintTitle">Send a complaint</h2><p class="econ-complaint-intro">Describe what happened and our support team can follow up.</p></div>' +
          '<button class="close" type="button" data-complaint-close aria-label="Close">×</button></header>' +
        '<form class="econ-complaint-form">' +
          '<label class="econ-complaint-field"><span>What is this about?</span><select name="category" required>' +
            '<option value="Technical issue">Technical issue</option><option value="Account access">Account access</option>' +
            '<option value="Privacy concern">Privacy concern</option><option value="Safety concern">Safety concern</option>' +
            '<option value="Other complaint">Other</option></select></label>' +
          '<label class="econ-complaint-field"><span>Your Gmail address (sender)</span><input name="email" type="email" required maxlength="254" autocomplete="email" placeholder="you@gmail.com"></label>' +
          '<label class="econ-complaint-field"><span>Complaint details</span><textarea name="details" required maxlength="3000" rows="6" placeholder="Please describe the issue, including what you expected and what happened."></textarea></label>' +
          '<p class="econ-complaint-note">This opens a Gmail draft addressed to E-CON support. Enter the Gmail account you want to send from above, then check the From account in Gmail and press Send. You can edit the draft before sending.</p>' +
          '<div class="econ-complaint-actions"><button class="econ-btn" type="button" data-complaint-close>Cancel</button><button class="econ-btn primary" type="submit">Continue to Gmail</button></div>' +
        '</form>' +
      '</section>';
    document.body.appendChild(backdrop);
    backdrop.querySelectorAll('[data-complaint-close]').forEach(function (button) {
      button.addEventListener('click', function () { backdrop.remove(); });
    });
    backdrop.addEventListener('click', function (event) {
      if (event.target === backdrop) backdrop.remove();
    });
    backdrop.querySelector('.econ-complaint-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var form = event.currentTarget;
      if (!form.reportValidity()) return;
      var formData = new FormData(form);
      var category = String(formData.get('category') || '').trim();
      var email = String(formData.get('email') || '').trim();
      var details = String(formData.get('details') || '').trim();
      if (!details) {
        form.querySelector('[name="details"]').setCustomValidity('Please describe your complaint.');
        form.reportValidity();
        form.querySelector('[name="details"]').setCustomValidity('');
        return;
      }
      var subject = 'E-CON complaint: ' + category;
      var body = [
        'Complaint details:',
        details,
        '',
        'Sender / reply email: ' + email,
        'E-CON username: ' + (profile.username ? '@' + profile.username : 'Not available'),
        'App version: ' + APP_VERSION,
        '',
        'You can edit or remove these account details before sending.'
      ].join('\n');
      var params = new URLSearchParams({ view: 'cm', fs: '1', to: 'ojoenocholuwapelumi@gmail.com', su: subject, body: body });
      window.location.href = 'https://mail.google.com/mail/?' + params.toString();
    });
    backdrop.querySelector('[name="details"]').focus();
  }
  function bindSettings(page) {
    page.querySelectorAll('[data-toggle-pref]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.dataset.togglePref;
        var on = !btn.classList.contains('on');
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (key === 'theme-dark') { if ((document.documentElement.dataset.theme === 'light') === on) { var t = $('themeToggle'); if (t) t.click(); } applyPrefs(); }
        else if (key === 'motion-reduced') { setPref('econ-motion-reduced', on); toast(on ? 'Reduced motion enabled.' : 'Full animations enabled.'); }
        else if (key === 'data-saver') { setPref('econ-data-saver', on); toast(on ? 'Data Saver on — media loads only when tapped.' : 'Data Saver off — media will load automatically.'); }
        else if (key === 'privacy-online') { setPref('econ-hide-presence', !on); if (typeof W.econPresenceRefresh === 'function') { try { W.econPresenceRefresh(); } catch (_) {} } toast(on ? 'Online status visible.' : 'You now appear offline.'); }
        else if (key === 'privacy-lastseen') { setPref('econ-hide-lastseen', !on); toast(on ? 'Last seen sharing enabled.' : 'Last seen sharing paused.'); }
      });
    });
    page.querySelectorAll('[data-settings-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (typeof W.econOpenEditProfile === 'function') W.econOpenEditProfile();
        else { var x = $('settingsBtn'); if (x) x.click(); }
      });
    });
    page.querySelector('[data-settings-push]') && page.querySelector('[data-settings-push]').addEventListener('click', function () {
      var b = $('pushEnableBtn'); if (b) b.click(); else toast('Push is not available in this browser.');
    });
    page.querySelectorAll('[data-tone-kind]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        if (!W.econSounds) return;
        W.econSounds.set(sel.dataset.toneKind, sel.value);
        if (W.econSounds.unlock) W.econSounds.unlock();
        W.econSounds.preview(sel.dataset.toneKind, sel.value);
        toast((sel.dataset.toneKind === 'call' ? 'Ringtone' : 'Message tone') + ' updated.');
      });
    });
    page.querySelectorAll('[data-tone-preview]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!W.econSounds) { toast('Tone preview is unavailable in this browser.'); return; }
        var sel = page.querySelector('[data-tone-kind="' + btn.dataset.tonePreview + '"]');
        if (W.econSounds.unlock) W.econSounds.unlock();
        W.econSounds.preview(btn.dataset.tonePreview, sel ? sel.value : undefined);
      });
    });
    page.querySelectorAll('[data-wallpaper-kind]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        setPref('econ-wallpaper-' + sel.dataset.wallpaperKind, sel.value);
        if (typeof W.econApplyChatWallpaper === 'function') {
          var kind = typeof W.econActiveChatKind === 'function' ? W.econActiveChatKind() : null;
          if (!kind || kind === sel.dataset.wallpaperKind) W.econApplyChatWallpaper(sel.dataset.wallpaperKind);
        }
        toast((sel.dataset.wallpaperKind === 'group' ? 'Group' : 'Chat') + ' wallpaper updated.');
      });
    });
    page.querySelectorAll('[data-wallpaper-upload]').forEach(function (input) {
      input.addEventListener('change', function () {
        var file = input.files && input.files[0];
        if (!file) return;
        if (!/^image\//.test(file.type)) { toast('Choose an image from your gallery.'); input.value=''; return; }
        if (file.size > 20 * 1024 * 1024) { toast('Choose an image smaller than 20 MB.'); input.value=''; return; }
        var kind = input.dataset.wallpaperUpload;
        var reader = new FileReader();
        reader.onload = function () {
          var image = new Image();
          image.onload = function () {
            var max = 1400;
            var scale = Math.min(1, max / Math.max(image.width, image.height));
            var canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            var ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            var dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            try {
              localStorage.setItem('econ-wallpaper-custom-' + kind, dataUrl);
              setPref('econ-wallpaper-' + kind, 'custom');
              var sel = page.querySelector('[data-wallpaper-kind="' + kind + '"]');
              if (sel) {
                if (!sel.querySelector('option[value="custom"]')) {
                  var option = document.createElement('option');
                  option.value = 'custom';
                  option.textContent = 'My gallery photo';
                  sel.appendChild(option);
                }
                sel.value = 'custom';
              }
              if (typeof W.econApplyChatWallpaper === 'function') W.econApplyChatWallpaper(kind);
              toast((kind === 'group' ? 'Group' : 'Chat') + ' gallery photo updated.');
            } catch (_) {
              toast('This photo is too large to save on the device.');
            }
            input.value = '';
          };
          image.onerror = function () { toast('Could not read that image.'); input.value=''; };
          image.src = String(reader.result);
        };
        reader.onerror = function () { toast('Could not read that image.'); input.value=''; };
        reader.readAsDataURL(file);
      });
    });
    page.querySelector('[data-settings-sound]') && page.querySelector('[data-settings-sound]').addEventListener('click', function () {
      toast('E-CON has no in-app message sounds. Alerts use your browser/phone notification settings — enable Phone notifications above to hear them.');
    });
    page.querySelector('[data-settings-clear]') && page.querySelector('[data-settings-clear]').addEventListener('click', async function () {
      try {
        if (W.caches && caches.keys) {
          var keys = await caches.keys();
          await Promise.all(keys.filter(function (k) { return /^econ-/.test(k); }).map(function (k) { return caches.delete(k); }));
        }
        toast('Cached app shell cleared. Reload to rebuild it.');
      } catch (e) { toast('Could not clear cache on this browser.'); }
    });
    page.querySelector('[data-settings-share]') && page.querySelector('[data-settings-share]').addEventListener('click', function () {
      var b = $('shareBtn'); if (b) b.click();
    });
    page.querySelector('[data-settings-install]') && page.querySelector('[data-settings-install]').addEventListener('click', function () {
      if (window.econInstallApp) { window.econInstallApp(); return; }
      var b = $('installAppBtn'); if (b) b.click();
    });
    page.querySelector('[data-settings-offline-help]') && page.querySelector('[data-settings-offline-help]').addEventListener('click', function () {
      toast('Offline mode keeps the app shell available. Messages are only sent when a connection is confirmed.');
    });
    page.querySelector('[data-settings-complaint]') && page.querySelector('[data-settings-complaint]').addEventListener('click', openComplaintForm);
    page.querySelector('[data-settings-logout]') && page.querySelector('[data-settings-logout]').addEventListener('click', function () {
      var b = $('logout'); if (b) b.click();
    });
    page.querySelector('[data-usage-refresh]') && page.querySelector('[data-usage-refresh]').addEventListener('click', renderUsage);
    page.querySelectorAll('[data-scroll]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = $(b.dataset.scroll === 'sounds' ? 'econSoundAnchor' : 'econPrivacyAnchor'); if (a) a.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }
  function renderUsage() {
    var box = $('econUsageStats');
    if (!box) return;
    var total = 0, count = 0, cached = 0;
    try {
      performance.getEntriesByType('resource').forEach(function (e) {
        count++;
        var size = e.transferSize || e.encodedBodySize || 0;
        total += size;
        if (e.transferSize === 0) cached++;
      });
    } catch (_) {}
    var fmt = function (n) { if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'; return (n / 1048576).toFixed(2) + ' MB'; };
    var stats = '<div class="econ-stat"><small>Transferred</small><strong>' + fmt(total) + '</strong></div>' +
      '<div class="econ-stat"><small>Requests</small><strong>' + count + '</strong></div>' +
      '<div class="econ-stat"><small>From cache</small><strong>' + cached + '</strong></div>';
    box.innerHTML = stats;
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then(function (est) {
        if (!est) return;
        var used = est.usage || 0, quota = est.quota || 0;
        box.insertAdjacentHTML('beforeend', '<div class="econ-stat"><small>Device storage</small><strong>' + fmt(used) + '</strong><small>of ' + fmt(quota) + ' quota</small></div>');
      }).catch(function () {});
    }
  }

  /* ---------------------------------------------------------------
     Group information page
     --------------------------------------------------------------- */
  async function renderGroup(id) {
    var sb = SB(), me = U();
    if (!sb || !me || !id) return;
    var page = ensurePage('group', 'Group information');
    page.classList.remove('hidden');
    currentPage = 'group';
    pageShell(page, 'Group information', 'Loading…',
      '<div class="econ-card"><div class="econ-skel"><div class="sk-av"></div><div class="sk-lines"><div class="sk-line"></div><div class="sk-line short"></div></div></div></div>');
    try {
      var convRes = await sb.from('conversations').select('*').eq('id', id).maybeSingle();
      var conv = convRes.data || { id: id, title: 'Group conversation', is_group: true };
      var memRes = await sb.from('conversation_members').select('*').eq('conversation_id', id);
      var members = (memRes.data || []);
      var ids = members.map(function (m) { return m.user_id; }).filter(Boolean);
      var profs = [];
      if (ids.length) {
        var pr = await sb.from('profiles').select('id,username,display_name,avatar_url,bio').in('id', ids);
        profs = pr.data || [];
      }
      var byId = {};
      profs.forEach(function (p) { byId[p.id] = p; });
      members.forEach(function (m) { m._p = byId[m.user_id] || { id: m.user_id, display_name: 'E-CON member' }; });
      var onlineCount = members.filter(function (m) { return onlineIds.has(m.user_id); }).length;
      var isMember = members.some(function (m) { return m.user_id === me.id; });
      var myRole = (members.find(function (m) { return m.user_id === me.id; }) || {}).role || '';
      var isAdmin = /admin|owner/i.test(myRole);
      var title = conv.title || 'Group chat';
      var initial = (title || 'G').trim().slice(0, 1).toUpperCase();
      var body =
        '<section class="econ-profile-hero econ-group-hero" style="background:radial-gradient(320px 180px at 90% 0%,rgba(34,211,238,.14),transparent 60%),linear-gradient(135deg,color-mix(in srgb,var(--accent) 15%,var(--panel)),var(--panel))">' +
          '<div class="avatar" style="border-radius:24px" data-group-avatar' + (conv.avatar_path ? ' data-group-path="' + E(conv.avatar_path) + '"' : '') + '>' + E(initial) + '</div>' +
          '<div class="econ-profile-meta">' +
            '<h2>' + E(title) + '</h2>' +
            '<div class="handle">Group conversation</div>' +
            '<p class="bio">' + E(conv.description || 'A shared space for your group on E-CON.') + '</p>' +
            '<div class="econ-online-line"><span class="presence-dot' + (onlineCount ? ' online' : '') + '"></span>' +
              '<span data-group-online-count data-group-members="' + members.length + '">' + onlineCount + ' of ' + members.length + ' online</span></div>' +
            '<div class="econ-hero-actions">' +
              '<button class="econ-btn primary" type="button" data-group-message>Message group</button>' +
              (isMember ? '<button class="econ-btn danger" type="button" data-group-leave>Leave group</button>' : '') +
            '</div>' +
            '<div class="econ-chip" style="margin-top:10px"><span class="econ-role-badge">' + (isAdmin ? 'Admin' : 'Member') + '</span> ' + members.length + ' members</div>' +
          '</div>' +
        '</section>' +
        '<div class="econ-card">' +
          '<div class="econ-section-title" style="padding-top:0">Search conversation</div>' +
          '<form data-group-search style="display:flex;gap:8px"><input class="search" style="flex:1;min-width:0" type="search" placeholder="Search messages in this group" data-group-search-input>' +
          '<button class="econ-btn primary" type="submit">Search</button></form>' +
          '<div data-group-search-results style="margin-top:12px;display:flex;flex-direction:column;gap:7px"></div>' +
        '</div>' +
        '<div class="econ-card">' +
          '<div class="econ-section-title" style="padding-top:0">Members <span style="margin-left:auto;font-weight:600;letter-spacing:0;text-transform:none;color:var(--muted)">' + members.length + '</span></div>' +
          '<div class="econ-member-grid">' + members.map(function (m) {
            var p = m._p;
            var role = m.role || (m.is_admin ? 'Admin' : '');
            var online = onlineIds.has(m.user_id);
            return '<div class="econ-group-member">' +
              '<div class="avatar">' + avatar(p) + '</div>' +
              '<div class="gm-meta"><strong>' + E(p.display_name || p.username || 'E-CON member') + '</strong>' +
              '<small><span class="presence-dot' + (online ? ' online' : '') + '" data-presence-dot="' + E(m.user_id) + '" style="position:static;display:inline-block;margin-right:5px;border-width:0;width:7px;height:7px"></span>' +
              (online ? 'Online' : 'Offline') + (p.username ? ' · @' + E(p.username) : '') + '</small></div>' +
              (role ? '<span class="econ-role-badge">' + E(role) + '</span>' : '') +
              ((isAdmin && m.user_id !== me.id && role !== 'owner') ? '<button class="econ-btn" type="button" data-group-remove="' + E(m.user_id) + '" data-group-remove-name="' + E(p.display_name || p.username || 'this member') + '" style="margin-left:auto;padding:5px 10px">Remove</button>' : '') +
            '</div>';
          }).join('') + '</div>' +
          '<div class="econ-hero-actions"><button class="econ-btn" type="button" data-group-add>Add members</button>' +
          (isAdmin ? '<button class="econ-btn" type="button" data-group-admin>Edit group</button>' : '') + '</div>' +
          '<div data-group-add-panel style="margin-top:12px"></div>' +
        '</div>' +
        '<div class="econ-card"><div class="econ-section-title" style="padding-top:0">Group details</div>' +
          '<div class="econ-stat-grid">' +
            '<div class="econ-stat"><small>Created</small><strong style="font-size:14px">' + (conv.created_at ? new Date(conv.created_at).toLocaleDateString() : '—') + '</strong></div>' +
            '<div class="econ-stat"><small>Members</small><strong>' + members.length + '</strong></div>' +
            '<div class="econ-stat"><small>Type</small><strong style="font-size:14px">Group chat</strong></div>' +
          '</div>' +
        '</div>';
      pageShell(page, 'Group information', members.length + ' members', body);
      page.classList.remove('hidden');
      var gAv = page.querySelector('[data-group-avatar]');
      if (gAv && gAv.dataset.groupPath && sb.storage) {
        sb.storage.from('chat-media').createSignedUrl(gAv.dataset.groupPath, 3600).then(function (r) {
          if (r && r.data && r.data.signedUrl) gAv.innerHTML = '<img src="' + E(r.data.signedUrl) + '" alt="">';
        }).catch(function () {});
      }
      var countEl = page.querySelector('[data-group-online-count]');
      if (countEl) countEl._memberIds = ids;
      page.querySelector('[data-group-message]').addEventListener('click', function () {
        go('');
        window.openChat(id, { display_name: title, username: '', is_group: true });
      });
      var leave = page.querySelector('[data-group-leave]');
      if (leave) leave.addEventListener('click', async function () {
        if (!confirm('Leave this group? You will stop receiving its messages.')) return;
        var r = await sb.from('conversation_members').delete().eq('conversation_id', id).eq('user_id', me.id);
        if (r.error) { toast('Could not leave group: ' + r.error.message); return; }
        toast('You left the group.');
        try { if (typeof W.loadChats === 'function') await W.loadChats(); } catch (_) {}
        go('');
      });
      var addBtn = page.querySelector('[data-group-add]');
      if (addBtn) addBtn.addEventListener('click', function () { openAddMembers(page, id, members, byId); });
      page.querySelectorAll('[data-group-remove]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          if (!confirm('Remove ' + btn.dataset.groupRemoveName + ' from the group?')) return;
          var r = await sb.from('conversation_members').delete().eq('conversation_id', id).eq('user_id', btn.dataset.groupRemove).select('user_id');
          if (r.error || !r.data || !r.data.length) { toast('Could not remove member: ' + ((r.error && r.error.message) || 'not authorized')); return; }
          toast('Member removed.');
          if (typeof W.loadChats === 'function') W.loadChats().catch(function () {});
          renderGroup(id);
        });
      });
      var adminBtn = page.querySelector('[data-group-admin]');
      if (adminBtn) adminBtn.addEventListener('click', function () {
        if (W.EconGroups && W.EconGroups.openEdit) W.EconGroups.openEdit(id, function () { if (typeof W.loadChats === 'function') W.loadChats().catch(function () {}); renderGroup(id); });
        else toast('Group editor is unavailable right now.');
      });
      var searchForm = page.querySelector('[data-group-search]');
      if (searchForm) searchForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var input = page.querySelector('[data-group-search-input]');
        var box = page.querySelector('[data-group-search-results]');
        var q = (input.value || '').trim();
        if (q.length < 2) { box.innerHTML = '<div class="note">Type at least 2 characters.</div>'; return; }
        box.innerHTML = '<div class="note">Searching…</div>';
        var r = await sb.from('messages').select('id,body,created_at,sender_id').eq('conversation_id', id).ilike('body', '%' + q + '%').order('created_at', { ascending: false }).limit(20);
        if (r.error) { box.innerHTML = '<div class="note">Search failed: ' + E(r.error.message) + '</div>'; return; }
        if (!r.data || !r.data.length) { box.innerHTML = '<div class="note">No matching messages found.</div>'; return; }
        box.innerHTML = r.data.map(function (m) {
          var who = byId[m.sender_id] || {};
          var text = /^VOICE_NOTE:/.test(m.body || '') ? 'Voice note' : /^ATTACHMENT:/.test(m.body || '') ? 'Attachment' : /^META:/.test(m.body || '') ? (function () { try { return JSON.parse(m.body.slice(5)).text || '(message)'; } catch (_) { return m.body; } })() : m.body;
          return '<button class="econ-row" type="button" data-open-msg="' + E(m.id) + '" style="text-align:left;width:100%"><div class="er-meta"><strong>' + E(who.display_name || who.username || 'Member') + '</strong><small>' + E(String(text).slice(0, 140)) + ' · ' + new Date(m.created_at).toLocaleString() + '</small></div></button>';
        }).join('');
        box.querySelectorAll('[data-open-msg]').forEach(function (b) {
          b.addEventListener('click', async function () {
            go('');
            window.openChat(id, { display_name: title, username: '', is_group: true });
            setTimeout(function () {
              var node = document.querySelector('#messages [data-id="' + b.dataset.openMsg + '"]');
              if (node) { node.scrollIntoView({ behavior: 'smooth', block: 'center' }); node.style.outline = '2px solid var(--accent)'; setTimeout(function () { node.style.outline = ''; }, 1800); }
              else toast('Message is older than the loaded page. Scroll up to load earlier messages.');
            }, 900);
          });
        });
      });
    } catch (e) {
      console.warn('Group info failed', e && e.message);
      pageShell(page, 'Group information', '', '<div class="econ-card econ-empty"><strong>Could not load this group</strong><p>' + E(e && e.message || 'Check your connection and try again.') + '</p></div>');
      page.classList.remove('hidden');
    }
  }
  async function openAddMembers(page, convId, members, byId) {
    var panel = page.querySelector('[data-group-add-panel]');
    if (!panel) return;
    var existing = new Set(members.map(function (m) { return m.user_id; }));
    var candidates = friendIds().filter(function (id) { return !existing.has(id); });
    if (!candidates.length) {
      panel.innerHTML = '<div class="note">All of your friends are already in this group. Add friends first to invite more people.</div>';
      return;
    }
    var sb = SB();
    var r = await sb.from('profiles').select('id,username,display_name,avatar_url').in('id', candidates);
    var people = r.data || [];
    if (!people.length) { panel.innerHTML = '<div class="note">No friend profiles available to add.</div>'; return; }
    panel.innerHTML = '<div class="econ-section-title" style="padding-top:0">Invite friends</div>' +
      '<div class="econ-member-grid">' + people.map(function (p) {
        return '<label class="econ-group-member" style="cursor:pointer"><div class="avatar">' + avatar(p) + '</div><div class="gm-meta"><strong>' + E(p.display_name || p.username) + '</strong><small>@' + E(p.username) + '</small></div><input type="checkbox" value="' + E(p.id) + '" style="margin-left:auto;width:17px;height:17px"></label>';
      }).join('') + '</div>' +
      '<div class="econ-hero-actions"><button class="econ-btn primary" type="button" data-group-add-submit>Add selected</button><button class="econ-btn" type="button" data-group-add-cancel>Cancel</button></div>';
    panel.querySelector('[data-group-add-cancel]').addEventListener('click', function () { panel.innerHTML = ''; });
    panel.querySelector('[data-group-add-submit]').addEventListener('click', async function () {
      var checked = Array.prototype.slice.call(panel.querySelectorAll('input[type=checkbox]:checked')).map(function (c) { return c.value; });
      if (!checked.length) { toast('Select at least one friend.'); return; }
      var rows = checked.map(function (uid) { return { conversation_id: convId, user_id: uid }; });
      var ins = await sb.from('conversation_members').insert(rows);
      if (ins.error) { toast('Could not add members: ' + ins.error.message); return; }
      toast(checked.length + ' member' + (checked.length === 1 ? '' : 's') + ' added.');
      renderGroup(convId);
    });
  }

  /* ---------------------------------------------------------------
     Emoji composer
     --------------------------------------------------------------- */
  var EMOJIS = ('😀 😁 😂 🤣 😊 😍 🥰 😎 🤔 😴 🥳 😭 😤 😱 🤗 👍 👎 👏 🙏 💪 🤝 👌 ✌️ 🫶 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 ✨ 🔥 🎉 🎊 💯 ✅ ❌ ⚡ 🌟 ☀️ 🌙 ☕ 🍕 🎵 🎧 📷 🎥 📎 📌 💬 📞 🚀').split(' ');
  function buildEmoji() {
    var composer = $('sendForm'); if (!composer || $('econEmojiBtn')) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'econEmojiBtn'; btn.className = 'icon-btn emoji-btn';
    btn.title = 'Emoji'; btn.setAttribute('aria-label', 'Insert emoji');
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/></svg>';
    var send = composer.querySelector('.send-btn');
    composer.insertBefore(btn, send || null);
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var old = $('econEmojiPop'); if (old) { old.remove(); return; }
      var pop = document.createElement('div');
      pop.id = 'econEmojiPop'; pop.className = 'econ-emoji-pop';
      pop.innerHTML = '<div class="ep-head"><span>Emoji</span><button type="button" data-ep-close aria-label="Close">×</button></div><div class="ep-grid">' +
        EMOJIS.map(function (em) { return '<button type="button" data-emoji="' + E(em) + '">' + em + '</button>'; }).join('') + '</div>';
      document.body.appendChild(pop);
      var rect = btn.getBoundingClientRect();
      pop.style.left = Math.max(12, Math.min(rect.left - 120, innerWidth - 342)) + 'px';
      pop.style.top = Math.max(12, rect.top - pop.offsetHeight - 10) + 'px';
      pop.querySelector('[data-ep-close]').addEventListener('click', function () { pop.remove(); });
      pop.addEventListener('click', function (ev) {
        var eb = ev.target.closest('[data-emoji]'); if (!eb) return;
        insertEmoji(eb.dataset.emoji); pop.remove();
      });
      setTimeout(function () {
        document.addEventListener('click', function close(ev) {
          if (!pop.contains(ev.target) && ev.target !== btn) { pop.remove(); document.removeEventListener('click', close); }
        });
      }, 0);
    });
  }
  function insertEmoji(em) {
    var input = $('messageInput'); if (!input) return;
    var start = input.selectionStart == null ? input.value.length : input.selectionStart;
    var end = input.selectionEnd == null ? input.value.length : input.selectionEnd;
    input.value = input.value.slice(0, start) + em + input.value.slice(end);
    input.selectionStart = input.selectionEnd = start + em.length;
    input.focus();
    try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
  }

  /* ---------------------------------------------------------------
     Conversation search + misc enhancements
     --------------------------------------------------------------- */
  function enhanceSearch() {
    var input = $('search'); if (!input || input._econConvSearch) return;
    input._econConvSearch = true;
    input.addEventListener('input', function () {
      var q = (input.value || '').trim().toLowerCase();
      document.querySelectorAll('#chats .chat-item').forEach(function (item) {
        item.style.display = !q || item.textContent.toLowerCase().indexOf(q) >= 0 ? '' : 'none';
      });
    });
  }
  function refreshChatListMeta() {
    document.querySelectorAll('#chats .chat-item').forEach(function (item) {
      var dot = item.querySelector('.presence-dot[data-presence-dot]');
      if (dot && dot.getAttribute('data-presence-dot')) {
        dot.classList.toggle('online', onlineIds.has(dot.getAttribute('data-presence-dot')));
      }
    });
  }

  function enhanceInfoPanel() {
    var content = $('infoContent');
    if (!content || content._econGroupBtn) return;
    content._econGroupBtn = true;
    if ($('infoGroupPageBtn')) return;
    var section = content.querySelector('.info-section');
    if (!section) return;
    var btn = document.createElement('button');
    btn.className = 'info-action hidden';
    btn.type = 'button';
    btn.id = 'infoGroupPageBtn';
    btn.textContent = 'Open group information';
    section.appendChild(btn);
    btn.addEventListener('click', function () {
      var ap = W.activePerson;
      if (ap && ap.is_group && W.activeId) go('#/group/' + encodeURIComponent(W.activeId));
    });
    var memberBox = document.createElement('div');
    memberBox.id = 'infoGroupMembers';
    memberBox.className = 'info-section hidden';
    memberBox.innerHTML = '<div class="info-section-title">Members</div><div class="info-members" id="infoGroupMemberList"></div>';
    content.appendChild(memberBox);

    var infoBtn = $('chatInfoBtn');
    if (infoBtn && !infoBtn._econGroupInfoBound) {
      infoBtn._econGroupInfoBound = true;
      infoBtn.addEventListener('click', function (e) {
        var ap = W.activePerson;
        if (ap && ap.is_group && W.activeId) {
          e.preventDefault(); e.stopImmediatePropagation();
          go('#/group/' + encodeURIComponent(W.activeId));
        }
      }, true);
    }
  }
  function syncInfoPanelUI() {
    var ap = W.activePerson;
    var btn = $('infoGroupPageBtn');
    var memberBox = $('infoGroupMembers');
    var isGroup = !!(ap && ap.is_group);
    if (btn) btn.classList.toggle('hidden', !isGroup);
    if (memberBox) memberBox.classList.toggle('hidden', !isGroup);
    if (isGroup && W.activeId) loadInfoMembers(W.activeId);
    if (ap && !ap.is_group && ap.id) refreshPeerLastSeen(ap.id);
  }
  async function loadInfoMembers(convId) {
    var box = $('infoGroupMemberList'); if (!box) return;
    var sb = SB(); if (!sb) return;
    box.innerHTML = '<div class="econ-skel" style="padding:2px"><div class="sk-av"></div><div class="sk-lines"><div class="sk-line"></div></div></div>';
    var r = await sb.from('conversation_members').select('user_id').eq('conversation_id', convId);
    var ids = (r.data || []).map(function (m) { return m.user_id; }).filter(Boolean);
    if (!ids.length) { box.innerHTML = '<div class="note">No members found.</div>'; return; }
    var pr = await sb.from('profiles').select('id,username,display_name,avatar_url').in('id', ids);
    box.innerHTML = (pr.data || []).slice(0, 12).map(function (p) {
      var on = onlineIds.has(p.id);
      return '<div class="info-member"><div class="avatar">' + avatar(p) + '</div><div class="im-meta"><strong>' + E(p.display_name || p.username) + '</strong><small>' + (on ? 'Online' : 'Offline') + '</small></div></div>';
    }).join('');
  }

  function teardownUI() {
    closeAllPages();
    if (location.hash && location.hash.indexOf('#/') === 0) history.replaceState(null, '', location.pathname + location.search);
  }
  function watchAuth() {
    var auth = $('auth'), app = $('app');
    if (!auth || !app || !W.MutationObserver) return;
    new MutationObserver(function () {
      if (!app.classList.contains('hidden')) {
        applyPrefs();
        expandSidebarButtons();
      } else if (!auth.classList.contains('hidden')) {
        teardownUI();
      }
    }).observe(app, { attributes: true, attributeFilter: ['class'] });
  }
  function expandSidebarButtons() {
    var map = {
      installAppBtn: '<svg class="sb-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
      pushEnableBtn: '<svg class="sb-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
      settingsBtn: '<svg class="sb-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
      shareBtn: '<svg class="sb-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
      logout: '<svg class="sb-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>'
    };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el && !el.querySelector('.sb-ico')) {
        el.innerHTML = map[id] + '<span>' + E(el.textContent.trim()) + '</span>';
      }
    });
    if (window.econRefreshInstallButton) window.econRefreshInstallButton();
  }

  /* ---------------------------------------------------------------
     Hook internal UI updates
     --------------------------------------------------------------- */
  function wireNavigationOverrides() {
    var settingsBtn = $('settingsBtn');
    if (settingsBtn && !settingsBtn._econRoute) {
      settingsBtn._econRoute = true;
      settingsBtn.addEventListener('click', function (e) { e.preventDefault(); e.stopImmediatePropagation(); go('#/settings'); }, true);
    }
    var me = $('me');
    if (me && !me._econRoute) {
      me._econRoute = true;
      me.addEventListener('click', function (e) { e.preventDefault(); e.stopImmediatePropagation(); go('#/profile'); }, true);
    }
  }
  function watchChat() {
    var active = $('activeChat');
    if (!active || !W.MutationObserver) return;
    new MutationObserver(function () {
      if (!active.classList.contains('hidden')) {
        setTimeout(function () {
          enhanceInfoPanel();
          syncInfoPanelUI();
          var ap = W.activePerson;
          if (ap && ap.id && !ap.is_group) refreshPeerLastSeen(ap.id);
        }, 60);
      } else {
        var mem = $('infoGroupMembers'); if (mem) mem.classList.add('hidden');
      }
    }).observe(active, { attributes: true, attributeFilter: ['class'] });
  }
  function bootEnhance() {
    applyPrefs();
    initConnection();
    buildBottomNav();
    buildEmoji();
    enhanceSearch();
    enhanceInfoPanel();
    wireNavigationOverrides();
    watchAuth();
    watchChat();
    blockWhenOffline('sendForm', 'You are offline. Your message was not sent — reconnect and tap send again.');
    blockWhenOffline('communityPostForm', 'You are offline. Your post was not published — reconnect and try again.');
    document.querySelectorAll('.side-nav button').forEach(function (b) {
      b.addEventListener('click', function () { setBottomActive(b.id.replace('nav', '').toLowerCase()); });
    });
    var mt = $('myName');
    if (mt && W.MutationObserver) {
      new MutationObserver(function () {
        if (currentPage === 'profile') renderProfile();
      }).observe(mt, { childList: true, characterData: true, subtree: true });
    }
    // Re-apply after auth transitions
    setInterval(function () {
      if (U() && !$('app').classList.contains('hidden')) {
        if (!$('econBottomNav')) buildBottomNav();
        if (!$('econEmojiBtn')) buildEmoji();
        if (!$('econConn')) buildConn();
        var sb = $('settingsBtn');
        if (sb && !sb._econRoute) wireNavigationOverrides();
        var meEl = $('me');
        if (meEl && !meEl._econRoute) wireNavigationOverrides();
        if (!$('infoGroupPageBtn')) enhanceInfoPanel();
      }
    }, 1200);
    applyRoute();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootEnhance);
  else bootEnhance();
})();
