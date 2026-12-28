import { Component, inject } from '@angular/core';
import { Updates } from '../core/updates';
import { Dialog } from '../ui/dialog';

@Component({
  selector: 'nx-update-request',
  imports: [Dialog],
  template: `
    <nx-dialog label="Hay que actualizar Nexus" (closed)="updates.dismiss()">
      <h2>Hay que actualizar Nexus</h2>
      <p class="muted">Se perderá lo que has escrito.</p>
      <div class="actions">
        <button class="button" type="button" (click)="updates.dismiss()">Cancelar</button>
        <button class="button primary grow" type="button" (click)="updates.updateNow()">
          Actualizar
        </button>
      </div>
    </nx-dialog>
  `,
})
export class UpdateRequest {
  protected readonly updates = inject(Updates);
}
