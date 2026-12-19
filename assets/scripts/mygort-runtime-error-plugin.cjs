// MyGort Runtime Error Reporter — Vite plugin (dev-only)
//
// Bu dosya MyGort Studio tarafından kullanıcı projesine `.mygort/`
// klasörüne kopyalanır. Kullanıcı projesinin `vite.config.*` dosyasına
// import + plugins[] satırı eklenir. Vite dev modunda `transformIndexHtml`
// hook'u ile AYNI KÖKENDEN bir `<script src>` etiketi ekler (satır içi betik
// YOK); browser'da window.onerror, unhandledrejection ve fetch wrapper
// hook'larını çalıştırır. Yakalanan hatalar aynı kökendeki
// `/__mygort/runtime-error`'a POST atılır; geliştirme sunucusu gövdeyi sunucu
// tarafında MyGort'in ucuna iletir.
//
// Prompt 129 (deneme 102-104): eski satır içi betik, MyGort'in kendi Faz 5
// şablonunun istediği CSP'yi (`script-src 'self'`, `connect-src 'self'`)
// ihlal ediyordu; tarayıcı betiği engelliyor, her e2e çıktısı CSP ihlaliyle
// başlıyor ve Faz 16 düzelticileri ÜRÜNÜN politikasını gevşetiyordu
// (`'unsafe-inline'`, betiğin sha256 özeti). Dosya olarak sunulan betik ve
// aynı kökene POST, ürünün politikasına dokunmadan çalışır.
//
// Production build (`vite build`) etkilenmez — plugin sadece `serve`
// command'inde aktif.
//
// MIT — MyGort Studio v14 (auto-generated, DO NOT EDIT manually).

"use strict";

// v15.2 Core: port placeholder. vite-runtime-injector kopyalama sırasında
// {{MYGORT_RUNTIME_PORT}}'u runtime-http-server.getRuntimeHttpPort() ile
// substitute eder. Bu sayede multi-instance kullanımda (her instance kendi
// portunu bind eder) browser doğru orchestrator'a POST atar.
// Sunucu tarafı iletim adresi: MyGort'in çalışma zamanı sunucusu 127.0.0.1'e bağlanır (Node'da `localhost` ::1'e
// çözülüp bağlanamayabilir).
const MYGORT_ENDPOINT = "http://127.0.0.1:{{MYGORT_RUNTIME_PORT}}/__mygort/runtime-error";
// Tarayıcının kullandığı AYNI KÖKEN yolları (geliştirme sunucusu sunar/iletir).
const REPORTER_PATH = "/__mygort/runtime-error-reporter.js";
const RELAY_PATH = "/__mygort/runtime-error";
// İletilen gövdenin üst sınırı (hata raporu küçüktür; sınırsız okuma yok).
const MAX_BODY_BYTES = 64 * 1024;

