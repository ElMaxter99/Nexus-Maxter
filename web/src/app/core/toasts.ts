import { Injectable, signal } from '@angular/core';
import type { Account } from './accounts';

const VISIBLE_FOR = 6_000;

export type Toast = {
  text: string;
  kind: 'ok' | 'bad';
  action?: { label: string; run: () => void } | undefined;
  detail?: string | undefined;
  account?: Account;
};

@Injectable({ providedIn: 'root' })
export class Toasts {
  private readonly state = signal<Toast | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  readonly current = this.state.asReadonly();

  show(text: string, kind: Toast['kind'] = 'ok', action?: Toast['action'], detail?: string) {
    this.display({ text, kind, action, detail });
  }

  greet(text: string, account: Account) {
    this.display({ text, kind: 'ok', account });
  }

  private display(toast: Toast) {
    clearTimeout(this.timer);
    this.state.set(toast);
    this.timer = setTimeout(() => this.close(), VISIBLE_FOR);
  }

  close() {
    clearTimeout(this.timer);
    this.state.set(null);
  }
}
