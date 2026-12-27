import React, { useEffect, useRef, useState } from "react";
import { ActiveSurface, FocusZone } from "../types";

export type NavDirection = "up" | "down" | "left" | "right";
export type InputModality = "key" | "pointer";

export interface UseNavigationOptions {
  itemCount: number;
  columns: number;
  hasTopShelf: boolean;
  topbarCount?: number; // 6 (0: Cerca, 1: CasaOS, 2: Store, 3: Aggiungi, 4: Impostazioni, 5: Controllo)
  focusedIndex: number;
  setFocusedIndex: React.Dispatch<React.SetStateAction<number>>;
  focusZone: FocusZone;
  setFocusZone: React.Dispatch<React.SetStateAction<FocusZone>>;
  topbarIndex: number;
  setTopbarIndex: React.Dispatch<React.SetStateAction<number>>;
  activeSurface: ActiveSurface;
  activeOverlayRef?: React.RefObject<HTMLElement | null>;
  casaosRef?: React.RefObject<HTMLElement | null>;
  onActivateGrid: () => void;
  onActivateTopbar: (index: number) => void;
  onActivateTopShelf: () => void;
  onEscape: () => void;
  onOpenAdd: () => void;
  onOpenSearch: () => void;
  onOpenCasaos?: () => void;
  onCloseCasaos?: () => void;
  onOpenControlCenter: () => void;
  onOpenSettings: () => void;
  onOpenScreenSaver: () => void;
  onDeleteFocused: () => void;
  onToggleFullscreen: () => void;
  onDismissScreenSaver?: () => void;
  onGamepadActivity?: () => void;
}

export interface UseNavigationResult {
  gamepadConnected: boolean;
  gamepadName: string | null;
}

const STICK_DEADZONE = 0.48;
const INITIAL_REPEAT_MS = 340;
const REPEAT_INTERVAL_MS = 135;

let currentInputModality: InputModality = "key";

export function getInputModality(): InputModality {
  return currentInputModality;
}

export function setInputModality(modality: InputModality): void {
  currentInputModality = modality;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function isTextInputElement(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return type !== "checkbox" && type !== "radio" && type !== "button" && type !== "submit" && type !== "range";
  }
  return el.isContentEditable;
}

function isRangeInputElement(el: Element | null): boolean {
  return el instanceof HTMLInputElement && el.type === "range";
}

function getOverlayNavItems(overlay: HTMLElement): HTMLElement[] {
  const tagged = Array.from(
    overlay.querySelectorAll<HTMLElement>("[data-nav-item]")
  ).filter((el) => {
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.getAttribute("aria-disabled") === "true") return false;
    return el.getClientRects().length > 0;
  });

  if (tagged.length > 0) return tagged;

  return Array.from(
    overlay.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.getClientRects().length > 0);
}

