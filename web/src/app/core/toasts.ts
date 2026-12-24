import { Injectable, signal } from '@angular/core';

const VISIBLE_FOR = 6_000;

export type Toast = {
  text: string;
  kind: 'ok' | 'bad';
  action?: { label: string; run: () => void } | undefined;
};

@Injectable({ providedIn: 'root' })
export class Toasts {
  private readonly state = signal<Toast | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  readonly current = this.state.asReadonly();

  show(text: string, kind: Toast['kind'] = 'ok', action?: Toast['action']) {
    clearTimeout(this.timer);
    this.state.set({ text, kind, action });
    this.timer = setTimeout(() => this.close(), VISIBLE_FOR);
  }

  close() {
    clearTimeout(this.timer);
    this.state.set(null);
  }
}
