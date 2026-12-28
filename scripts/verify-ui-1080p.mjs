#!/usr/bin/env node
/**
 * HomeTV Headless Chrome 1920x1080 UI, Layout, Zoom & Performance Verifier
 *
 * Uses Node 25 built-ins only (zero external npm dependencies):
 * - Spawns `vite preview` on an ephemeral localhost port
 * - Drives Google Chrome (--headless=new --window-size=1920,1080) over CDP WebSocket
 * - Exercises 100%, 125%, 140%, 150% ui_zoom + all modals/drawers/screensavers
 * - Never touches 192.168.1.148
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const VIEWPORT_W = 1920;
const VIEWPORT_H = 1080;

const TEST_APPS = [
  {
    id: "jellyfin",
    name: "Jellyfin",
    description: "La tua libreria locale di film, serie TV e musica senza limiti.",
    icon: "jellyfin",
    type: "kiosk_url",
    target: "http://localhost:8096",
    accent: "#00A4DC",
    category: "Media",
    source: "preset",
  },
  {
    id: "youtube-tv",
    name: "YouTube TV",
    description: "Interfaccia Smart TV ottimizzata per telecomando e controller.",
    icon: "youtube",
    type: "kiosk_url",
    target: "https://www.youtube.com/tv",
    user_agent:
      "Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36",
    accent: "#FF2438",
    category: "TV & Streaming",
    source: "preset",
  },
  {
    id: "casaos",
    name: "CasaOS",
    description: "Pannello di controllo del server domestico, Docker e archiviazione.",
    icon: "casaos",
    type: "kiosk_url",
    target: "http://localhost",
    accent: "#2496ED",
    category: "Home Server",
    source: "preset",
  },
  {
    id: "plex",
    name: "Plex",
    description: "Client web TV per libreria multimediale locale.",
    icon: "film",
    type: "kiosk_url",
    target: "http://localhost:32400",
    accent: "#E5A00D",
    category: "Media",
    source: "store",
  },
  {
    id: "twitch-tv",
    name: "Twitch",
    description: "Dirette streaming e canali live a schermo intero.",
    icon: "tv",
    type: "kiosk_url",
    target: "https://www.twitch.tv",
    accent: "#9146FF",
    category: "TV & Streaming",
    source: "store",
  },
  {
    id: "kodi",
    name: "Kodi",
    description: "Media center HTPC completo per video e musica locale.",
    icon: "tv",
    type: "command",
    target: "kodi",
    accent: "#17B2E7",
    category: "Media",
    source: "store",
  },
];

function parseArgs(argv) {
  const opts = {
    screenshotDir: "",
    distDir: path.join(REPO_ROOT, "dist"),
    chromePath: "",
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--screenshot-dir" && i + 1 < argv.length) {
      opts.screenshotDir = path.resolve(argv[++i]);
    } else if (arg === "--dist-dir" && i + 1 < argv.length) {
      opts.distDir = path.resolve(argv[++i]);
    } else if (arg === "--chrome-path" && i + 1 < argv.length) {
      opts.chromePath = argv[++i];
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/verify-ui-1080p.mjs [--screenshot-dir <dir>] [--dist-dir <dir>] [--chrome-path <bin>]"
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate ephemeral port")));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveChromeBinary(explicitPath) {
  if (explicitPath) {
    if (!fs.existsSync(explicitPath)) {
      throw new Error(`Specified Chrome binary not found: ${explicitPath}`);
    }
    return explicitPath;
  }
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    "Google Chrome / Chromium binary not found. Pass --chrome-path <path>."
  );
}

async function waitForHttpReady(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for HTTP ready at ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (ev) =>
        reject(new Error(`CDP WebSocket error: ${ev.message || "unknown"}`))
      );
      ws.addEventListener("message", (ev) => this.#onMessage(ev.data));
      ws.addEventListener("close", () => {
        for (const [, entry] of this.pending) {
          entry.reject(new Error("CDP connection closed"));
        }
        this.pending.clear();
      });
    });
  }

  #onMessage(raw) {
    const msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
    if (typeof msg.id === "number") {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        entry.reject(
          new Error(`CDP ${entry.method} failed: ${msg.error.message}`)
        );
      } else {
        entry.resolve(msg.result);
      }
      return;
    }
    if (msg.method) {
      const set = this.listeners.get(msg.method);
      if (set) {
        for (const fn of set) fn(msg.params);
      }
    }
  }

  on(method, fn) {
    if (!this.listeners.has(method)) {
      this.listeners.set(method, new Set());
    }
    this.listeners.get(method).add(fn);
  }

  send(method, params = {}, timeoutMs = 15000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP not connected for ${method}`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      const text =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "Evaluation error";
      throw new Error(`Page evaluate exception: ${text}`);
    }
    return res.result?.value;
  }

  async pressKey(key, code = key, modifiers = 0) {
    const keyCodeMap = {
      ArrowUp: 38,
      ArrowDown: 40,
      ArrowLeft: 37,
      ArrowRight: 39,
      Enter: 13,
      Escape: 27,
      F9: 120,
      F10: 121,
      a: 65,
      c: 67,
      h: 72,
      l: 76,
      s: 83,
    };
    const vk = keyCodeMap[key] || 0;
    await this.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      modifiers,
    });
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      modifiers,
    });
  }

  async screenshot(outPath) {
    const { data } = await this.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    fs.writeFileSync(outPath, Buffer.from(data, "base64"));
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

function auditBuiltCss(distDir) {
  const assetsDir = path.join(distDir, "assets");
  if (!fs.existsSync(assetsDir)) {
    throw new Error(`Built assets directory missing: ${assetsDir}`);
  }
  const cssFiles = fs
    .readdirSync(assetsDir)
    .filter((f) => f.endsWith(".css"))
    .map((f) => path.join(assetsDir, f));

  if (cssFiles.length === 0) {
    throw new Error(`No CSS bundle found in ${assetsDir}`);
  }

  const forbiddenIdleSelectors = [".tv-card-shell", ".tv-pill-btn"];
  const violations = [];

  for (const cssPath of cssFiles) {
    const css = fs.readFileSync(cssPath, "utf8");
    // Match non-nested style blocks: `selectors { body }`
    const blockRegex = /([^{}@]+)\{([^{}]+)\}/g;
    let match;
    while ((match = blockRegex.exec(css)) !== null) {
      const selectorText = match[1].trim();
      const bodyText = match[2];
      if (!/will-change\s*:/i.test(bodyText)) continue;

      const selectors = selectorText.split(",").map((s) => s.trim());
      for (const sel of selectors) {
        for (const forbidden of forbiddenIdleSelectors) {
          // Match exact idle class (not -focused, :hover, :focus-visible, ::after)
          const re = new RegExp(
            `(?:^|\\s)${forbidden.replace(".", "\\.")}$`
          );
          if (re.test(sel)) {
            violations.push(
              `${path.basename(cssPath)}: idle selector "${sel}" sets will-change (${bodyText.match(/will-change\s*:[^;]+/i)?.[0]})`
            );
          }
        }
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `Built CSS performance audit failed:\n  - ${violations.join("\n  - ")}`
    );
  }
}

function makeSettings(overrides = {}) {
  return {
    wallpaper_preset: "tokyo",
    wallpaper_dim: 32,
    show_clock: true,
    clock_depth_effect: true,
    clock_24h: true,
    clock_style: "depth",
    glass_quality: "ultra",
    accent_mode: "auto",
    custom_accent: "#38BDF8",
    show_top_shelf: true,
    grid_columns: "auto",
    show_card_labels: true,
    show_hints_bar: true,
    startup_animation: false,
    startup_style: "gemini_tvos",
    start_fullscreen: false,
    casaos_port: 80,
    casaos_host: "127.0.0.1",
    casaos_use_https: false,
    casaos_username: "",
    casaos_password: "",
    casaos_token: "",
    casaos_refresh_interval_secs: 15,
    animations_enabled: true,
    animation_intensity: "full",
    reduced_effects: false,
    grid_density: "comfortable",
    card_parallax_tilt: true,
    launch_transition: true,
    screensaver_enabled: true,
    screensaver_idle_minutes: 5,
    screensaver_style: "aerial",
    screensaver_show_clock: true,
    screensaver_date_format: "long",
    screensaver_show_insights: true,
    screensaver_show_services: true,
    telemetry_interval_secs: 5,
    status_poll_interval_secs: 20,
    app_order: [],
    hidden_app_ids: [],
    auto_check_updates: true,
    jellyfin_enabled: true,
    jellyfin_url: "http://127.0.0.1:8096",
    jellyfin_api_key: "",
    jellyfin_user_id: "",
    remote_enabled: true,
    remote_port: 8765,
    remote_pin: "",
    ui_sounds_enabled: false,
    ui_sounds_volume: 0,
    onboarding_completed: true,
    ram_watchdog_enabled: true,
    ram_watchdog_threshold: 65,
    ui_zoom: 100,
    keep_alive_on_close: true,
    global_shortcuts_enabled: true,
    show_media_widget: false,
    ...overrides,
  };
}

const IN_PAGE_HELPERS = `
window.__hometvVerify = {
  checkRootOverflow() {
    const doc = document.documentElement;
    const failures = [];
    if (window.innerWidth !== 1920 || window.innerHeight !== 1080) {
      failures.push("Viewport mismatch: " + window.innerWidth + "x" + window.innerHeight);
    }
    if (doc.scrollWidth > window.innerWidth) {
      failures.push("Root horizontal overflow: scrollWidth=" + doc.scrollWidth + " > innerWidth=" + window.innerWidth);
    }
    if (doc.scrollHeight > window.innerHeight) {
      failures.push("Root vertical overflow: scrollHeight=" + doc.scrollHeight + " > innerHeight=" + window.innerHeight);
    }
    return failures;
  },

  checkModalOverflow(rootSelector) {
    const failures = [];
    const roots = Array.from(document.querySelectorAll(rootSelector));
    if (roots.length === 0) {
      return ["Missing modal/drawer root: " + rootSelector];
    }
    for (const root of roots) {
      const r = root.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < -1 || r.right > window.innerWidth + 1 || r.top < -1 || r.bottom > window.innerHeight + 1) {
        failures.push(rootSelector + " exceeds viewport: " + JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }));
      }
      if (root.scrollWidth > root.clientWidth + 2) {
        failures.push(rootSelector + " horizontal overflow: scrollWidth=" + root.scrollWidth + " > clientWidth=" + root.clientWidth);
      }
      const candidates = root.querySelectorAll("div, section, aside, main, nav");
      for (const el of candidates) {
        if (el.getClientRects().length === 0) continue;
        const style = getComputedStyle(el);
        if (
          style.overflowX === "auto" ||
          style.overflowX === "scroll" ||
          (style.overflowX === "hidden" && style.textOverflow === "ellipsis")
        )
          continue;
        if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
          // Ignore intentional long mono strings/tables if explicitly scrolling horizontally
          if (!el.classList.contains("tv-scroll")) {
            failures.push("Horizontal overflow in " + rootSelector + " child <" + el.tagName.toLowerCase() + " class='" + el.className.toString().slice(0, 60) + "'>: scrollWidth=" + el.scrollWidth + " > clientWidth=" + el.clientWidth);
          }
        }
      }
    }
    return failures;
  },

  checkSiblingOverlaps() {
    const failures = [];
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const visibleRectOf = (el, clipToScrollport = false) => {
      if (!el) return null;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
        return null;
      }
      const r = rectOf(el);
      if (!r) return null;
      let left = Math.max(r.left, 0);
      let top = Math.max(r.top, 0);
      let right = Math.min(r.right, window.innerWidth);
      let bottom = Math.min(r.bottom, window.innerHeight);
      if (clipToScrollport) {
        const scrollport = el.closest(".tv-grid-scrollport");
        const sr = rectOf(scrollport);
        if (sr) {
          left = Math.max(left, sr.left);
          top = Math.max(top, sr.top);
          right = Math.min(right, sr.right);
          bottom = Math.min(bottom, sr.bottom);
        }
      }
      if (right - left <= 0 || bottom - top <= 0) return null;
      return { left, top, right, bottom, width: right - left, height: bottom - top };
    };
    const intersects = (a, b, tol = 2) => {
      if (!a || !b) return false;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      return ox > tol && oy > tol;
    };
    const fmt = (r) => "(" + [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)).join(",") + ")";

    const header = document.querySelector("header");
    const headerRect = rectOf(header);
    const clockTime = document.querySelector('time[aria-label="Orologio"]');
    const clockRect = rectOf(clockTime ? clockTime.parentElement : null);
    const topShelf = document.querySelector('section[aria-label="Top Shelf"]');
    const topShelfRect = rectOf(topShelf);
    const main = document.querySelector('main[aria-label="Applicazioni"]');
    const mainRect = rectOf(main);
    const footer = document.querySelector("footer");
    const footerRect = rectOf(footer);

    const ramAlerts = Array.from(document.querySelectorAll('[role="alert"]')).filter(
      (el) => !el.closest('[role="dialog"], aside') && visibleRectOf(el)
    );
    const toastEls = Array.from(document.querySelectorAll('[role="status"]')).filter(
      (el) => !el.closest('[role="dialog"], aside') && visibleRectOf(el)
    );
    const visibleCardShells = Array.from(document.querySelectorAll(".tv-card-shell"))
      .map((el) => ({ el, rect: visibleRectOf(el, true) }))
      .filter((item) => item.rect);
    const visibleCardLabels = Array.from(document.querySelectorAll(".tv-card-label"))
      .map((el) => ({ el, rect: visibleRectOf(el, true) }))
      .filter((item) => item.rect);

    const pairs = [
      ["StatusBar", headerRect, "HeroClock", clockRect],
      ["StatusBar", headerRect, "TopShelf", topShelfRect],
      ["StatusBar", headerRect, "MainGrid", mainRect],
      ["TopShelf", topShelfRect, "MainGrid", mainRect],
      ["HeroClock", clockRect, "MainGrid", mainRect],
      ["MainGrid", mainRect, "Footer", footerRect],
    ];

    for (const [nA, rA, nB, rB] of pairs) {
      if (intersects(rA, rB)) {
        failures.push("Overlap between " + nA + " " + fmt(rA) + " and " + nB + " " + fmt(rB));
      }
    }

    // Check [role="alert"] (ramWarning) against StatusBar, Footer, and EVERY visible .tv-card-shell & .tv-card-label
    for (const ramAlertEl of ramAlerts) {
      const ramRect = visibleRectOf(ramAlertEl);
      if (!ramRect) continue;
      if (intersects(ramRect, footerRect)) {
        failures.push("Overlap between RamWarning " + fmt(ramRect) + " and Footer " + fmt(footerRect));
      }
      if (intersects(ramRect, headerRect)) {
        failures.push("Overlap between RamWarning " + fmt(ramRect) + " and StatusBar " + fmt(headerRect));
      }
      for (const { el, rect } of visibleCardShells) {
        if (intersects(ramRect, rect)) {
          const cardId = el.closest("[data-app-card-id]")?.getAttribute("data-app-card-id") || "card";
          failures.push("Overlap between RamWarning " + fmt(ramRect) + " and .tv-card-shell (" + cardId + ") " + fmt(rect));
        }
      }
      for (const { el, rect } of visibleCardLabels) {
        if (intersects(ramRect, rect)) {
          failures.push("Overlap between RamWarning " + fmt(ramRect) + " and .tv-card-label '" + el.textContent.trim().slice(0, 30) + "' " + fmt(rect));
        }
      }
    }

    // Check [role="status"] (toast) against visible cards, labels, footer, ramWarning, and any open [role="dialog"] or aside
    const openDialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(
      (el) => el.tagName !== "ASIDE" && !el.closest("aside") && !el.hasAttribute("data-screensaver-style") && visibleRectOf(el)
    );
    const openAsides = Array.from(document.querySelectorAll("aside")).filter((el) => visibleRectOf(el));
    const hasOpenModal = openDialogs.length > 0;

    for (const toastEl of toastEls) {
      const toastRect = visibleRectOf(toastEl);
      if (!toastRect) continue;
      const toastLabel = "Toast '" + toastEl.textContent.trim().slice(0, 30) + "' " + fmt(toastRect);

      if (!hasOpenModal) {
        if (intersects(toastRect, footerRect)) {
          failures.push("Overlap between " + toastLabel + " and Footer " + fmt(footerRect));
        }
        for (const ramAlertEl of ramAlerts) {
          const ramRect = visibleRectOf(ramAlertEl);
          if (intersects(toastRect, ramRect)) {
            failures.push("Overlap between " + toastLabel + " and RamWarning " + fmt(ramRect));
          }
        }
        for (const { el, rect } of visibleCardShells) {
          if (intersects(toastRect, rect)) {
            const cardId = el.closest("[data-app-card-id]")?.getAttribute("data-app-card-id") || "card";
            failures.push("Overlap between " + toastLabel + " and .tv-card-shell (" + cardId + ") " + fmt(rect));
          }
        }
        for (const { el, rect } of visibleCardLabels) {
          if (intersects(toastRect, rect)) {
            failures.push("Overlap between " + toastLabel + " and .tv-card-label '" + el.textContent.trim().slice(0, 30) + "' " + fmt(rect));
          }
        }
      }

      for (const asideEl of openAsides) {
        const asideRect = visibleRectOf(asideEl);
        if (intersects(toastRect, asideRect)) {
          failures.push("Overlap between " + toastLabel + " and open aside " + fmt(asideRect));
        }
        const asideControls = asideEl.querySelectorAll('button, input, select, textarea, a[href], [role="tab"], [data-nav-item], footer');
        for (const ctrl of asideControls) {
          const cr = visibleRectOf(ctrl);
          if (intersects(toastRect, cr)) {
            failures.push("Overlap between " + toastLabel + " and aside control <" + ctrl.tagName.toLowerCase() + "> '" + ctrl.textContent.trim().slice(0, 30) + "' " + fmt(cr));
          }
        }
      }

      for (const dlg of openDialogs) {
        const panel = dlg.classList.contains("liquid-glass-modal")
          ? dlg
          : dlg.querySelector(":scope > .liquid-glass-modal, :scope > div") || dlg;
        const panelRect = visibleRectOf(panel);
        if (intersects(toastRect, panelRect)) {
          failures.push("Overlap between " + toastLabel + " and open modal [role='dialog'] " + fmt(panelRect));
        }
        const dlgControls = dlg.querySelectorAll('button, input, select, textarea, a[href], [role="tab"], [data-nav-item], footer');
        for (const ctrl of dlgControls) {
          const cr = visibleRectOf(ctrl);
          if (intersects(toastRect, cr)) {
            failures.push("Overlap between " + toastLabel + " and modal control <" + ctrl.tagName.toLowerCase() + "> '" + ctrl.textContent.trim().slice(0, 30) + "' " + fmt(cr));
          }
        }
      }
    }

    // Check TopShelf inner visible content blocks against HeroClock & TopShelf bounds
    if (topShelf && topShelfRect) {
      const innerEls = topShelf.querySelectorAll("h1, p, button, span.liquid-glass-pill, [data-jellyfin-shelf], img");
      for (const el of innerEls) {
        const r = rectOf(el);
        if (!r) continue;
        if (intersects(r, clockRect)) {
          failures.push("Overlap between TopShelf content <" + el.tagName.toLowerCase() + "> " + fmt(r) + " and HeroClock " + fmt(clockRect));
        }
        if (r.bottom > topShelfRect.bottom + 2 || r.top < topShelfRect.top - 2) {
          failures.push("TopShelf content <" + el.tagName.toLowerCase() + "> overflows TopShelf vertical bounds: child=" + fmt(r) + " shelf=" + fmt(topShelfRect));
        }
      }
    }

    // Check StatusBar pills do not collide with compact clock or overflow header vertically into TopShelf
    if (header && headerRect) {
      const compactTime = header.querySelector("time");
      const compactRect = rectOf(compactTime);
      const pills = header.querySelectorAll("button, .liquid-glass-pill");
      for (const p of pills) {
        if (p === compactTime) continue;
        const pr = rectOf(p);
        if (!pr) continue;
        if (compactRect && intersects(pr, compactRect)) {
          failures.push("StatusBar pill '" + p.textContent.trim() + "' overlaps compact clock");
        }
        if (pr.right > window.innerWidth + 1 || pr.left < -1) {
          failures.push("StatusBar pill '" + p.textContent.trim() + "' clipped horizontally: " + fmt(pr));
        }
      }
    }

    return failures;
  },

  checkControlsClippedOrTruncated(containerSelector, allowVerticalScrollBody = false) {
    const failures = [];
    const container = document.querySelector(containerSelector);
    if (!container) {
      return ["Missing container: " + containerSelector];
    }
    const cRect = container.getBoundingClientRect();

    // Primary tabs and buttons
    const controls = container.querySelectorAll('[role="tab"], [data-nav-tab], button, .tv-pill-btn');
    for (const el of controls) {
      if (el.getClientRects().length === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;

      const isTab = el.getAttribute("role") === "tab" || el.hasAttribute("data-nav-tab");
      const isPrimaryAction = isTab || el.closest("header") || el.closest('section[aria-label="Top Shelf"]') || el.closest('[role="tablist"]');

      // Bounds check against viewport and horizontal container
      if (r.left < -1 || r.right > window.innerWidth + 1) {
        failures.push(containerSelector + " control clipped horizontally outside viewport: '" + el.textContent.trim().slice(0, 40) + "' " + Math.round(r.left) + ".." + Math.round(r.right));
      }
      if (!allowVerticalScrollBody && (r.top < -1 || r.bottom > window.innerHeight + 1)) {
        failures.push(containerSelector + " control clipped vertically outside viewport: '" + el.textContent.trim().slice(0, 40) + "' " + Math.round(r.top) + ".." + Math.round(r.bottom));
      }
      if (r.left < cRect.left - 2 || r.right > cRect.right + 2) {
        failures.push(containerSelector + " control overflows container horizontally: '" + el.textContent.trim().slice(0, 40) + "'");
      }

      // Check primary tabs/buttons for truncation
      if (isPrimaryAction) {
        if (el.scrollWidth > el.clientWidth + 2) {
          failures.push(containerSelector + " primary control truncated/overflows: '" + el.textContent.trim().slice(0, 40) + "' scrollWidth=" + el.scrollWidth + " > clientWidth=" + el.clientWidth);
        }
        const textChildren = el.querySelectorAll("span");
        for (const span of textChildren) {
          if (span.getClientRects().length === 0) continue;
          if (span.classList.contains("font-mono")) continue;
          if (span.scrollWidth > span.clientWidth + 2) {
            failures.push(containerSelector + " label truncated: '" + span.textContent.trim().slice(0, 40) + "' scrollWidth=" + span.scrollWidth + " > clientWidth=" + span.clientWidth);
          }
        }
      }
    }
    return failures;
  },

  checkFocusRing(contextLabel, expectedSelector) {
    const failures = [];
    const el = expectedSelector
      ? document.querySelector(expectedSelector)
      : (document.querySelector(".tv-card-shell-focused, .tv-pill-focused") || document.activeElement);

    if (!el || el === document.body) {
      return [contextLabel + ": no active focused element found"];
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      failures.push(contextLabel + ": focused element has zero bounding box");
    }
    if (r.left < -1 || r.right > window.innerWidth + 1 || r.top < -1 || r.bottom > window.innerHeight + 1) {
      failures.push(contextLabel + ": focused element outside viewport: " + JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }));
    }
    const scrollport = el.closest(".tv-grid-scrollport, .tv-scrollport-pad");
    if (scrollport) {
      const sr = scrollport.getBoundingClientRect();
      if (r.left < sr.left - 2 || r.right > sr.right + 2 || r.top < sr.top - 2 || r.bottom > sr.bottom + 2) {
        failures.push(contextLabel + ": focus ring clipped by scrollport bounds");
      }
    }
    return failures;
  },

  checkIdleWillChange() {
    const failures = [];
    const idleCards = Array.from(document.querySelectorAll(".tv-card-shell:not(.tv-card-shell-focused)"));
    for (const card of idleCards) {
      if (card.matches(":hover")) continue;
      const wc = getComputedStyle(card).willChange;
      if (wc && wc !== "auto") {
        failures.push("Idle .tv-card-shell has permanent will-change: " + wc);
        break;
      }
    }
    const idlePills = Array.from(document.querySelectorAll(".tv-pill-btn:not(.tv-pill-focused)"));
    for (const pill of idlePills) {
      if (pill.matches(":hover")) continue;
      const wc = getComputedStyle(pill).willChange;
      if (wc && wc !== "auto") {
        failures.push("Idle .tv-pill-btn has permanent will-change: " + wc);
        break;
      }
    }
    return failures;
  },

  getGridMetrics() {
    const grid = document.querySelector(".tv-grid");
    if (!grid) return null;
    const colsRaw = getComputedStyle(grid).gridTemplateColumns.trim();
    const cssCols = colsRaw ? colsRaw.split(/\\s+/).length : 0;
    const focused = document.querySelector(".tv-card-shell-focused");
    const cards = Array.from(grid.querySelectorAll(".tv-card-shell"));
    const focusedIdx = focused ? cards.indexOf(focused) : -1;
    const rect = focused ? focused.getBoundingClientRect() : null;
    return {
      cssCols,
      cardCount: cards.length,
      focusedIdx,
      focusedRect: rect ? { left: rect.left, top: rect.top, width: rect.width } : null,
    };
  },
};
`;

async function run() {
  const opts = parseArgs(process.argv);
  const screenshotDir =
    opts.screenshotDir ||
    fs.mkdtempSync(path.join(os.tmpdir(), "hometv-ui-1080p-"));
  fs.mkdirSync(screenshotDir, { recursive: true });

  console.log(`Screenshots directory: ${screenshotDir}`);
  auditBuiltCss(opts.distDir);
  console.log("OK: Built CSS static perf audit (no idle will-change)");

  const chromeBin = resolveChromeBinary(opts.chromePath);
  const previewPort = await getFreePort();
  const cdpPort = await getFreePort();
  const chromeProfileDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "hometv-chrome-profile-")
  );

  const viteBin = path.join(REPO_ROOT, "node_modules", ".bin", "vite");
  const previewCmd = fs.existsSync(viteBin) ? viteBin : "npx";
  const previewArgs = fs.existsSync(viteBin)
    ? ["preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort"]
    : ["vite", "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort"];

  const previewProc = spawn(previewCmd, previewArgs, {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let chromeProc = null;
  let cdp = null;
  const failures = [];
  const runtimeErrors = [];

  try {
    const baseUrl = `http://127.0.0.1:${previewPort}/`;
    await waitForHttpReady(baseUrl, 15000);

    const chromeArgs = [
      "--headless=new",
      `--window-size=${VIEWPORT_W},${VIEWPORT_H}`,
      "--force-device-scale-factor=1",
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${chromeProfileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--mute-audio",
    ];
    if (process.platform === "linux") {
      chromeArgs.push("--no-sandbox");
    }
    chromeArgs.push("about:blank");

    chromeProc = spawn(chromeBin, chromeArgs, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    await waitForHttpReady(`http://127.0.0.1:${cdpPort}/json/version`, 15000);
    const targetsRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("Could not find Chrome page CDP target");
    }

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("DOM.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT_W,
      height: VIEWPORT_H,
      deviceScaleFactor: 1,
      mobile: false,
    });

    cdp.on("Runtime.exceptionThrown", (ev) => {
      const desc =
        ev?.exceptionDetails?.exception?.description ||
        ev?.exceptionDetails?.text ||
        "Uncaught exception";
      runtimeErrors.push(`Exception: ${desc}`);
    });
    cdp.on("Runtime.consoleAPICalled", (ev) => {
      if (ev.type === "error") {
        const text = (ev.args || [])
          .map((a) => a.value ?? a.description ?? "")
          .join(" ");
        runtimeErrors.push(`Console error: ${text}`);
      }
    });

    // Inject deterministic browser-preview mocks + DOM assertion helpers before every page load
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        (() => {
          try {
            Object.defineProperty(Navigator.prototype, "deviceMemory", {
              get() { return 2; },
              configurable: true,
            });
          } catch {}

          const mockGamepad = {
            id: "Xbox Wireless Controller (STANDARD GAMEPAD)",
            index: 0,
            connected: true,
            timestamp: 1000,
            mapping: "standard",
            axes: [0, 0, 0, 0],
            buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
          };
          try {
            Navigator.prototype.getGamepads = () => [mockGamepad, null, null, null];
          } catch {}
          window.addEventListener("load", () => {
            try {
              const ev = new Event("gamepadconnected");
              ev.gamepad = mockGamepad;
              window.dispatchEvent(ev);
            } catch {}
          });

          const origFetch = window.fetch.bind(window);
          window.fetch = async (input, init) => {
            const url = typeof input === "string" ? input : input?.url || "";
            if (url.includes("api.github.com/repos/LeonardoGhibaudo/HomeTV/releases/latest")) {
              const payload = {
                tag_name: "v1.2.0",
                name: "HomeTV v1.2.0",
                body: "Mock release for headless 1080p verification",
                html_url: "https://github.com/LeonardoGhibaudo/HomeTV/releases/latest",
                published_at: "2026-12-27T12:00:00Z",
                assets: [
                  {
                    name: "HomeTV-1.2.0-x86_64.AppImage",
                    browser_download_url: "https://example.invalid/HomeTV.AppImage",
                    size: 68157440,
                  },
                ],
              };
              return new Response(JSON.stringify(payload), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              });
            }
            return origFetch(input, init);
          };

          ${IN_PAGE_HELPERS}
        })();
      `,
    });

    const record = (label, list) => {
      for (const item of list || []) {
        failures.push(`[${label}] ${item}`);
      }
    };

    const loadWithSettings = async (settingsOverrides = {}, urlSuffix = "") => {
      const targetUrl = `${baseUrl}${urlSuffix}`;
      await cdp.send("Page.navigate", { url: targetUrl });
      await sleep(350);
      const settingsObj = makeSettings(settingsOverrides);
      const jsonSettings = JSON.stringify(settingsObj);
      const jsonApps = JSON.stringify(TEST_APPS);
      await cdp.evaluate(`
        localStorage.setItem("hometv_apps_fallback", ${JSON.stringify(jsonApps)});
        localStorage.setItem("hometv_settings_fallback", ${JSON.stringify(jsonSettings)});
        localStorage.setItem("hometv_settings", ${JSON.stringify(jsonSettings)});
      `);
      await cdp.send("Page.reload", { ignoreCache: true });
      await sleep(650);
      // Trigger update check result if timer hasn't fired yet? App waits 4.5s for startup update check;
      // let's also let a quick ControlCenter open/close populate insights if ram_watchdog_enabled is active.
    };

    // Initial load to verify Home across zoom 100%, 125%, 140%, 150%
    for (const zoom of [100, 125, 140, 150]) {
      const label = `home-zoom-${zoom}`;
      await loadWithSettings({ ui_zoom: zoom });

      // Populate insights (triggers ramWarning at >=65% with 2GB deviceMemory mock)
      await cdp.pressKey("F9", "F9");
      await sleep(300);
      await cdp.pressKey("Escape", "Escape");
      await sleep(250);

      // For 100% and 150%, wait for delayed update check toast and verify both ramWarning and toast are visible
      if (zoom === 100 || zoom === 150) {
        // Wait for 4.5s delayed update check only on 100% & 150% so StatusBar update badge + toast are exercised
        await sleep(4300);
        const deadline = Date.now() + 2500;
        let hasToast = false;
        while (Date.now() < deadline) {
          hasToast = await cdp.evaluate(
            `Array.from(document.querySelectorAll('[role="status"]')).some((el) => !el.closest('[role="dialog"], aside'))`
          );
          if (hasToast) break;
          await sleep(150);
        }
        const hasRamAlert = await cdp.evaluate(
          `Array.from(document.querySelectorAll('[role="alert"]')).some((el) => !el.closest('[role="dialog"], aside'))`
        );
        if (!hasRamAlert) {
          failures.push(`[${label}] Expected [role="alert"] (ramWarning) to be visible on Home`);
        }
        if (!hasToast) {
          failures.push(`[${label}] Expected [role="status"] (toast) to be visible on Home`);
        } else {
          await sleep(260);
        }
      }

      record(label, await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
      record(label, await cdp.evaluate("window.__hometvVerify.checkSiblingOverlaps()"));
      record(
        label,
        await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('header', false)")
      );
      record(
        label,
        await cdp.evaluate(
          "window.__hometvVerify.checkControlsClippedOrTruncated('section[aria-label=\"Top Shelf\"]', false)"
        )
      );
      record(
        label,
        await cdp.evaluate(`window.__hometvVerify.checkFocusRing(${JSON.stringify(label)}, '.tv-card-shell-focused')`)
      );
      record(label, await cdp.evaluate("window.__hometvVerify.checkIdleWillChange()"));

      // Verify Tokyo depth clock alignment at 100%
      if (zoom === 100) {
        const tokyoCheck = await cdp.evaluate(`(() => {
          const clock = document.querySelector('time[aria-label="Orologio"]');
          const fg = document.querySelector('img[src*="tokyo-tower-fg"]');
          if (!clock) return ["Tokyo Depth clock not visible at 100% zoom"];
          const r = clock.getBoundingClientRect();
          const errs = [];
          if (r.left < 1920 * 0.52 || r.top > 1080 * 0.4) {
            errs.push("Tokyo Depth clock outside expected upper-right zone: " + JSON.stringify(r));
          }
          if (!fg || !fg.complete || fg.naturalWidth === 0) {
            errs.push("Tokyo Tower foreground cutout image missing or unloaded");
          }
          return errs;
        })()`);
        record("tokyo-depth-100", tokyoCheck);
      }

      // Verify Jellyfin TopShelf is present on card 0 (Jellyfin)
      const hasJellyfinShelf = await cdp.evaluate(
        `document.body.innerText.toLowerCase().includes("continua a guardare") || document.body.innerText.toLowerCase().includes("aggiunti di recente") || document.body.innerText.toLowerCase().includes("continue watching") || document.body.innerText.toLowerCase().includes("recently added")`
      );
      if (!hasJellyfinShelf) {
        failures.push(`[${label}] Jellyfin TopShelf did not render when Jellyfin card was focused`);
      }

      // Grid column count vs ArrowDown / ArrowUp stride check
      const before = await cdp.evaluate("window.__hometvVerify.getGridMetrics()");
      if (!before || before.cssCols < 2) {
        failures.push(`[${label}] Invalid CSS grid columns: ${JSON.stringify(before)}`);
      } else if (before.cardCount > before.cssCols) {
        await cdp.pressKey("ArrowDown", "ArrowDown");
        await sleep(180);
        const afterDown = await cdp.evaluate("window.__hometvVerify.getGridMetrics()");
        if (afterDown.focusedIdx !== before.focusedIdx + before.cssCols) {
          failures.push(
            `[${label}] ArrowDown column stride mismatch: cssCols=${before.cssCols}, beforeIdx=${before.focusedIdx}, afterDownIdx=${afterDown.focusedIdx}`
          );
        }
        await cdp.pressKey("ArrowUp", "ArrowUp");
        await sleep(180);
        const afterUp = await cdp.evaluate("window.__hometvVerify.getGridMetrics()");
        if (afterUp.focusedIdx !== before.focusedIdx) {
          failures.push(
            `[${label}] ArrowUp failed to return to card 0: afterUpIdx=${afterUp.focusedIdx}`
          );
        }
      }

      await cdp.screenshot(path.join(screenshotDir, `home-${zoom}.png`));
    }

    // Compact clock check at 150% zoom
    await loadWithSettings({ ui_zoom: 150, clock_style: "compact" });
    await cdp.pressKey("F9", "F9");
    await sleep(250);
    await cdp.pressKey("Escape", "Escape");
    await sleep(250);
    record("home-compact-150", await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
    record("home-compact-150", await cdp.evaluate("window.__hometvVerify.checkSiblingOverlaps()"));
    record(
      "home-compact-150",
      await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('header', false)")
    );

    // Expanded Top-Right Media Widget (Transmission + Seerr) check at 100% and 150% zoom
    for (const mwZoom of [100, 150]) {
      const mwLabel = `home-media-widget-${mwZoom}`;
      await loadWithSettings({
        ui_zoom: mwZoom,
        wallpaper_preset: "slate",
        clock_style: "compact",
        show_media_widget: true,
        transmission_enabled: true,
        seerr_enabled: true,
      });
      await sleep(300);
      const widgetPresent = await cdp.evaluate(
        `Boolean(document.querySelector('[data-home-media-widget]'))`
      );
      if (!widgetPresent) {
        failures.push(`[${mwLabel}] Top-Right HomeMediaWidget did not render`);
      }
      record(mwLabel, await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
      record(mwLabel, await cdp.evaluate("window.__hometvVerify.checkSiblingOverlaps()"));
      record(
        mwLabel,
        await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('header', false)")
      );
      record(
        mwLabel,
        await cdp.evaluate(
          "window.__hometvVerify.checkControlsClippedOrTruncated('section[aria-label=\"Top Shelf\"]', false)"
        )
      );
      await cdp.screenshot(path.join(screenshotDir, `${mwLabel}.png`));
    }

    // Prepare 150% zoom baseline for all overlays/modals/screensaver
    await loadWithSettings({ ui_zoom: 150 });

    // 1. Control Center at 150% (with QR open)
    await cdp.pressKey("F9", "F9");
    await sleep(350);
    await cdp.evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('aside button')).find((b) => b.textContent.trim() === 'QR');
      if (btn) btn.click();
    })()`);
    await sleep(250);
    record("control-center-150", await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
    record(
      "control-center-150",
      await cdp.evaluate("window.__hometvVerify.checkModalOverflow('aside')")
    );
    record(
      "control-center-150",
      await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('aside', true)")
    );
    const ccCheck = await cdp.evaluate(`(() => {
      const aside = document.querySelector('aside');
      if (!aside) return ['ControlCenter aside not found'];
      const errs = [];
      if (!aside.innerText.includes('YouTube TV')) {
        errs.push('Active running app banner missing YouTube TV');
      }
      if (!aside.innerText.includes('HDMI / TV')) {
        errs.push('Audio sinks missing HDMI / TV');
      }
      if (!aside.querySelector('svg')) {
        errs.push('QR code SVG missing');
      }
      return errs;
    })()`);
    record("control-center-150", ccCheck);
    await cdp.screenshot(path.join(screenshotDir, "control-center-150.png"));
    await cdp.pressKey("Escape", "Escape");
    await sleep(250);

    // 2. Settings Modal all 5 tabs at 150%
    await cdp.pressKey("s", "KeyS");
    await sleep(350);
    const tabNames = ["wallpaper", "appearance", "screensaver", "casaos", "system"];
    for (let t = 0; t < tabNames.length; t += 1) {
      const tabLabel = `settings-${tabNames[t]}-150`;
      await cdp.evaluate(`(() => {
        const tabs = document.querySelectorAll('[role="dialog"] [role="tab"]');
        if (tabs[${t}]) {
          tabs[${t}].focus();
          tabs[${t}].click();
        }
      })()`);
      await sleep(300);
      record(tabLabel, await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
      record(
        tabLabel,
        await cdp.evaluate("window.__hometvVerify.checkModalOverflow('[role=\"dialog\"] > div')")
      );
      record(
        tabLabel,
        await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('[role=\"dialog\"]', true)")
      );
      record(
        tabLabel,
        await cdp.evaluate(`window.__hometvVerify.checkFocusRing(${JSON.stringify(tabLabel)}, null)`)
      );
      if (tabNames[t] === "system") {
        // Trigger toast while SettingsModal is open so [role="status"] vs open [role="dialog"] non-overlap is exercised
        await cdp.evaluate(`(() => {
          const btn = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
            b.textContent.includes('Controlla aggiornamenti')
          );
          if (btn) btn.click();
        })()`);
        const toastDeadline = Date.now() + 2000;
        let hasModalToast = false;
        while (Date.now() < toastDeadline) {
          hasModalToast = await cdp.evaluate(
            `Array.from(document.querySelectorAll('[role="status"]')).some((el) => !el.closest('[role="dialog"], aside'))`
          );
          if (hasModalToast) break;
          await sleep(100);
        }
        if (!hasModalToast) {
          failures.push(`[${tabLabel}] Expected [role="status"] (toast) to be visible while SettingsModal is open`);
        } else {
          await sleep(260);
        }
        record(tabLabel, await cdp.evaluate("window.__hometvVerify.checkSiblingOverlaps()"));
      }
      await cdp.screenshot(path.join(screenshotDir, `${tabLabel}.png`));
      if (t === 0) {
        await cdp.screenshot(path.join(screenshotDir, "settings-tabs-150.png"));
      }
    }
    await cdp.pressKey("Escape", "Escape");
    await sleep(250);

    // 3. CasaOSScreen at 150%
    await cdp.pressKey("h", "KeyH");
    await sleep(450);
    record("casaos-150", await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
    record(
      "casaos-150",
      await cdp.evaluate("window.__hometvVerify.checkModalOverflow('[role=\"dialog\"] > div')")
    );
    record(
      "casaos-150",
      await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('[role=\"dialog\"]', true)")
    );
    await cdp.screenshot(path.join(screenshotDir, "casaos-150.png"));
    await cdp.pressKey("Escape", "Escape");
    await sleep(250);

    // 4. AddAppModal (3 tabs) at 150%
    await cdp.pressKey("a", "KeyA");
    await sleep(350);
    for (let t = 0; t < 3; t += 1) {
      const addLabel = `add-app-tab${t}-150`;
      await cdp.evaluate(`(() => {
        const tabs = document.querySelectorAll('[role="dialog"] [role="tab"], [role="dialog"] [data-nav-tab]');
        if (tabs[${t}]) {
          tabs[${t}].focus();
          tabs[${t}].click();
        }
      })()`);
      await sleep(250);
      record(addLabel, await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
      record(
        addLabel,
        await cdp.evaluate("window.__hometvVerify.checkModalOverflow('[role=\"dialog\"] > div')")
      );
      record(
        addLabel,
        await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('[role=\"dialog\"]', true)")
      );
      if (t === 0) {
        await cdp.screenshot(path.join(screenshotDir, "add-app-150.png"));
      }
    }
    await cdp.pressKey("Escape", "Escape");
    await sleep(250);

    // 5. AppSwitcher at 150%
    await cdp.pressKey("F10", "F10");
    await sleep(350);
    record("switcher-150", await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
    record(
      "switcher-150",
      await cdp.evaluate("window.__hometvVerify.checkModalOverflow('[role=\"dialog\"] > div')")
    );
    record(
      "switcher-150",
      await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('[role=\"dialog\"]', true)")
    );
    await cdp.screenshot(path.join(screenshotDir, "switcher-150.png"));
    await cdp.pressKey("Escape", "Escape");
    await sleep(250);

    // 6. OnboardingWizard at 150%
    await loadWithSettings({ ui_zoom: 150, onboarding_completed: false });
    for (let step = 0; step < 4; step += 1) {
      const obLabel = `onboarding-step${step + 1}-150`;
      record(obLabel, await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
      record(
        obLabel,
        await cdp.evaluate("window.__hometvVerify.checkModalOverflow('[role=\"dialog\"] > div')")
      );
      record(
        obLabel,
        await cdp.evaluate("window.__hometvVerify.checkControlsClippedOrTruncated('[role=\"dialog\"]', true)")
      );
      if (step === 3) {
        await cdp.screenshot(path.join(screenshotDir, "onboarding-150.png"));
      }
      if (step < 3) {
        await cdp.evaluate(`(() => {
          const btns = Array.from(document.querySelectorAll('[role="dialog"] button'));
          const next = btns.find((b) => b.textContent.includes('Continua'));
          if (next) next.click();
        })()`);
        await sleep(250);
      }
    }

    // 7. ScreenSaver styles at 150% (dynamic, dashboard, aerial, minimal)
    for (const style of ["dynamic", "dashboard", "aerial", "minimal"]) {
      const ssLabel = `screensaver-${style}-150`;
      await loadWithSettings({ ui_zoom: 150, screensaver_style: style });
      await cdp.pressKey("l", "KeyL");
      await sleep(500);
      record(ssLabel, await cdp.evaluate("window.__hometvVerify.checkRootOverflow()"));
      const ssCheck = await cdp.evaluate(`(() => {
        const dlg = document.querySelector('[role="dialog"][data-screensaver-style="${style}"]');
        if (!dlg) return ['Missing ScreenSaver dialog for style=${style}'];
        const errs = [];
        const imgs = dlg.querySelectorAll('img');
        if ('${style}' === 'dynamic' && imgs.length > 2) {
          errs.push('Dynamic ScreenSaver mounted ' + imgs.length + ' <img> nodes (expected <= 2)');
        }
        const fgRoot = dlg.querySelector(':scope > div.relative.z-10');
        if (fgRoot && fgRoot.scrollHeight > window.innerHeight + 2) {
          errs.push('ScreenSaver foreground overflows 1080p height: scrollHeight=' + fgRoot.scrollHeight + ' > ' + window.innerHeight);
        }
        const sections = dlg.querySelectorAll('section, time, footer, [aria-label="Servizi CasaOS Attivi"], [aria-label="Telemetria Sistema"]');
        for (const s of sections) {
          const r = s.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.bottom > window.innerHeight + 2 || r.top < -2) {
            errs.push('ScreenSaver element clipped vertically: bottom=' + Math.round(r.bottom));
          }
        }
        return errs;
      })()`);
      record(ssLabel, ssCheck);
      await cdp.screenshot(path.join(screenshotDir, `${ssLabel}.png`));
      await cdp.pressKey("Escape", "Escape");
      await sleep(250);
    }

    if (runtimeErrors.length > 0) {
      for (const err of runtimeErrors) {
        failures.push(`[runtime] ${err}`);
      }
    }

    if (failures.length > 0) {
      console.error(`\nUI 1080p VERIFICATION FAILED (${failures.length} issue(s)):`);
      for (const f of failures) {
        console.error(`  - ${f}`);
      }
      process.exitCode = 1;
    } else {
      console.log(
        `\nOK: All 1920x1080 UI, zoom (100%-150%), focus, layout, and perf assertions passed. Screenshots in: ${screenshotDir}`
      );
    }
  } finally {
    cdp?.close();
    if (chromeProc && !chromeProc.killed) {
      chromeProc.kill("SIGTERM");
    }
    if (previewProc && !previewProc.killed) {
      previewProc.kill("SIGTERM");
    }
    try {
      fs.rmSync(chromeProfileDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

run().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
