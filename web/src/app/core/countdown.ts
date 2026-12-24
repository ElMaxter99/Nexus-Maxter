import { computed, DestroyRef, inject, signal } from '@angular/core';

export class Countdown {
  private readonly remaining = signal(0);
  private timer?: ReturnType<typeof setInterval>;

  readonly running = computed(() => this.remaining() > 0);
  readonly text = computed(() => {
    const seconds = this.remaining();
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearInterval(this.timer));
  }

  start(seconds: number) {
    clearInterval(this.timer);
    const end = Date.now() + seconds * 1000;
    const tick = () => {
      this.remaining.set(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
      if (!this.running()) clearInterval(this.timer);
    };
    tick();
    this.timer = setInterval(tick, 500);
  }
}
