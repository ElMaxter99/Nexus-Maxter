import { afterNextRender, Component, type ElementRef, inject, viewChild } from '@angular/core';
import { Updates } from '../core/updates';
import { Soldier } from '../ui/soldier';

@Component({
  selector: 'nx-update-view',
  imports: [Soldier],
  template: `
    <dialog #dialog class="update-view" aria-labelledby="update-title" (cancel)="$event.preventDefault()">
      @if (updates.status() === 'failed') {
        <nx-soldier class="large" mood="failed" />
        <div class="update-text">
          <h1 id="update-title">No se ha podido actualizar</h1>
          <button type="button" class="button primary" (click)="updates.repair()">Reintentar</button>
        </div>
      } @else {
        <nx-soldier class="large" mood="working" />
        <h1 id="update-title">Actualizando Nexus</h1>
      }
    </dialog>
  `,
})
export class UpdateView {
  protected readonly updates = inject(Updates);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }
}
