import { computed, Injectable, signal } from '@angular/core';

const VISIBLE_FOR = 6_000;

export type Toast = {
  text: string;
  kind: 'ok' | 'bad' | 'update';
  action?: { label: string; run: () => void } | undefined;
  detail?: string | undefined;
};

@Injectable({ providedIn: 'root' })
export class Toasts {
  private readonly state = signal<Toast | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  private readonly kept = signal<Toast | null>(null);

  readonly current = computed(() => this.state() ?? this.kept());

  show(text: string, kind: Toast['kind'] = 'ok', action?: Toast['action'], detail?: string) {
    clearTimeout(this.timer);
    this.state.set({ text, kind, action, detail });
    this.timer = setTimeout(() => this.close(), VISIBLE_FOR);
  }

  /** Stays until it is attended, behind any other. */
  keep(text: string, action: NonNullable<Toast['action']>) {
    this.kept.set({ text, kind: 'update', action });
  }

  close() {
    clearTimeout(this.timer);
    this.state.set(null);
  }
}
