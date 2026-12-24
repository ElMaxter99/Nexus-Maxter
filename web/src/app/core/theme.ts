import { Injectable, signal } from '@angular/core';

export type Theme = 'light' | 'dark' | 'system';

export const themes: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Oscuro' },
  { value: 'system', label: 'Sistema' },
];

const KEY = 'nexus.theme';

@Injectable({ providedIn: 'root' })
export class ThemeStore {
  private readonly state = signal<Theme>(stored());
  readonly current = this.state.asReadonly();

  constructor() {
    this.apply(this.state());
  }

  choose(theme: Theme) {
    this.state.set(theme);
    this.apply(theme);
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      return;
    }
  }

  private apply(theme: Theme) {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset['theme'];
    else root.dataset['theme'] = theme;
  }
}

function stored(): Theme {
  try {
    const theme = localStorage.getItem(KEY);
    return theme === 'light' || theme === 'dark' ? theme : 'system';
  } catch {
    return 'system';
  }
}
