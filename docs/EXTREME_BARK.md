# Extreme Bark accent + SettingsModal recovery

## Already on `main`

- `src/lib/accentCombos.ts` — presets including **Extreme Bark**, **Bark Ember**, **Bark Night**
- `src/main.tsx` — restores accent from `localStorage` before first paint

## Enable Bark without Settings UI (works today)

```js
localStorage.setItem('manus_accent_combo_mono', 'bark');
location.reload();
```

Other ids: `bark-ember`, `bark-night`, `mono`, `ocean`, `violet`, `emerald`, `sunset`, `rose`.

## CRITICAL: restore SettingsModal.tsx

A bad automated push replaced `SettingsModal.tsx` on `main` with a placeholder. Restore and wire accents:

```bash
git fetch origin
git checkout main
git pull

# Restore last good SettingsModal body
git show 8a02be3782648d80cc0d7ac5ad486558a154e25e:src/components/settings/SettingsModal.tsx > src/components/settings/SettingsModal.tsx

# Wire shared accent module (Extreme Bark in Settings → Accent colour)
# 1) After: import { cn } from '@/lib/utils';
#    Add: import { ACCENT_COMBOS, applyAccentComboToDocument, getStoredAccentComboId } from '@/lib/accentCombos';
# 2) Replace the local accentCombos array + applyAccentCombo function with:
#
#  const [accentCombo, setAccentCombo] = useState(() => getStoredAccentComboId());
#  const accentCombos = ACCENT_COMBOS;
#  const applyAccentCombo = (id: string) => {
#    setAccentCombo(applyAccentComboToDocument(id));
#  };

git add src/components/settings/SettingsModal.tsx
git commit -m "fix: restore SettingsModal and wire Extreme Bark accents"
git push origin main
```

## Colours

| Id | Label | Button |
|----|-------|--------|
| bark | Extreme Bark | `#4A2A14` |
| bark-ember | Bark Ember | `#7A3E16` |
| bark-night | Bark Night | `#24150C` |

Primary buttons use `bg-primary` / `--primary` HSL tokens.
