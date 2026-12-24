import { Component, input, output } from '@angular/core';
import { Segments } from '../ui/segments';
import { type FileProposal, type FileState, fileName } from './setup';

const labels: Record<FileState, { text: string; tone: string }> = {
  new: { text: 'Nuevo', tone: 'ok-text' },
  changed: { text: 'Cambia', tone: 'wait-text' },
  edited: { text: 'Editado a mano', tone: 'wait-text' },
  foreign: { text: 'Sin cambios', tone: 'muted' },
  unchanged: { text: 'Sin cambios', tone: 'muted' },
};

@Component({
  selector: 'nx-file-list',
  imports: [Segments],
  template: `
    <ul class="list files">
      @for (file of files(); track file.path) {
        <li>
          <div class="file">
            <span class="mono">{{ fileName(file.path) }}</span>
            <span class="file-state" [class]="labelOf(file).tone">{{ labelOf(file).text }}</span>
          </div>
          @if (file.state === 'edited' && !fixed()) {
            <nx-segments
              [label]="fileName(file.path)"
              [options]="choices"
              [value]="file.written ? 'replace' : 'keep'"
              (valueChange)="decided.emit({ path: file.path, replace: $event === 'replace' })"
              [disabled]="disabled()"
            />
          }
        </li>
      }
    </ul>
  `,
})
export class FileList {
  readonly files = input.required<FileProposal[]>();
  readonly disabled = input(false);
  readonly fixed = input(false);
  readonly decided = output<{ path: string; replace: boolean }>();
  protected readonly fileName = fileName;
  protected readonly choices = [
    { value: 'keep', label: 'Conservar' },
    { value: 'replace', label: 'Sustituir' },
  ] as const;

  protected labelOf({ state, written }: FileProposal) {
    return labels[state === 'foreign' && written ? 'changed' : state];
  }
}
