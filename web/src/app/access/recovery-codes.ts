import { Component, computed, input } from '@angular/core';
import { CopyButton } from '../ui/copy-button';
import { Icon } from '../ui/icon';

@Component({
  selector: 'nx-recovery-codes',
  imports: [CopyButton, Icon],
  template: `
    <div class="stack">
      <ul class="card codes mono" aria-label="Códigos de recuperación">
        @for (code of codes(); track code) {
          <li>{{ code }}</li>
        }
      </ul>
      <div class="halves">
        <nx-copy-button [text]="text()" />
        <a class="button" download="nexus-codigos.txt" [href]="file()">
          <nx-icon name="download" [size]="18" />
          Descargar
        </a>
      </div>
    </div>
  `,
})
export class RecoveryCodes {
  readonly codes = input.required<string[]>();
  protected readonly text = computed(() => this.codes().join('\n'));
  protected readonly file = computed(
    () => `data:text/plain;charset=utf-8,${encodeURIComponent(this.text())}`,
  );
}
