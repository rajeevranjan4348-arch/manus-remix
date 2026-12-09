import { useEffect } from 'react';

/**
 * Universal tap feedback for every button-like control.
 *
 * The app already has per-component hover/press polish. This layer adds one
 * consistent, GPU-only confirmation animation without touching component
 * markup: a small pointer-origin burst rendered on `document.body`, plus a
 * spring release on pointer-up.
 *
 * It is intentionally delegated and stateless per render. No React state, no
 * timers tied to components, no layout reads except the tapped rect.
 */
const TAP_SELECTOR =
  'button, [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, a[href], [data-deku-tap]';
const CLICKABLE_FALLBACK = '[class*="cursor-pointer"]';
const MAX_CONCURRENT_BURSTS = 10;
const BURST_LIFETIME_MS = 520;

export function useUniversalButtonAnimations(): void {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const reducedMotion = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    let activeBursts = 0;
    let pressedControl: HTMLElement | null = null;

    const motionAllowed = () => {
      if (reducedMotion?.matches) return false;
      if (document.documentElement.dataset.perfMode === 'ultra-lite') return false;
      return true;
    };

    const resolveControl = (target: EventTarget | null): HTMLElement | null => {
      const element = target instanceof Element ? target : null;
      const control =
        (element?.closest?.(TAP_SELECTOR) as HTMLElement | null) ||
        (element?.closest?.(CLICKABLE_FALLBACK) as HTMLElement | null);
      if (!control) return null;
      if (control.getAttribute('data-deku-tap') === 'off') return null;
      if (control.hasAttribute('disabled') || control.getAttribute('aria-disabled') === 'true') return null;
      return control;
    };

    const removeBurst = (burst: HTMLElement) => {
      if (!burst.isConnected) return;
      burst.remove();
      activeBursts = Math.max(0, activeBursts - 1);
    };

    const showBurst = (control: HTMLElement, clientX: number, clientY: number) => {
      if (!motionAllowed() || activeBursts >= MAX_CONCURRENT_BURSTS) return;
      const rect = control.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const x = Number.isFinite(clientX) && clientX > 0 ? clientX : rect.left + rect.width / 2;
      const y = Number.isFinite(clientY) && clientY > 0 ? clientY : rect.top + rect.height / 2;
      const color = window.getComputedStyle(control).color || 'currentColor';
      const size = Math.max(10, Math.min(18, Math.min(rect.width, rect.height) * 0.16));

      const burst = document.createElement('span');
      burst.className = 'deku-tap-burst';
      burst.setAttribute('aria-hidden', 'true');
      burst.style.left = `${x}px`;
      burst.style.top = `${y}px`;
      burst.style.width = `${size}px`;
      burst.style.height = `${size}px`;
      burst.style.setProperty('--deku-tap-color', color);
      document.body.appendChild(burst);
      activeBursts += 1;

      burst.addEventListener('animationend', () => removeBurst(burst), { once: true });
      window.setTimeout(() => removeBurst(burst), BURST_LIFETIME_MS);
    };

    const handlePointerDown = (event: PointerEvent) => {
      // Primary button only; right-click and middle-click keep native behavior.
      if (event.button !== 0 && event.pointerType !== 'touch') return;
      const control = resolveControl(event.target);
      if (!control) return;
      showBurst(control, event.clientX, event.clientY);
      pressedControl = control;
      control.dataset.dekuPressed = 'true';
      window.setTimeout(() => {
        if (control.dataset.dekuPressed === 'true') delete control.dataset.dekuPressed;
        if (pressedControl === control) pressedControl = null;
      }, 180);
    };

    const handleClick = (event: MouseEvent) => {
      // Keyboard activation (Enter/Space) has detail === 0. Pointer taps already
      // got their burst on pointerdown, so this avoids doubling the animation.
      if (event.detail !== 0) return;
      const control = resolveControl(event.target);
      if (!control) return;
      showBurst(control, Number.NaN, Number.NaN);
    };

    const releasePressed = () => {
      if (pressedControl) {
        delete pressedControl.dataset.dekuPressed;
        pressedControl = null;
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.addEventListener('click', handleClick, { passive: true });
    document.addEventListener('pointerup', releasePressed, { passive: true });
    document.addEventListener('pointercancel', releasePressed, { passive: true });

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('click', handleClick);
      document.removeEventListener('pointerup', releasePressed);
      document.removeEventListener('pointercancel', releasePressed);
      document.querySelectorAll('.deku-tap-burst').forEach((element) => element.remove());
    };
  }, []);
}