const BROWSER_SCRIPT = `
(function () {
  if (window.__mygortRuntimeErrorBooted) return;
  window.__mygortRuntimeErrorBooted = true;
  var endpoint = ${JSON.stringify(RELAY_PATH)};
  function send(payload) {
    try {
      var body = JSON.stringify(payload);
      // sendBeacon: unload sırasında bile iletilir, async fire-and-forget
      if (navigator.sendBeacon) {
        var blob = new Blob([body], { type: "application/json" });
        if (navigator.sendBeacon(endpoint, blob)) return;
      }
      fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body,
        keepalive: true,
      }).catch(function () { /* MyGort kapalıysa sessiz */ });
    } catch (_e) { /* defensive */ }
  }
  // 1) Global error handler — render crash, runtime exception
  window.addEventListener("error", function (ev) {
    if (!ev) return;
    var err = ev.error || {};
    send({
      kind: "window_error",
      message: ev.message || String(err.message || "(unknown error)"),
      source: (ev.filename || "") + (ev.lineno ? ":" + ev.lineno : "") + (ev.colno ? ":" + ev.colno : ""),
      stack: err.stack || null,
    });
  });
  // 2) Unhandled promise rejection
  window.addEventListener("unhandledrejection", function (ev) {
    var reason = ev && ev.reason;
    var msg = "(unknown rejection)";
    var stack = null;
    if (reason instanceof Error) { msg = reason.message; stack = reason.stack; }
    else if (typeof reason === "string") { msg = reason; }
    else if (reason && typeof reason === "object") {
      msg = reason.message || JSON.stringify(reason).slice(0, 200);
      stack = reason.stack || null;
    }
    send({ kind: "unhandled_rejection", message: msg, source: "promise", stack: stack });
  });
  // 3) Fetch wrapper — 4xx/5xx response'lar için
  if (window.fetch) {
    var origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var url = typeof input === "string" ? input : (input && input.url) || "";
      var method = (init && init.method) || (input && input.method) || "GET";
      return origFetch(input, init).then(function (res) {
        if (res && !res.ok && res.status >= 400) {
          send({
            kind: "fetch_error",
            message: method.toUpperCase() + " " + url + " → HTTP " + res.status + " " + (res.statusText || ""),
            source: url,
            url: url,
            status: res.status,
          });
        }
        return res;
      }).catch(function (err) {
        send({
          kind: "fetch_error",
          message: method.toUpperCase() + " " + url + " → network error: " + (err && err.message ? err.message : String(err)),
          source: url,
          url: url,
        });
        throw err;
      });
    };
  }
})();
`;

/**
 * Gövdeyi MyGort'in ucuna sunucu tarafında ilet (ateşle ve unut). MyGort kapalıysa ya da hata verirse sessiz kalır —
 * tarayıcıya zaten 204 dönülmüştür. Gövde olduğu gibi iletilir (biçim: kind, message, source, stack, url, status).
 */
function forwardToMyGort(body) {
  try {
    const http = require("http");
    const u = new URL(MYGORT_ENDPOINT);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
        timeout: 2000,
      },
      (res) => res.resume(),
    );
    req.on("error", () => { /* MyGort kapalıysa sessiz */ });
    req.on("timeout", () => req.destroy());
    req.end(body);
  } catch (_e) { /* defensive */ }
}

/** Geliştirme sunucusu ara katmanı: raporlayıcı betiği sunar ve hata gövdesini MyGort'e iletir. */
function runtimeErrorMiddleware(req, res, next) {
  const path = String(req.url || "").split("?")[0];
  if (req.method === "GET" && path === REPORTER_PATH) {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(BROWSER_SCRIPT);
    return;
  }
  if (req.method === "POST" && path === RELAY_PATH) {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) tooBig = true;
      else chunks.push(c);
    });
    req.on("end", () => {
      res.statusCode = 204;
      res.end();
      if (!tooBig && chunks.length > 0) forwardToMyGort(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", () => {
      res.statusCode = 204;
      res.end();
    });
    return;
  }
  next();
}

/** @returns {import("vite").Plugin} */
function mygortRuntimeErrorPlugin() {
  return {
    name: "mygort-runtime-error-reporter",
    apply: "serve", // sadece dev mode — vite build etkilenmez
    configureServer(server) {
      server.middlewares.use(runtimeErrorMiddleware);
    },
    transformIndexHtml(html) {
      // </head>'in hemen öncesine inject; head yoksa start'a ekle. Satır içi gövde YOK (CSP script-src 'self').
      const tag = `<script src="${REPORTER_PATH}"></script>`;
      if (html.includes("</head>")) {
        return html.replace("</head>", `${tag}\n</head>`);
      }
      return tag + html;
    },
  };
}

module.exports = mygortRuntimeErrorPlugin;
module.exports.default = mygortRuntimeErrorPlugin;
// Testler için (MyGort birim testleri ara katmanı doğrudan sürer).
module.exports.runtimeErrorMiddleware = runtimeErrorMiddleware;
module.exports.BROWSER_SCRIPT = BROWSER_SCRIPT;
