import { Component, computed, input } from '@angular/core';
import { CopyButton } from '../ui/copy-button';
import { Icon } from '../ui/icon';
import { codeFacts, writeCodePdf } from './code-pdf';
import { groupsOf, writtenCode } from './recovery-code';

@Component({
  selector: 'nx-code-card',
  imports: [CopyButton, Icon],
  template: `
    <ol class="card code-groups mono" aria-label="Código de recuperación">
      @for (group of groups(); track $index) {
        <li>{{ group }}</li>
      }
    </ol>
    <div class="actions code-actions">
      <a class="button" download="nexus-codigo-de-recuperacion.pdf" [href]="pdf()">
        <nx-icon name="export" [size]="18" />
        Descargar PDF
      </a>
      <nx-copy-button [text]="written()" />
      @if (printable()) {
        <button class="button wide-only" type="button" (click)="print()">
          <nx-icon name="file" [size]="18" />
          Imprimir
        </button>
      }
    </div>
    <section class="code-sheet" aria-hidden="true">
      <strong>Nexus</strong>
      <h2>Código de recuperación</h2>
      <ol class="code-groups mono">
        @for (group of groups(); track $index) {
          <li>{{ group }}</li>
        }
      </ol>
      <dl>
        @for (fact of facts; track fact.label) {
          <dt>{{ fact.label }}</dt>
          <dd>{{ fact.value }}</dd>
        }
      </dl>
    </section>
  `,
})
export class CodeCard {
  readonly code = input.required<string>();
  readonly printable = input(false);
  private readonly createdAt = new Date();
  protected readonly facts = codeFacts(location.host, this.createdAt);
  protected readonly groups = computed(() => groupsOf(this.code()));
  protected readonly written = computed(() => writtenCode(this.code()));
  protected readonly pdf = computed(
    () =>
      `data:application/pdf;base64,${btoa(writeCodePdf(this.code(), location.host, this.createdAt))}`,
  );

  protected print() {
    window.print();
  }
}
