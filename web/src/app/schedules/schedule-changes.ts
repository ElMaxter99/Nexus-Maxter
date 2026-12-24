import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ScheduleChanges {
  /** Grows when a schedule changes from outside the page that lists them. */
  readonly count = signal(0);

  notify() {
    this.count.update((count) => count + 1);
  }
}
