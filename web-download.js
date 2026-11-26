/**
 * WebDownload — the one place where the web version hands a file to the
 * browser. Every download goes through here: the chart (SVG, PNG), icons,
 * flags, maps, the multi-chart ZIP (web-shell.js) and saved files — chart
 * JSON, colour themes (Connector.files.saveText in connector-web.js).
 *
 * Why it exists: the brand portal (brand.unocha.org, Frontify) shows the
 * tool in an embed whose iframe is sandboxed WITHOUT `allow-downloads`, so
 * browsers silently drop every download started inside it (confirmed on the
 * portal, 26 Nov 2026). Frontify can't be changed. The sandbox does allow
 * pop-ups that escape it. So, inside an iframe only:
 *   1. during the click, a small page of this site (download.html) opens in
 *      a new tab — it has to be during the click, or pop-up blockers stop it;
 *   2. the file is built here as usual;
 *   3. once the tab says it is ready, the file is posted to it as a Blob
 *      (browser to browser, same site only, nothing in the address);
 *   4. the tab, being a normal tab, downloads it.
 * Opened directly (not in an iframe), files download on the spot, as before.
 * Same approach as the Wordmark Generator (humanitarian-icons-2026-BDU).
 *
 * Messages (keep identical to download.html):
 *   tab → tool: { type: "ocha-dataviz-download:ready" }
 *   tool → tab: { type: "ocha-dataviz-download:file", blob, filename }
 *
 * API:
 *   WebDownload.run(build, { signIn, onCancel })
 *     Call inside the click. Asks for the sign-up first (unless signIn is
 *     false), opens the tab when needed, then calls build(delivery):
 *       delivery.deliver(blob, filename) → Promise, resolved once the file
 *         is handed over; rejected when the tab was closed or never answered;
 *       delivery.cancel()  nothing to download after all (closes the tab).
 *     onCancel(): "Not now" on the sign-up, or the browser blocked the tab.
 *   WebDownload.onBlocked   set by web-shell.js: tells the person the
 *     browser blocked the tab.
 *   WebDownload.framed      true inside an iframe.
 *   WebDownload.waitMs      how long to wait for the tab (the checks shorten it).
 */

/* global WebGate */
/* exported WebDownload */

var WebDownload = (function () {
  "use strict";

  var MESSAGES = { ready: "ocha-dataviz-download:ready", file: "ocha-dataviz-download:file" };
  var PAGE = "download.html";

  // Set in the page's <head> (build.js), before anything runs.
  var framed = document.documentElement.classList.contains("is-framed");

  var api = { framed: framed, waitMs: 60000, onBlocked: null, run: run };

  // A normal page: the browser's own download.
  function saveHere(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Revoke on the next tick: some browsers start the download
    // asynchronously and fail if the URL is already gone.
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }

  var HERE = {
    deliver: function (blob, filename) {
      try { saveHere(blob, filename); } catch (e) { return Promise.reject(e); }
      return Promise.resolve();
    },
    cancel: function () {}
  };

  // Inside an iframe: open the download tab NOW (we are inside the click)
  // and return the way to send it the file. null when the browser blocked it.
  function openTab() {
    var tab = null;
    try { tab = window.open(PAGE, "_blank"); } catch (e) { tab = null; }
    if (!tab) {
      if (api.onBlocked) api.onBlocked();
      return null;
    }

    // Ready when the tab says so. Fails when the tab is closed first or
    // never answers, so a button can't stay on "Preparing…" for ever.
    var onMessage, watch;
    function stop() {
      window.removeEventListener("message", onMessage);
      clearInterval(watch);
    }
    var ready = new Promise(function (resolve, reject) {
      onMessage = function (event) {
        if (event.source !== tab || event.origin !== window.location.origin) return;
        if ((event.data || {}).type === MESSAGES.ready) { stop(); resolve(); }
      };
      window.addEventListener("message", onMessage);
      var giveUpAt = Date.now() + api.waitMs;
      watch = setInterval(function () {
        if (tab.closed) { stop(); reject(new Error("The download tab was closed before the file was ready.")); }
        else if (Date.now() > giveUpAt) { stop(); reject(new Error("The download tab didn’t open. Please try again.")); }
      }, 500);
    });
    ready.catch(function () {});       // reported by deliver()

    return {
      deliver: function (blob, filename) {
        return ready.then(function () {
          // Closed while the file was being made: say so, not "Downloaded".
          if (tab.closed) throw new Error("The download tab was closed before the file was ready.");
          tab.postMessage({ type: MESSAGES.file, blob: blob, filename: filename }, window.location.origin);
        });
      },
      cancel: function () {
        stop();
        try { if (!tab.closed) tab.close(); } catch (e) { /* already gone */ }
      }
    };
  }

  function run(build, opts) {
    opts = opts || {};
    var cancel = opts.onCancel || function () {};
    var early = null;                  // a tab opened from the sign-up screen
    function closeEarly() { if (early) { early.cancel(); early = null; } }
    function go() {
      var d = framed ? (early || openTab()) : HERE;
      early = null;
      if (d) build(d); else cancel();
    }
    if (opts.signIn === false || typeof WebGate === "undefined") { go(); return; }
    // The sign-up may answer seconds after its button was clicked (it checks
    // with the service), which is too late to open a tab. So inside an
    // iframe the tab opens in that click, and closes if the sign-up is
    // turned down after all.
    WebGate.requireSignIn(go, function () { closeEarly(); cancel(); }, framed ? {
      submitted: function () { if (!early) early = openTab(); },
      refused: closeEarly
    } : null);
  }

  return api;
})();
