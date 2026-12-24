import { Injectable, signal } from '@angular/core';

const VISIBLE_FOR = 6_000;

export type Toast = { text: string; kind: 'ok' | 'bad' };

@Injectable({ providedIn: 'root' })
export class Toasts {
  private readonly state = signal<Toast | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  readonly current = this.state.asReadonly();

  show(text: string, kind: Toast['kind'] = 'ok') {
    clearTimeout(this.timer);
    this.state.set({ text, kind });
    this.timer = setTimeout(() => this.close(), VISIBLE_FOR);
  }

  close() {
    clearTimeout(this.timer);
    this.state.set(null);
  }
}
