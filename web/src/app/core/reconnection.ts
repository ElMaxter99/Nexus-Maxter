import { effect, Injectable, inject, signal, untracked } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';
import { Connection } from './connection';
import { SessionStore } from './session';

const FIRST_DELAY = 5_000;
const MAX_DELAY = 30_000;

/** Keeps trying to reach Nexus and brings the page up to date when it answers. */
@Injectable({ providedIn: 'root' })
export class Reconnection {
  private readonly connection = inject(Connection);
  private readonly session = inject(SessionStore);
  private readonly tries = signal(0);
  readonly trying = signal(false);

  constructor() {
    window.addEventListener('offline', () => this.connection.lose());
    window.addEventListener('online', () => void this.retry());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.retry();
    });
    inject(Router)
      .events.pipe(filter((event) => event instanceof NavigationStart))
      .subscribe(() => this.connection.leavePage());
    effect((onCleanup) => {
      if (!this.connection.away()) return untracked(() => this.tries.set(0));
      const delay = Math.min(FIRST_DELAY * 2 ** this.tries(), MAX_DELAY);
      const timer = setTimeout(async () => {
        if (!document.hidden) await this.retry();
        this.tries.update((count) => count + 1);
      }, delay);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      if (this.connection.doubted() > 0) untracked(() => void this.verify());
    });
  }

  async retry() {
    if (!this.connection.away() || this.trying()) return;
    this.trying.set(true);
    try {
      if (await this.session.check()) await this.connection.restore();
    } finally {
      this.trying.set(false);
    }
  }

  private async verify() {
    if (!this.connection.away()) await this.session.check();
  }
}
