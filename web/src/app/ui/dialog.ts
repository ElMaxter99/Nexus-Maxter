import {
  afterNextRender,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { rememberFocus } from '../core/focus';

@Component({
  selector: 'nx-dialog',
  template: `
    <dialog #dialog class="dialog" [class.floating]="floating()" [class.filling]="filling()" [attr.aria-label]="label()" (cancel)="dismiss($event)" (click)="leave($event)">
      <ng-content />
    </dialog>
  `,
})
export class Dialog {
  readonly label = input.required<string>();
  /** On a computer it opens next to its button, and a click outside closes it. */
  readonly floating = input(false);
  /** On a phone it takes the whole screen, like a page. */
  readonly filling = input(false);
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    inject(DestroyRef).onDestroy(rememberFocus());
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected leave({ target }: Event) {
    if (this.floating() && target === this.dialog().nativeElement) this.closed.emit();
  }

  protected dismiss(event: Event) {
    event.preventDefault();
    this.closed.emit();
  }
}
