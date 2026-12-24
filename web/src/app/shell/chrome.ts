import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class Chrome {
  /** On a phone, a task with its own button at the bottom takes the place of the navigation. */
  readonly focusedTask = signal(false);
}
