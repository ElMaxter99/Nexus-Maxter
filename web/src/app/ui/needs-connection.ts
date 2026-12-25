import { Directive, ElementRef, inject } from '@angular/core';
import { Connection } from '../core/connection';

/** An action that waits, without disappearing, until Nexus answers. */
@Directive({
  selector: '[nxNeedsConnection]',
  host: { '[attr.aria-disabled]': 'connection.limited() || null' },
})
export class NeedsConnection {
  protected readonly connection = inject(Connection);

  constructor() {
    const element: HTMLElement = inject(ElementRef).nativeElement;
    element.addEventListener(
      'click',
      (event) => {
        if (!this.connection.limited()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true },
    );
  }
}
