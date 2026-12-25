import { computed, Injectable, signal } from '@angular/core';

export type ConnectionStatus = 'online' | 'offline' | 'unresponsive' | 'updating' | 'updated';
type Reader = { load: () => Promise<void>; failed: () => boolean };

const UPDATED_FOR = 3_000;

/** Whether Nexus answers and, when it does not, since when the data on screen is. */
@Injectable({ providedIn: 'root' })
export class Connection {
  private readonly state = signal<ConnectionStatus>('online');
  private readonly shownFrom = signal<Date | undefined>(undefined);
  private readonly doubts = signal(0);
  private readonly readers = new Set<Reader>();
  private lastAnswer?: Date;
  private timer?: ReturnType<typeof setTimeout>;

  readonly status = this.state.asReadonly();
  readonly dataFrom = this.shownFrom.asReadonly();
  readonly doubted = this.doubts.asReadonly();
  readonly away = computed(() => ['offline', 'unresponsive'].includes(this.state()));
  readonly limited = computed(() => this.away() || this.state() === 'updating');

  register(reader: Reader) {
    this.readers.add(reader);
    return () => this.readers.delete(reader);
  }

  answered() {
    this.lastAnswer = new Date();
  }

  doubt() {
    this.doubts.update((count) => count + 1);
  }

  lose() {
    const wasAway = this.away();
    clearTimeout(this.timer);
    this.state.set(navigator.onLine ? 'unresponsive' : 'offline');
    if (wasAway) return;
    this.shownFrom.set(this.lastAnswer);
    for (const reader of this.readers) if (reader.failed()) void reader.load();
  }

  reach() {
    clearTimeout(this.timer);
    this.state.set('online');
  }

  async restore() {
    this.state.set('updating');
    await Promise.all([...this.readers].map(({ load }) => load()));
    if (this.state() !== 'updating') return;
    this.state.set('updated');
    this.timer = setTimeout(() => this.reach(), UPDATED_FOR);
  }

  showCopy(savedAt: Date) {
    this.shownFrom.update((current) => (current && current < savedAt ? current : savedAt));
  }

  leavePage() {
    this.shownFrom.set(undefined);
  }
}
