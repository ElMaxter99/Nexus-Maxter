import { effect, Injectable, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { filter } from 'rxjs';
import { Api } from './api';
import { PAGE_COPY } from './page-copy';
import { Toasts } from './toasts';
import { Unfinished } from './unfinished';
import { version } from './version';

const CHECK_EVERY = 60_000;
const CHECK_AGAIN_AFTER = 10_000;
const LONG_AWAY = 60 * 60_000;
const LONGEST_WAIT = 10_000;
const SHOWN_FOR = 1_000;
const REPEATED_WITHIN = 60_000;
const RELOADED = 'nexus.reloaded-at';
const REPAIRED = 'nexus.repaired-at';
const REQUIRED = 'nexus.required-from';

const wait = (time: number) => new Promise<void>((resolve) => setTimeout(resolve, time));

/** Brings the page to the latest Nexus by itself, as soon as nothing would be lost. */
@Injectable({ providedIn: 'root' })
export class Updates {
  private readonly worker = inject(SwUpdate);
  private readonly page = inject(PAGE_COPY);
  private readonly unfinished = inject(Unfinished);
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly state = signal<'idle' | 'asking' | 'updating' | 'failed'>('idle');
  private checkedAt = 0;
  private hiddenAt = 0;
  private leftAlone = false;
  private arriving = false;
  private due = false;
  private broken = false;
  private leaving = false;

  readonly status = this.state.asReadonly();

  constructor() {
    this.finishRequired();
    effect(() => {
      if (this.api.outdated()) untracked(() => this.require());
    });
    if (!this.worker.isEnabled && this.page.stored) return;
    this.worker.versionUpdates.subscribe(({ type }) => {
      if (type === 'VERSION_DETECTED' && this.arriving && !this.waits()) this.cover();
      if (type === 'VERSION_READY') void this.settle();
    });
    this.worker.unrecoverable.subscribe(() => {
      this.broken = true;
      void this.settle();
    });
    inject(Router)
      .events.pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => {
        this.leftAlone = false;
        if (this.due) setTimeout(() => void this.settle());
      });
    effect(() => {
      if (this.api.server().version !== version) untracked(() => void this.check());
    });
    document.addEventListener('visibilitychange', () => this.changeVisibility());
    window.addEventListener('online', () => void this.check());
    setInterval(() => void this.check(), CHECK_EVERY);
    void this.arrive();
  }

  /** What Nexus refused is given back to its page, which stays as it was. */
  dismiss() {
    this.state.set('idle');
    this.api.releaseOutdated();
  }

  async updateNow() {
    this.leaving = true;
    this.state.set('updating');
    sessionStorage.setItem(REQUIRED, version);
    try {
      await Promise.all([this.fetchCopy(), wait(SHOWN_FOR)]);
    } catch {
      this.state.set('failed');
      return;
    }
    sessionStorage.setItem(RELOADED, `${Date.now()}`);
    this.page.reload();
  }

  private require() {
    if (this.state() !== 'idle' || this.leaving) return;
    if (this.unfinished.isWritten()) this.state.set('asking');
    else void this.updateNow();
  }

  private finishRequired() {
    const before = sessionStorage.getItem(REQUIRED);
    if (!before) return;
    sessionStorage.removeItem(REQUIRED);
    if (before === version) this.state.set('failed');
    else this.toasts.show('Actualizado. Vuelve a intentarlo');
  }

  private async fetchCopy() {
    if (!this.page.stored) return;
    const late = wait(LONGEST_WAIT).then(() => Promise.reject(new Error('Too slow')));
    const fetched = this.worker.checkForUpdate().then(() => this.worker.activateUpdate());
    await Promise.race([fetched, late]);
  }

  /** Starts over without the copy in the browser. */
  async repair() {
    this.leaving = true;
    this.state.set('updating');
    sessionStorage.setItem(REPAIRED, `${Date.now()}`);
    await this.page.erase().catch(() => undefined);
    this.page.reload();
  }

  private changeVisibility() {
    if (document.hidden) {
      this.hiddenAt = Date.now();
      return;
    }
    this.leftAlone = Date.now() - this.hiddenAt >= LONG_AWAY;
    void this.arrive();
  }

  private async arrive() {
    this.arriving = true;
    await this.check();
    this.arriving = false;
  }

  private async check() {
    if (document.hidden || this.leaving || Date.now() - this.checkedAt < CHECK_AGAIN_AFTER) return;
    this.checkedAt = Date.now();
    if (this.page.stored) await this.worker.checkForUpdate().catch(() => false);
    await this.settle();
  }

  private async settle() {
    if (this.leaving) return;
    this.due = this.waits();
    if (this.due) return this.uncover();
    if (this.broken) return this.recover();
    if (happenedJustNow(RELOADED) || !(await this.isBehind())) return this.uncover();
    this.leaving = true;
    this.state.set('updating');
    await wait(SHOWN_FOR);
    sessionStorage.setItem(RELOADED, `${Date.now()}`);
    this.page.reload();
  }

  /** Another tab may have brought the new version, and then nobody tells this one. */
  private isBehind() {
    const answer = this.page.stored ? this.worker.activateUpdate() : this.page.isOld();
    return answer.catch(() => false);
  }

  private async recover() {
    if (!navigator.onLine) return;
    if (happenedJustNow(REPAIRED)) this.state.set('failed');
    else await this.repair();
  }

  private waits() {
    return this.unfinished.any({ leftAlone: this.leftAlone });
  }

  private cover() {
    this.state.set('updating');
    setTimeout(() => this.uncover(), LONGEST_WAIT);
  }

  private uncover() {
    if (!this.leaving && this.state() === 'updating') this.state.set('idle');
  }
}

const happenedJustNow = (key: string) =>
  Date.now() - Number(sessionStorage.getItem(key) ?? 0) < REPEATED_WITHIN;
