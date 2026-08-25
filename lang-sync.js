/**
 * Keeps webapp language in sync with the bot (server-side user.language).
 */
(function () {
  'use strict';

  const SUPPORTED = ['ru', 'en', 'uk', 'zh', 'ar'];
  let autoPickerTimer = null;

  function closeLanguageModal() {
    document.querySelectorAll('.modal-overlay').forEach((el) => {
      if (!el.querySelector('.language-modal')) return;
      el.classList.add('closing');
      setTimeout(() => el.remove(), 180);
    });
  }

  function cancelAutoLanguagePicker() {
    if (autoPickerTimer) {
      clearTimeout(autoPickerTimer);
      autoPickerTimer = null;
    }
  }

  function normalizeLang(code) {
    if (!code) return null;
    const lang = String(code).toLowerCase().split('-')[0];
    return SUPPORTED.includes(lang) ? lang : null;
  }

  async function fetchAuthInfo() {
    const authPromise = window.state && window.state.t;
    if (!authPromise) return null;
    try {
      const data = await authPromise;
      if (!data || !data.user) return null;
      return {
        lang: normalizeLang(data.user.language),
        langChosen: !!data.user.lang_chosen,
      };
    } catch {
      return null;
    }
  }

  function applyLanguage(lang) {
    if (!lang || !window.state) return;
    if (window.state.language === lang) return;

    window.state.language = lang;
    try {
      localStorage.setItem('app_language', lang);
    } catch {}

    document.documentElement.lang = lang;
    document.documentElement.dir =
      typeof window.getTextDirection === 'function' ? window.getTextDirection() : 'ltr';

    if (typeof window.translateStaticElements === 'function') window.translateStaticElements();
    if (typeof window.translatePage === 'function') window.translatePage();
    if (typeof window.loadPage === 'function' && window.state.currentPage) {
      window.loadPage(window.state.currentPage);
    }
  }

  async function refreshLanguageFromServer() {
    const initData =
      (window.FunpayTG && window.FunpayTG.initData) ||
      (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) ||
      '';
    const userId = window.state && window.state.user && window.state.user.id;
    if (!initData || !userId) return false;

    const apiUrl = window.FP_API_URL || '/api';
    const headers =
      typeof window.fpApiHeaders === 'function'
        ? window.fpApiHeaders({ 'Content-Type': 'application/json' })
        : { 'Content-Type': 'application/json', 'X-Telegram-InitData': initData };

    try {
      const res = await fetch(`${apiUrl}/auth/initdata`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ init_data: initData }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      const lang = normalizeLang(data && data.user && data.user.language);
      if (!data || !data.user || !data.user.lang_chosen || !lang) return false;
      applyLanguage(lang);
      return true;
    } catch {
      return false;
    }
  }

  async function syncFromServer() {
    const refreshed = await refreshLanguageFromServer();
    if (refreshed) return true;

    const info = await fetchAuthInfo();
    if (!info || !info.langChosen || !info.lang) return false;
    applyLanguage(info.lang);
    return true;
  }

  function wireLanguageButton() {
    const btn = document.getElementById('language-btn');
    if (!btn || btn.dataset.fpLangWired === '1') return;
    btn.dataset.fpLangWired = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      if (typeof window.showLanguageSelector === 'function') {
        window.showLanguageSelector();
      }
    });
  }

  function observeProfilePage() {
    const container = document.getElementById('page-container');
    if (!container || container.dataset.fpLangObserve === '1') return;
    container.dataset.fpLangObserve = '1';
    new MutationObserver(() => wireLanguageButton()).observe(container, {
      childList: true,
      subtree: true,
    });
  }

  async function onStartup() {
    await new Promise((resolve) => requestAnimationFrame(resolve));

    const info = await fetchAuthInfo();
    if (info && info.langChosen && info.lang) {
      applyLanguage(info.lang);
    } else if (info && !info.langChosen) {
      cancelAutoLanguagePicker();
      autoPickerTimer = setTimeout(() => {
        autoPickerTimer = null;
        if (localStorage.getItem('app_language')) return;
        if (typeof window.showLanguageSelector === 'function') {
          window.showLanguageSelector(true);
        }
      }, 450);
    }

    wireLanguageButton();
    observeProfilePage();
  }

  function patchSelectLanguage() {
    const original = window.selectLanguage;
    if (typeof original !== 'function' || original.__fpLangPatched) return;

    const patched = async function (lang) {
      cancelAutoLanguagePicker();
      closeLanguageModal();
      return original(lang);
    };
    patched.__fpLangPatched = true;
    window.selectLanguage = patched;
  }

  document.addEventListener('DOMContentLoaded', () => {
    patchSelectLanguage();
    onStartup();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncFromServer();
    }
  });
})();
