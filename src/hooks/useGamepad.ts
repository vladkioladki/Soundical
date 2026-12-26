import { useEffect, useRef } from "react";

interface GamepadActions {
  onPrevRelease: () => void;
  onNextRelease: () => void;
  onPlayPause: () => void;
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onBack: () => void;
}

/**
 * Cross-platform DualSense / Xbox controller navigation hook using the standard Gamepad API.
 * Only schedules requestAnimationFrame while a controller is actually connected (0% idle CPU).
 */
export function useGamepad(enabled: boolean, actions: GamepadActions) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !navigator.getGamepads) {
      return;
    }

    let rafId = 0;
    let lastMoveAt = 0;
    const prevButtons: Record<number, boolean> = {};

    const hasConnectedGamepad = () => {
      try {
        return Array.from(navigator.getGamepads()).some((p) => Boolean(p?.connected));
      } catch {
        return false;
      }
    };

    const poll = (now: number) => {
      const pads = navigator.getGamepads();
      const pad = Array.from(pads).find((p) => p && p.connected);
      if (!pad) {
        rafId = 0;
        return;
      }
      const pressed = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
      const justPressed = (idx: number) => {
        const cur = pressed(idx);
        const was = Boolean(prevButtons[idx]);
        prevButtons[idx] = cur;
        return cur && !was;
      };

      // Standard mapping: Cross/A = 0, Circle/B = 1, L1 = 4, R1 = 5, D-pad L = 14, D-pad R = 15
      if (justPressed(0)) actionsRef.current.onPlayPause();
      if (justPressed(1)) actionsRef.current.onBack();
      if (justPressed(4)) actionsRef.current.onPrevTrack();
      if (justPressed(5)) actionsRef.current.onNextTrack();

      const stickX = pad.axes[0] ?? 0;
      const moveLeft = pressed(14) || stickX < -0.65;
      const moveRight = pressed(15) || stickX > 0.65;

      if ((moveLeft || moveRight) && now - lastMoveAt > 180) {
        lastMoveAt = now;
        if (moveLeft) actionsRef.current.onPrevRelease();
        else actionsRef.current.onNextRelease();
      }
      rafId = requestAnimationFrame(poll);
    };

    const startLoop = () => {
      if (!rafId && hasConnectedGamepad()) {
        rafId = requestAnimationFrame(poll);
      }
    };

    const stopLoopIfEmpty = () => {
      if (rafId && !hasConnectedGamepad()) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    window.addEventListener("gamepadconnected", startLoop);
    window.addEventListener("gamepaddisconnected", stopLoopIfEmpty);
    startLoop();

    return () => {
      window.removeEventListener("gamepadconnected", startLoop);
      window.removeEventListener("gamepaddisconnected", stopLoopIfEmpty);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [enabled]);
}
