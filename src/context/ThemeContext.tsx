import React, { createContext, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark' | 'system';

interface ThemeContextType {
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  resolvedTheme: 'light',
  setTheme: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    try {
      const stored = localStorage.getItem('theme') as Theme | null;
      if (stored === 'dark' || stored === 'light' || stored === 'system') return stored;
      
      // Also check settings
      const settingsRaw = localStorage.getItem('manus_user_settings');
      if (settingsRaw) {
        const parsed = JSON.parse(settingsRaw);
        if (parsed.theme) return parsed.theme;
      }
    } catch {}
    return 'light';
  });

  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const root = document.documentElement;

    const applyTheme = () => {
      let active: 'light' | 'dark' = 'light';
      if (theme === 'system') {
        const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        active = systemDark ? 'dark' : 'light';
      } else {
        active = theme === 'dark' ? 'dark' : 'light';
      }

      setResolvedTheme(active);

      if (active === 'dark') {
        root.classList.add('dark');
        document.body.classList.add('dark');
      } else {
        root.classList.remove('dark');
        document.body.classList.remove('dark');
      }
      root.dataset.theme = active;
      root.style.colorScheme = active;
    };

    applyTheme();

    try {
      localStorage.setItem('theme', theme);
    } catch {}

    // Listen for OS scheme change if theme is 'system'
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemChange = () => {
      if (theme === 'system') {
        applyTheme();
      }
    };

    mediaQuery.addEventListener('change', handleSystemChange);
    return () => mediaQuery.removeEventListener('change', handleSystemChange);
  }, [theme]);

  useEffect(() => {
    const handleSettingsUpdated = (event: Event) => {
      const nextTheme = (event as CustomEvent)?.detail?.theme as Theme | undefined;
      if (nextTheme === 'light' || nextTheme === 'dark' || nextTheme === 'system') {
        setThemeState((prev) => (prev === nextTheme ? prev : nextTheme));
      }
    };

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === 'theme' && event.newValue) {
        const nextTheme = event.newValue as Theme;
        if (nextTheme === 'light' || nextTheme === 'dark' || nextTheme === 'system') {
          setThemeState((prev) => (prev === nextTheme ? prev : nextTheme));
        }
      }
    };

    window.addEventListener('manus_settings_updated', handleSettingsUpdated);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('manus_settings_updated', handleSettingsUpdated);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);
    try {
      localStorage.setItem('theme', newTheme);
      // Also sync into manus_user_settings
      const raw = localStorage.getItem('manus_user_settings');
      if (raw) {
        const parsed = JSON.parse(raw);
        parsed.theme = newTheme;
        localStorage.setItem('manus_user_settings', JSON.stringify(parsed));
      }
    } catch {}
  };

  const toggleTheme = () => {
    setThemeState((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      return next;
    });
  };

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
