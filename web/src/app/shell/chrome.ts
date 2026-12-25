import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class Chrome {
  /** On a phone, a task with its own button at the bottom takes the place of the navigation. */
  readonly focusedTask = signal(false);
  readonly choosingAccount = signal(false);
  /** The destination a page belongs to when its address does not tell. */
  readonly section = signal<string | undefined>(undefined);
}
