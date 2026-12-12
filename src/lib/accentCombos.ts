/** Accent colour presets for primary buttons, focus rings, and sidebar primary. */
export type AccentComboId =
  | 'mono'
  | 'ocean'
  | 'violet'
  | 'emerald'
  | 'sunset'
  | 'rose'
  | 'bark'
  | 'bark-ember'
  | 'bark-night';

export interface AccentCombo {
  id: AccentComboId;
  label: string;
  primary: string;
  ring: string;
  primaryForeground: string;
  buttonHex: string;
  swatches: string[];
}

export const ACCENT_COMBOS: AccentCombo[] = [
  { id: 'mono', label: 'Pure Black', primary: '0 0% 0%', ring: '0 0% 0%', primaryForeground: '0 0% 100%', buttonHex: '#000000', swatches: ['#000000', '#777777'] },
  { id: 'ocean', label: 'Rich Black', primary: '0 0% 6.7%', ring: '0 0% 6.7%', primaryForeground: '0 0% 100%', buttonHex: '#111111', swatches: ['#111111', '#777777'] },
  { id: 'violet', label: 'Dark Gray', primary: '0 0% 20%', ring: '0 0% 20%', primaryForeground: '0 0% 100%', buttonHex: '#333333', swatches: ['#333333', '#AAAAAA'] },
  { id: 'emerald', label: 'Graphite', primary: '0 0% 9%', ring: '0 0% 9%', primaryForeground: '0 0% 100%', buttonHex: '#171717', swatches: ['#171717', '#777777'] },
  { id: 'sunset', label: 'Medium Gray', primary: '0 0% 46.7%', ring: '0 0% 46.7%', primaryForeground: '0 0% 100%', buttonHex: '#777777', swatches: ['#777777', '#E0E0E0'] },
  { id: 'rose', label: 'High Contrast', primary: '0 0% 0%', ring: '0 0% 0%', primaryForeground: '0 0% 100%', buttonHex: '#000000', swatches: ['#000000', '#FFFFFF'] },
  // Extreme Bark — deep wood-bark browns for primary buttons and focus rings
  { id: 'bark', label: 'Extreme Bark', primary: '24 58% 18%', ring: '24 55% 28%', primaryForeground: '36 45% 94%', buttonHex: '#4A2A14', swatches: ['#4A2A14', '#C4A574'] },
  { id: 'bark-ember', label: 'Bark Ember', primary: '22 72% 28%', ring: '20 80% 40%', primaryForeground: '36 50% 96%', buttonHex: '#7A3E16', swatches: ['#7A3E16', '#E8B86D'] },
  { id: 'bark-night', label: 'Bark Night', primary: '25 40% 10%', ring: '24 45% 22%', primaryForeground: '36 35% 92%', buttonHex: '#24150C', swatches: ['#24150C', '#8B6914'] },
];

export const ACCENT_STORAGE_KEY = 'manus_accent_combo_mono';

export function getStoredAccentComboId(): AccentComboId {
  try {
    const id = localStorage.getItem(ACCENT_STORAGE_KEY);
    if (id && ACCENT_COMBOS.some((c) => c.id === id)) return id as AccentComboId;
  } catch {}
  return 'mono';
}

/** Apply accent tokens to documentElement. Safe to call before React mount. */
export function applyAccentComboToDocument(id: string): AccentComboId {
  const combo = ACCENT_COMBOS.find((item) => item.id === id) || ACCENT_COMBOS[0];
  const root = document.documentElement;
  if (combo.id === 'mono') {
    root.style.removeProperty('--primary');
    root.style.removeProperty('--ring');
    root.style.removeProperty('--sidebar-primary');
    root.style.removeProperty('--primary-foreground');
    root.style.removeProperty('--Button-primary-black');
    root.style.removeProperty('--sidebar-primary-foreground');
    root.removeAttribute('data-accent');
  } else {
    root.style.setProperty('--primary', combo.primary);
    root.style.setProperty('--ring', combo.ring);
    root.style.setProperty('--sidebar-primary', combo.primary);
    root.style.setProperty('--primary-foreground', combo.primaryForeground);
    root.style.setProperty('--sidebar-primary-foreground', combo.primaryForeground);
    root.style.setProperty('--Button-primary-black', combo.buttonHex);
    root.setAttribute('data-accent', combo.id);
  }
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, combo.id);
  } catch {}
  return combo.id;
}

export function restoreAccentComboFromStorage(): void {
  if (typeof document === 'undefined') return;
  applyAccentComboToDocument(getStoredAccentComboId());
}
