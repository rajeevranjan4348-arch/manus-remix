/**
 * Scoped runtime enhancer strictly targeting `form .form` containers:
 * 1. Triggers a shake error animation when submission fails due to empty fields.
 * 2. Injects a custom-styled "Remember me" checkbox with smooth label transition
 *    immediately above the submit button inside `form .form`.
 *
 * Strictly ignores every other form and UI element in the application.
 */

const REMEMBER_ME_STORAGE_PREFIX = 'deku_form_remember_me:';
const SHAKE_CLASS = 'manus-form-error-shake';
const SHAKE_FALLBACK_MS = 480;

const EDITABLE_FIELD_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="file"]), textarea, select';

const SUBMIT_CONTROL_SELECTOR =
  'button[type="submit"], button:not([type]), input[type="submit"], .submit';

let enhancerInitialized = false;
const shakeTimers = new WeakMap<HTMLElement, number>();

function isEditableField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  return Boolean(el && el.matches(EDITABLE_FIELD_SELECTOR));
}

function getEmptyFields(container: HTMLElement): Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement> {
  const fields = Array.from(container.querySelectorAll(EDITABLE_FIELD_SELECTOR)).filter(
    (field): field is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
      isEditableField(field) && !field.disabled && !('readOnly' in field && field.readOnly),
  );
  if (fields.length === 0) return [];

  const requiredEmpty = fields.filter((field) => field.required && !String(field.value || '').trim());
  if (requiredEmpty.length > 0) return requiredEmpty;

  const anyEmpty = fields.filter((field) => !String(field.value || '').trim());
  return anyEmpty;
}

export function triggerFormContainerShake(
  container: HTMLElement,
  emptyFields: Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement> = [],
): void {
  const existingTimer = shakeTimers.get(container);
  if (typeof existingTimer === 'number') {
    window.clearTimeout(existingTimer);
  }

  for (const field of emptyFields) {
    field.setAttribute('data-form-field-empty', 'true');
    field.setAttribute('aria-invalid', 'true');
  }

  container.classList.remove(SHAKE_CLASS);
  container.setAttribute('data-form-error', 'true');
  // Force reflow so consecutive invalid submissions replay the shake animation reliably.
  void container.offsetWidth;
  container.classList.add(SHAKE_CLASS);

  const clearShakeClass = () => {
    container.classList.remove(SHAKE_CLASS);
    shakeTimers.delete(container);
  };

  container.addEventListener('animationend', clearShakeClass, { once: true });
  const timerId = window.setTimeout(clearShakeClass, SHAKE_FALLBACK_MS);
  shakeTimers.set(container, timerId);
}

function resolveRememberMeKey(formEl: HTMLFormElement, container: HTMLElement): string {
  const id = formEl.id || formEl.getAttribute('name') || container.id || 'default';
  return `${REMEMBER_ME_STORAGE_PREFIX}${id}`;
}

function createRememberMeElement(storageKey: string): HTMLLabelElement {
  const label = document.createElement('label');
  label.className = 'manus-remember-me';
  label.setAttribute('data-deku-remember-me', 'true');

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.name = 'rememberMe';
  checkbox.className = 'manus-remember-me__input';

  try {
    if (window.localStorage.getItem(storageKey) === 'true') {
      checkbox.checked = true;
    }
  } catch {
    // Ignore restricted storage environments.
  }

  checkbox.addEventListener('change', () => {
    try {
      window.localStorage.setItem(storageKey, checkbox.checked ? 'true' : 'false');
    } catch {
      // Ignore restricted storage environments.
    }
  });

  const box = document.createElement('span');
  box.className = 'manus-remember-me__box';
  box.setAttribute('aria-hidden', 'true');

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'manus-remember-me__check');
  svg.setAttribute('viewBox', '0 0 12 10');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', 'M1.5 5.25L4.5 8.25L10.5 1.75');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');

  svg.appendChild(path);
  box.appendChild(svg);

  const text = document.createElement('span');
  text.className = 'manus-remember-me__label';
  text.textContent = 'Remember me';

  label.appendChild(checkbox);
  label.appendChild(box);
  label.appendChild(text);

  return label;
}

