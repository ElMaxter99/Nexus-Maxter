import {
  afterNextRender,
  Component,
  type ElementRef,
  input,
  output,
  viewChild,
} from '@angular/core';

@Component({
  selector: 'nx-dialog',
  template: `
    <dialog #dialog class="dialog" [attr.aria-label]="label()" (cancel)="dismiss($event)">
      <ng-content />
    </dialog>
  `,
})
export class Dialog {
  readonly label = input.required<string>();
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected dismiss(event: Event) {
    event.preventDefault();
    this.closed.emit();
  }
}
