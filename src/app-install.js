(() => {
  'use strict';
  const SEEN_KEY = 'econ-install-prompt-seen';
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = () => /android/i.test(navigator.userAgent);
  const isSafari = () => /safari/i.test(navigator.userAgent) && !/chrome|crios|fxios|edgios|opios/i.test(navigator.userAgent);
  const toast = message => typeof window.showToast === 'function' ? window.showToast(message) : window.alert(message);
  let installPrompt = null;
  let promptOpen = false;
  let lastFocus = null;

  const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const wasSeen = () => {
    try { return localStorage.getItem(SEEN_KEY) === '1'; } catch (_) { return false; }
  };
  const markSeen = () => {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (_) {}
  };
  const installButton = () => document.getElementById('installAppBtn');
  const refreshButton = () => {
    const button = installButton();
    if (!button) return;
    const installed = isInstalled();
    const label = installed ? 'E-CON app installed' : 'Install app';
    const span = button.querySelector('span');
    if (span) span.textContent = label;
    else button.textContent = label;
    button.disabled = installed;
  };

  const installSteps = () => {
    if (isIOS()) {
      if (!isSafari()) return [
        'Open E-CON in Safari on this iPhone or iPad.',
        'Tap the Share button in Safari.',
        'Choose Add to Home Screen, then tap Add.'
      ];
      return [
        'Tap the Share button in Safari.',
        'Choose Add to Home Screen.',
        'Tap Add to finish installing E-CON.'
      ];
    }
    if (isAndroid()) return [
      'Open the browser menu (the three dots).',
      'Tap Install app or Add to Home screen.',
      'Confirm to add E-CON to your home screen.'
    ];
    return [
      'Open the browser menu, or use the install icon in the address bar.',
      'Choose Install E-CON.',
      'Confirm to add E-CON to your desktop.'
    ];
  };

  const closePrompt = () => {
    const overlay = document.getElementById('econInstallPrompt');
    if (!overlay) { promptOpen = false; return; }
    document.removeEventListener('keydown', onPromptKeydown);
    overlay.remove();
    promptOpen = false;
    try { lastFocus?.focus?.(); } catch (_) {}
    lastFocus = null;
  };

  const showPlatformSteps = (stepsEl, primary) => {
    stepsEl.innerHTML = '';
    const heading = document.createElement('strong');
    heading.textContent = isIOS() ? 'Add E-CON to your Home Screen' : 'Install E-CON from your browser';
    const list = document.createElement('ol');
    for (const step of installSteps()) {
      const item = document.createElement('li');
      item.textContent = step;
      list.append(item);
    }
    stepsEl.append(heading, list);
    stepsEl.hidden = false;
    primary.textContent = 'Got it';
    primary.onclick = () => closePrompt();
    try { stepsEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {}
  };

  const runNativePrompt = async (primary) => {
    if (!installPrompt) {
      const steps = document.getElementById('econInstallSteps');
      if (steps && primary) showPlatformSteps(steps, primary);
      return;
    }
    const prompt = installPrompt;
    installPrompt = null;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice?.outcome === 'accepted') {
        closePrompt();
        toast('E-CON installation started.');
      } else {
        toast('Installation was cancelled. You can install E-CON anytime from Settings.');
      }
    } catch (_) {
      const steps = document.getElementById('econInstallSteps');
      if (steps && primary) showPlatformSteps(steps, primary);
    }
    refreshButton();
  };

  function onPromptKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePrompt();
    }
  }

  const showInstallPrompt = (force) => {
    if (promptOpen || isInstalled()) return;
    if (!force && wasSeen()) return;
    if (/[#?&](access_token|error_description|code|error)=/.test(location.hash + location.search)) return;
    promptOpen = true;
    lastFocus = document.activeElement;
    const overlay = document.createElement('div');
    overlay.id = 'econInstallPrompt';
    overlay.className = 'install-prompt';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'econInstallTitle');
    overlay.innerHTML = '<div class="install-card">' +
      '<button type="button" class="install-close" aria-label="Close install prompt">&times;</button>' +
      '<img class="install-logo" src="icon.svg" alt="">' +
      '<p class="install-kicker">E-CON APP</p>' +
      '<h2 id="econInstallTitle">Install E-CON on this device</h2>' +
      '<p class="install-copy">Open E-CON like a real app from your home screen or desktop. It stays the same secure E-CON experience, without opening a browser tab every time.</p>' +
      '<div class="install-note">No app store needed. You can remove it anytime.</div>' +
      '<div class="install-actions"><button type="button" class="install-primary">Install app</button><button type="button" class="install-secondary">Not now</button></div>' +
      '<div class="install-steps" id="econInstallSteps" hidden></div>' +
      '</div>';
    document.body.append(overlay);
    markSeen();
    const primary = overlay.querySelector('.install-primary');
    const secondary = overlay.querySelector('.install-secondary');
    const close = overlay.querySelector('.install-close');
    const steps = overlay.querySelector('#econInstallSteps');
    primary.onclick = () => runNativePrompt(primary);
    secondary.onclick = () => closePrompt();
    close.onclick = () => closePrompt();
    overlay.addEventListener('click', event => { if (event.target === overlay) closePrompt(); });
    document.addEventListener('keydown', onPromptKeydown);
    if (!installPrompt) primary.textContent = isIOS() ? 'Show me how' : 'Install app';
    try { primary.focus({ preventScroll: true }); } catch (_) { try { primary.focus(); } catch (_) {} }
  };

  const triggerInstall = async () => {
    if (isInstalled()) {
      toast('E-CON is already installed on this device.');
      return;
    }
    if (installPrompt) {
      await runNativePrompt();
      return;
    }
    showInstallPrompt(true);
  };

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    refreshButton();
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    markSeen();
    closePrompt();
    refreshButton();
    toast('E-CON has been installed successfully.');
  });

  document.addEventListener('click', event => {
    if (!event.target?.closest?.('#installAppBtn')) return;
    event.preventDefault();
    triggerInstall();
  });

  const registerWorker = () => {
    if (!('serviceWorker' in navigator)) return;
    const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname === '[::1]';
    if (location.protocol !== 'https:' && !local) return;
    navigator.serviceWorker.register('sw.js').catch(error => console.warn('E-CON offline app setup:', error));
  };

  const scheduleFirstVisit = () => {
    if (isInstalled() || wasSeen()) return;
    const openWhenVisible = () => {
      if (document.visibilityState === 'hidden') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') showInstallPrompt(false);
        }, { once: true });
        return;
      }
      setTimeout(() => showInstallPrompt(false), 1800);
    };
    if (document.readyState === 'complete') openWhenVisible();
    else window.addEventListener('load', openWhenVisible, { once: true });
  };

  window.addEventListener('load', () => {
    refreshButton();
    registerWorker();
    scheduleFirstVisit();
  });
  window.matchMedia('(display-mode: standalone)').addEventListener?.('change', refreshButton);

  window.econInstallApp = triggerInstall;
  window.econShowInstallPrompt = () => showInstallPrompt(true);
  window.econRefreshInstallButton = refreshButton;
})();