export function ensureRememberMeCheckbox(container: HTMLElement): void {
  const parentForm = container.closest('form');
  if (!parentForm) return;
  if (container.querySelector('[data-deku-remember-me="true"]')) return;

  const existingRememberCheckbox = container.querySelector(
    'input[type="checkbox"][name*="remember" i], input[type="checkbox"][id*="remember" i]',
  );
  if (existingRememberCheckbox) return;

  const submitControl = container.querySelector(SUBMIT_CONTROL_SELECTOR);
  const rememberMeEl = createRememberMeElement(resolveRememberMeKey(parentForm, container));

  if (submitControl && submitControl.parentNode) {
    submitControl.parentNode.insertBefore(rememberMeEl, submitControl);
  } else {
    container.appendChild(rememberMeEl);
  }
}

export function ensureSubmitButtonArrow(container: HTMLElement): void {
  const submitControl = container.querySelector<HTMLElement>(SUBMIT_CONTROL_SELECTOR);
  if (!submitControl || submitControl instanceof HTMLInputElement) return;
  if (submitControl.querySelector('[data-deku-submit-arrow="true"], svg')) return;

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'manus-submit-arrow');
  svg.setAttribute('data-deku-submit-arrow', 'true');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', 'M3.5 8h9m0 0-3.25-3.25M12.5 8l-3.25 3.25');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.75');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');

  svg.appendChild(path);
  submitControl.appendChild(svg);
}

function enhanceFormContainer(container: HTMLElement): void {
  ensureRememberMeCheckbox(container);
  ensureSubmitButtonArrow(container);
}

function enhanceAllMatchingFormContainers(root: ParentNode = document): void {
  const containers = root.querySelectorAll<HTMLElement>('form .form');
  containers.forEach((container) => {
    enhanceFormContainer(container);
  });
}

export function initFormContainerEnhancer(): void {
  if (enhancerInitialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  enhancerInitialized = true;

  // Capture native HTML5 invalid events (e.g. required empty fields) inside `form .form`.
  document.addEventListener(
    'invalid',
    (event) => {
      const target = event.target as Element | null;
      if (!isEditableField(target)) return;
      const container = target.closest<HTMLElement>('form .form');
      if (!container) return;

      const emptyFields = getEmptyFields(container);
      if (emptyFields.length > 0 || !String(target.value || '').trim()) {
        triggerFormContainerShake(container, emptyFields.length > 0 ? emptyFields : [target]);
      }
    },
    true,
  );

  // Guard form submissions when editable fields inside `form .form` are empty.
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const container = form.querySelector<HTMLElement>('.form');
      if (!container) return;

      const emptyFields = getEmptyFields(container);
      if (emptyFields.length > 0) {
        event.preventDefault();
        triggerFormContainerShake(container, emptyFields);
        emptyFields[0]?.focus();
      } else {
        container.removeAttribute('data-form-error');
      }
    },
    true,
  );

  // Clear field error indicators as soon as the user enters content.
  const handleFieldUpdate = (event: Event) => {
    const target = event.target as Element | null;
    if (!isEditableField(target)) return;
    const container = target.closest<HTMLElement>('form .form');
    if (!container) return;

    if (String(target.value || '').trim()) {
      target.removeAttribute('data-form-field-empty');
      target.removeAttribute('aria-invalid');
    }
    if (!container.querySelector('[data-form-field-empty="true"]')) {
      container.removeAttribute('data-form-error');
    }
  };

  document.addEventListener('input', handleFieldUpdate, true);
  document.addEventListener('change', handleFieldUpdate, true);

  const runInitialScan = () => enhanceAllMatchingFormContainers(document);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runInitialScan, { once: true });
  } else {
    runInitialScan();
  }

  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of Array.from(mutation.addedNodes)) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.matches('form .form')) {
            enhanceFormContainer(node);
          } else if (node.querySelector('form .form')) {
            enhanceAllMatchingFormContainers(node);
          }
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
}
