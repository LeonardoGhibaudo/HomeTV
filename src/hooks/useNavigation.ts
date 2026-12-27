import { useEffect, useRef, useState } from "react";

export type NavDirection = "up" | "down" | "left" | "right";

interface UseNavigationOptions {
  itemCount: number;
  columns: number;
  focusedIndex: number;
  setFocusedIndex: React.Dispatch<React.SetStateAction<number>>;
  isModalOpen: boolean;
  isSplashBlocking?: boolean;
  onActivate: () => void;
  onEscape: () => void;
  onOpenAdd: () => void;
  onDeleteFocused: () => void;
  onToggleFullscreen: () => void;
}

const STICK_DEADZONE = 0.48;
const INITIAL_REPEAT_MS = 340;
const REPEAT_INTERVAL_MS = 135;

export function useNavigation({
  itemCount,
  columns,
  focusedIndex,
  setFocusedIndex,
  isModalOpen,
  isSplashBlocking = false,
  onActivate,
  onEscape,
  onOpenAdd,
  onDeleteFocused,
  onToggleFullscreen,
}: UseNavigationOptions) {
  const [gamepadName, setGamepadName] = useState<string | null>(null);

  // Keep latest callbacks in refs so keyboard & rAF listeners never need to re-bind
  const stateRef = useRef({
    itemCount,
    columns,
    focusedIndex,
    isModalOpen,
    isSplashBlocking,
    onActivate,
    onEscape,
    onOpenAdd,
    onDeleteFocused,
    onToggleFullscreen,
  });

  stateRef.current = {
    itemCount,
    columns,
    focusedIndex,
    isModalOpen,
    isSplashBlocking,
    onActivate,
    onEscape,
    onOpenAdd,
    onDeleteFocused,
    onToggleFullscreen,
  };

  const moveFocus = (direction: NavDirection) => {
    const { itemCount: count, columns: cols } = stateRef.current;
    if (count <= 0) return;

    setFocusedIndex((prev) => {
      const clamped = Math.min(Math.max(prev, 0), count - 1);
      switch (direction) {
        case "left":
          return clamped > 0 ? clamped - 1 : count - 1;
        case "right":
          return clamped < count - 1 ? clamped + 1 : 0;
        case "up": {
          const next = clamped - cols;
          return next >= 0 ? next : clamped;
        }
        case "down": {
          const next = clamped + cols;
          if (next < count) return next;
          const currentRow = Math.floor(clamped / cols);
          const lastRow = Math.floor((count - 1) / cols);
          if (currentRow < lastRow) return count - 1;
          return clamped;
        }
      }
    });
  };

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const {
        isModalOpen: modalOpen,
        isSplashBlocking: splashBlocking,
        onActivate: activate,
        onEscape: escape,
        onOpenAdd: openAdd,
        onDeleteFocused: deleteFocused,
        onToggleFullscreen: toggleFs,
      } = stateRef.current;

      // F11 fullscreen toggle remains active even during startup splash
      if (e.key === "F11") {
        e.preventDefault();
        toggleFs();
        return;
      }

      // Gate activation, direction, add, delete, and escape during pre-exit splash boot
      // so the keypress dismissing StartupSplash never accidentally launches an app.
      if (splashBlocking) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        escape();
        return;
      }

      if (modalOpen) {
        // Let native form inputs handle typing and Tab/Enter inside the modal
        return;
      }

      switch (e.key) {
        case "ArrowLeft":
          e.preventDefault();
          moveFocus("left");
          break;
        case "ArrowRight":
          e.preventDefault();
          moveFocus("right");
          break;
        case "ArrowUp":
          e.preventDefault();
          moveFocus("up");
          break;
        case "ArrowDown":
          e.preventDefault();
          moveFocus("down");
          break;
        case "Enter":
        case " ":
          e.preventDefault();
          activate();
          break;
        case "Delete":
        case "Backspace":
          e.preventDefault();
          deleteFocused();
          break;
        case "+":
        case "a":
        case "A":
          e.preventDefault();
          openAdd();
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Xbox / Standard Gamepad API polling (only active while a gamepad is connected)
  useEffect(() => {
    let rafId: number | null = null;
    let lastDir: NavDirection | null = null;
    let nextRepeatAt = 0;
    let prevA = false;
    let prevB = false;
    let prevY = false;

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

      // Left analog stick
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
        isModalOpen: modalOpen,
        isSplashBlocking: splashBlocking,
        onActivate: activate,
        onEscape: escape,
        onOpenAdd: openAdd,
      } = stateRef.current;

      const aPressed = Boolean(pad.buttons[0]?.pressed);
      const bPressed = Boolean(pad.buttons[1]?.pressed);
      const yPressed = Boolean(pad.buttons[3]?.pressed);

      if (splashBlocking) {
        prevA = aPressed;
        prevB = bPressed;
        prevY = yPressed;
        lastDir = null;
        rafId = requestAnimationFrame(poll);
        return;
      }

      // Button B (1) -> Escape / close modal
      if (bPressed && !prevB) {
        escape();
      }
      prevB = bPressed;

      if (!modalOpen) {
        // Button A (0) -> Activate focused card
        if (aPressed && !prevA) {
          activate();
        }
        prevA = aPressed;

        // Button Y (3) -> Quick open Add App modal
        if (yPressed && !prevY) {
          openAdd();
        }
        prevY = yPressed;

        // Directional navigation with repeat delay
        const dir = readDirection(pad);
        if (dir) {
          if (dir !== lastDir) {
            moveFocus(dir);
            lastDir = dir;
            nextRepeatAt = now + INITIAL_REPEAT_MS;
          } else if (now >= nextRepeatAt) {
            moveFocus(dir);
            nextRepeatAt = now + REPEAT_INTERVAL_MS;
          }
        } else {
          lastDir = null;
        }
      } else {
        prevA = aPressed;
        prevY = yPressed;
        lastDir = null;
      }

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
      setGamepadName(e.gamepad.id);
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
