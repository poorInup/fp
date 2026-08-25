/**
 * App bootstrap - API base URL and optional TON escrow address override.
 */
(function () {
  'use strict';
  window.FP_API_URL = window.FP_API_URL || '/api';
  window.FP_TONCONNECT_UI = '/vendor/tonconnect-ui.min.js';
  window.FP_TON_RECIPIENT = window.FP_TON_RECIPIENT || '';
  window.FP_TONCONNECT_NAME = window.FP_TONCONNECT_NAME || 'Funpay OTC';

  window.fpApiHeaders = function (extra) {
    var initData =
      (window.FunpayTG && window.FunpayTG.initData) ||
      (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) ||
      '';
    return Object.assign({ 'X-Telegram-InitData': initData }, extra || {});
  };
})();