function moveOverlayFocus(overlay: HTMLElement | null, dir: NavDirection): void {
  if (!overlay) return;
  const items = getOverlayNavItems(overlay);
  if (items.length === 0) return;

  const activeEl = document.activeElement as HTMLElement | null;
  const currentIdx = activeEl ? items.indexOf(activeEl) : -1;

  let currentRect: DOMRect;
  if (currentIdx !== -1) {
    currentRect = items[currentIdx].getBoundingClientRect();
  } else if (
    activeEl &&
    activeEl !== overlay &&
    overlay.contains(activeEl) &&
    activeEl.getClientRects().length > 0
  ) {
    currentRect = activeEl.getBoundingClientRect();
  } else {
    items[0].focus({ preventScroll: false });
    items[0].scrollIntoView({ block: "nearest", inline: "nearest" });
    return;
  }

  const cx = currentRect.left + currentRect.width / 2;
  const cy = currentRect.top + currentRect.height / 2;

  let bestItem: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < items.length; i += 1) {
    if (i === currentIdx) continue;
    const rect = items[i].getBoundingClientRect();
    const nx = rect.left + rect.width / 2;
    const ny = rect.top + rect.height / 2;
    const dx = nx - cx;
    const dy = ny - cy;

    let inDirection = false;
    let primary = 0;
    let secondary = 0;

    switch (dir) {
      case "left":
        inDirection = dx < -6;
        primary = -dx;
        secondary = Math.abs(dy);
        break;
      case "right":
        inDirection = dx > 6;
        primary = dx;
        secondary = Math.abs(dy);
        break;
      case "up":
        inDirection = dy < -6;
        primary = -dy;
        secondary = Math.abs(dx);
        break;
      case "down":
        inDirection = dy > 6;
        primary = dy;
        secondary = Math.abs(dx);
        break;
    }

    if (!inDirection) continue;
    const score = primary + secondary * 2.25;
    if (score < bestScore) {
      bestScore = score;
      bestItem = items[i];
    }
  }

  if (bestItem) {
    bestItem.focus({ preventScroll: false });
    bestItem.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

export function useNavigation({
  itemCount,
  columns,
  hasTopShelf,
  topbarCount = 6,
  focusedIndex,
  setFocusedIndex,
  focusZone,
  setFocusZone,
  topbarIndex,
  setTopbarIndex,
  activeSurface,
  activeOverlayRef,
  casaosRef,
  onActivateGrid,
  onActivateTopbar,
  onActivateTopShelf,
  onEscape,
  onOpenAdd,
  onOpenSearch,
  onOpenCasaos,
  onCloseCasaos,
  onOpenControlCenter,
  onOpenSettings,
  onOpenScreenSaver,
  onDeleteFocused,
  onToggleFullscreen,
  onDismissScreenSaver,
  onGamepadActivity,
}: UseNavigationOptions): UseNavigationResult {
  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const onGamepadActivityRef = useRef(onGamepadActivity);
  onGamepadActivityRef.current = onGamepadActivity;

  // Keep latest callbacks & state in refs so keyboard & rAF listeners never need re-binding
  const stateRef = useRef({
    itemCount,
    columns,
    hasTopShelf,
    topbarCount,
    focusedIndex,
    focusZone,
    topbarIndex,
    activeSurface,
    activeOverlayRef,
    casaosRef,
    onActivateGrid,
    onActivateTopbar,
    onActivateTopShelf,
    onEscape,
    onOpenAdd,
    onOpenSearch,
    onOpenCasaos,
    onCloseCasaos,
    onOpenControlCenter,
    onOpenSettings,
    onOpenScreenSaver,
    onDeleteFocused,
    onToggleFullscreen,
    onDismissScreenSaver,
  });

  stateRef.current = {
    itemCount,
    columns,
    hasTopShelf,
    topbarCount,
    focusedIndex,
    focusZone,
    topbarIndex,
    activeSurface,
    activeOverlayRef,
    casaosRef,
    onActivateGrid,
    onActivateTopbar,
    onActivateTopShelf,
    onEscape,
    onOpenAdd,
    onOpenSearch,
    onOpenCasaos,
    onCloseCasaos,
    onOpenControlCenter,
    onOpenSettings,
    onOpenScreenSaver,
    onDeleteFocused,
    onToggleFullscreen,
    onDismissScreenSaver,
  };

  const moveLauncherFocus = (direction: NavDirection) => {
    const {
      itemCount: count,
      columns: cols,
      hasTopShelf: topShelfVisible,
      topbarCount: tbCount,
      focusZone: zone,
    } = stateRef.current;

    if (zone === "topbar") {
      if (tbCount <= 0) return;
      if (direction === "left") {
        setTopbarIndex((prev) => (prev - 1 + tbCount) % tbCount);
      } else if (direction === "right") {
        setTopbarIndex((prev) => (prev + 1) % tbCount);
      } else if (direction === "down") {
        if (topShelfVisible) {
          setFocusZone("topshelf");
        } else if (count > 0) {
          setFocusZone("grid");
        }
      }
      return;
    }

    if (zone === "topshelf") {
      if (direction === "up") {
        setFocusZone("topbar");
      } else if (direction === "down" && count > 0) {
        setFocusZone("grid");
      }
      return;
    }

    // zone === "grid"
    if (count <= 0) return;
    const clamped = Math.min(Math.max(stateRef.current.focusedIndex, 0), count - 1);

    switch (direction) {
      case "left":
        setFocusedIndex(clamped > 0 ? clamped - 1 : count - 1);
        break;
      case "right":
        setFocusedIndex(clamped < count - 1 ? clamped + 1 : 0);
        break;
      case "up": {
        const next = clamped - cols;
        if (next >= 0) {
          setFocusedIndex(next);
        } else {
          setFocusZone(topShelfVisible ? "topshelf" : "topbar");
        }
        break;
      }
      case "down": {
        const next = clamped + cols;
        if (next < count) {
          setFocusedIndex(next);
        } else {
          const currentRow = Math.floor(clamped / cols);
          const lastRow = Math.floor((count - 1) / cols);
          if (currentRow < lastRow) {
            setFocusedIndex(count - 1);
          }
        }
        break;
      }
    }
  };

  const activateLauncherZone = () => {
    const {
      focusZone: zone,
      topbarIndex: tbIndex,
      onActivateTopbar: activateTopbar,
      onActivateTopShelf: activateTopShelf,
      onActivateGrid: activateGrid,
    } = stateRef.current;

    if (zone === "topbar") {
      activateTopbar(tbIndex);
    } else if (zone === "topshelf") {
      activateTopShelf();
    } else {
      activateGrid();
    }
  };

  // Keyboard navigation & surface priority gating
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const {
        activeSurface: surface,
        activeOverlayRef: overlayRef,
        casaosRef: casaosOverlayRef,
        focusZone: zone,
        onEscape: escape,
        onOpenAdd: openAdd,
        onOpenSearch: openSearch,
        onOpenCasaos: openCasaos,
        onCloseCasaos: closeCasaos,
        onOpenControlCenter: openControlCenter,
        onOpenSettings: openSettings,
        onOpenScreenSaver: openScreenSaver,
        onDeleteFocused: deleteFocused,
        onToggleFullscreen: toggleFs,
      } = stateRef.current;

      // F11 fullscreen toggle remains active across all surfaces
      if (e.key === "F11") {
        e.preventDefault();
        toggleFs();
        return;
      }

      // Highest priority blocking surfaces:
      // 1. StartupSplash handles its own skip key; block launcher navigation
      if (surface === "splash") {
        return;
      }

      // 2. ScreenSaver handles its own capture-phase dismiss; never leak to launcher
      if (surface === "screensaver") {
        return;
      }

      // 3. LaunchTransition: only Escape dismisses
      if (surface === "launch") {
        if (e.key === "Escape") {
          e.preventDefault();
          escape();
        }
        return;
      }

      setInputModality("key");

      // 4. Modals / CasaOS / AppSwitcher / ControlCenter
      if (
        surface === "modal" ||
        surface === "casaos" ||
        surface === "switcher" ||
        surface === "control_center"
      ) {
        if (e.key === "Escape") {
          e.preventDefault();
          if (surface === "casaos" && closeCasaos) {
            closeCasaos();
          } else {
            escape();
          }
          return;
        }

        const editable = isEditableTarget(e.target);

        if (
          surface === "control_center" &&
          !editable &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          (e.key === "c" || e.key === "C")
        ) {
          e.preventDefault();
          escape();
          return;
        }

        if (
          surface === "casaos" ||
          surface === "control_center" ||
          surface === "switcher"
        ) {
          const targetOverlay =
            surface === "casaos"
              ? (casaosOverlayRef?.current ?? overlayRef?.current ?? null)
              : (overlayRef?.current ?? null);
          const activeEl = document.activeElement;
          const textInput = isTextInputElement(activeEl);
          const rangeInput = isRangeInputElement(activeEl);

          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            moveOverlayFocus(
              targetOverlay,
              e.key === "ArrowDown" ? "down" : "up"
            );
            return;
          }
          if (
            !textInput &&
            !rangeInput &&
            (e.key === "ArrowLeft" || e.key === "ArrowRight")
          ) {
            e.preventDefault();
            moveOverlayFocus(
              targetOverlay,
              e.key === "ArrowLeft" ? "left" : "right"
            );
            return;
          }
        }
        return;
      }

      // 5. Main Launcher surface
      // Global Ctrl+K / Cmd+K Quick Search shortcut
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearch();
        return;
      }

      // Guard against browser/OS shortcuts (Cmd+S, Ctrl+A, Alt+F, etc.)
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      // Guard against typing in any form field
      if (isEditableTarget(e.target)) {
        return;
      }

      switch (e.key) {
        case "Escape":
          e.preventDefault();
          escape();
          break;
        case "Backspace":
          e.preventDefault();
          escape();
          break;
        case "ArrowLeft":
          e.preventDefault();
          moveLauncherFocus("left");
          break;
        case "ArrowRight":
          e.preventDefault();
          moveLauncherFocus("right");
          break;
        case "ArrowUp":
          e.preventDefault();
          moveLauncherFocus("up");
          break;
        case "ArrowDown":
          e.preventDefault();
          moveLauncherFocus("down");
          break;
        case "Enter":
        case " ":
          e.preventDefault();
          activateLauncherZone();
          break;
        case "Delete":
          if (zone === "grid") {
            e.preventDefault();
            deleteFocused();
          }
          break;
        case "+":
        case "a":
        case "A":
          e.preventDefault();
          openAdd();
          break;
        case "/":
        case "f":
        case "F":
          e.preventDefault();
          openSearch();
          break;
        case "c":
        case "C":
          e.preventDefault();
          openControlCenter();
          break;
        case "h":
        case "H":
          if (openCasaos) {
            e.preventDefault();
            openCasaos();
          }
          break;
        case "s":
        case "S":
          e.preventDefault();
          openSettings();
          break;
        case "l":
        case "L":
          e.preventDefault();
          openScreenSaver();
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Single Gamepad API polling loop across the entire application
  useEffect(() => {
    let rafId: number | null = null;
    let lastDir: NavDirection | null = null;
    let nextRepeatAt = 0;
    let prevA = false;
    let prevB = false;
    let prevX = false;
    let prevY = false;
    let prevStart = false;
    let prevAnyWake = false;
    let lastGamepadActivityAt = 0;

    const getActiveGamepad = (): Gamepad | null => {
      const pads = navigator.getGamepads?.();
      if (!pads) return null;
      for (const pad of pads) {
        if (pad && pad.connected) return pad;
      }
      return null;
    };

    const readDirection = (pad: Gamepad): NavDirection | null => {
      // Standard Gamepad mapping (Xbox): 12=Up, 13=Down, 14=Left, 15=Right
      if (pad.buttons[12]?.pressed) return "up";
      if (pad.buttons[13]?.pressed) return "down";
      if (pad.buttons[14]?.pressed) return "left";
      if (pad.buttons[15]?.pressed) return "right";

      const x = pad.axes[0] ?? 0;
      const y = pad.axes[1] ?? 0;
      if (Math.abs(x) > Math.abs(y)) {
        if (x < -STICK_DEADZONE) return "left";
        if (x > STICK_DEADZONE) return "right";
      } else {
        if (y < -STICK_DEADZONE) return "up";
        if (y > STICK_DEADZONE) return "down";
      }
      return null;
    };

    const poll = (now: number) => {
      const pad = getActiveGamepad();
      if (!pad) {
        rafId = null;
        setGamepadName(null);
        return;
      }

      const {
        activeSurface: surface,
        activeOverlayRef: overlayRef,
        casaosRef: casaosOverlayRef,
        onEscape: escape,
        onOpenAdd: openAdd,
        onOpenSearch: openSearch,
        onCloseCasaos: closeCasaos,
        onOpenControlCenter: openControlCenter,
        onDismissScreenSaver: dismissScreenSaver,
      } = stateRef.current;

      const aPressed = Boolean(pad.buttons[0]?.pressed);
      const bPressed = Boolean(pad.buttons[1]?.pressed);
      const xPressed = Boolean(pad.buttons[2]?.pressed);
      const yPressed = Boolean(pad.buttons[3]?.pressed);
      const startPressed = Boolean(pad.buttons[9]?.pressed);
      const dir = readDirection(pad);
      const anyActive =
        aPressed ||
        bPressed ||
        xPressed ||
        yPressed ||
        startPressed ||
        dir !== null ||
        pad.buttons.some((b) => Boolean(b?.pressed));

      if (anyActive && (!prevAnyWake || now - lastGamepadActivityAt >= 250)) {
        lastGamepadActivityAt = now;
        onGamepadActivityRef.current?.();
      }

      if (surface === "splash") {
        prevA = aPressed;
        prevB = bPressed;
        prevX = xPressed;
        prevY = yPressed;
        prevStart = startPressed;
        prevAnyWake = anyActive;
        lastDir = null;
        rafId = requestAnimationFrame(poll);
        return;
      }

      if (surface === "screensaver") {
        if (anyActive && !prevAnyWake) {
          dismissScreenSaver?.();
        }
        if (dir !== null && (dir !== lastDir || !prevAnyWake)) {
          nextRepeatAt = now + INITIAL_REPEAT_MS;
        }
        prevA = aPressed;
        prevB = bPressed;
        prevX = xPressed;
        prevY = yPressed;
        prevStart = startPressed;
        prevAnyWake = anyActive;
        lastDir = dir;
        rafId = requestAnimationFrame(poll);
        return;
      }

      prevAnyWake = anyActive;

      if (surface === "launch") {
        if (bPressed && !prevB) {
          setInputModality("key");
          escape();
        }
        prevA = aPressed;
        prevB = bPressed;
        prevX = xPressed;
        prevY = yPressed;
        prevStart = startPressed;
        lastDir = null;
        rafId = requestAnimationFrame(poll);
        return;
      }

      // Overlay surfaces: modal / casaos / switcher / control_center
      if (
        surface === "modal" ||
        surface === "casaos" ||
        surface === "switcher" ||
        surface === "control_center"
      ) {
        const overlay =
          surface === "casaos"
            ? (casaosOverlayRef?.current ?? overlayRef?.current ?? null)
            : (overlayRef?.current ?? null);

        if (bPressed && !prevB) {
          setInputModality("key");
          if (surface === "casaos" && closeCasaos) {
            closeCasaos();
          } else {
            escape();
          }
        } else if (
          surface === "control_center" &&
          startPressed &&
          !prevStart
        ) {
          setInputModality("key");
          escape();
        } else if (aPressed && !prevA) {
          setInputModality("key");
          if (overlay) {
            const activeEl = document.activeElement as HTMLElement | null;
            if (activeEl && overlay.contains(activeEl)) {
              activeEl.click();
            } else {
              const items = getOverlayNavItems(overlay);
              if (items.length > 0) {
                items[0].focus();
                items[0].click();
              }
            }
          }
        }

        if (dir) {
          setInputModality("key");
          if (dir !== lastDir) {
            moveOverlayFocus(overlay, dir);
            lastDir = dir;
            nextRepeatAt = now + INITIAL_REPEAT_MS;
          } else if (now >= nextRepeatAt) {
            moveOverlayFocus(overlay, dir);
            nextRepeatAt = now + REPEAT_INTERVAL_MS;
          }
        } else {
          lastDir = null;
        }

        prevA = aPressed;
        prevB = bPressed;
        prevX = xPressed;
        prevY = yPressed;
        prevStart = startPressed;
        rafId = requestAnimationFrame(poll);
        return;
      }

      // Main Launcher surface
      if (bPressed && !prevB) {
        setInputModality("key");
        escape();
      }
      if (aPressed && !prevA) {
        setInputModality("key");
        activateLauncherZone();
      }
      if (xPressed && !prevX) {
        setInputModality("key");
        openSearch();
      }
      if (yPressed && !prevY) {
        setInputModality("key");
        openAdd();
      }
      if (startPressed && !prevStart) {
        setInputModality("key");
        openControlCenter();
      }

      if (dir) {
        setInputModality("key");
        if (dir !== lastDir) {
          moveLauncherFocus(dir);
          lastDir = dir;
          nextRepeatAt = now + INITIAL_REPEAT_MS;
        } else if (now >= nextRepeatAt) {
          moveLauncherFocus(dir);
          nextRepeatAt = now + REPEAT_INTERVAL_MS;
        }
      } else {
        lastDir = null;
      }

      prevA = aPressed;
      prevB = bPressed;
      prevX = xPressed;
      prevY = yPressed;
      prevStart = startPressed;

      rafId = requestAnimationFrame(poll);
    };

    const startIfConnected = () => {
      const pad = getActiveGamepad();
      if (pad) {
        setGamepadName(pad.id);
        if (rafId === null) {
          rafId = requestAnimationFrame(poll);
        }
      } else {
        setGamepadName(null);
      }
    };

    const onConnected = (e: GamepadEvent) => {
      setGamepadName(e.gamepad?.id ?? null);
      if (rafId === null) {
        rafId = requestAnimationFrame(poll);
      }
    };

    const onDisconnected = () => {
      const remaining = getActiveGamepad();
      if (!remaining) {
        setGamepadName(null);
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      }
    };

    window.addEventListener("gamepadconnected", onConnected);
    window.addEventListener("gamepaddisconnected", onDisconnected);
    startIfConnected();

    return () => {
      window.removeEventListener("gamepadconnected", onConnected);
      window.removeEventListener("gamepaddisconnected", onDisconnected);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return { gamepadConnected: Boolean(gamepadName), gamepadName };
}
