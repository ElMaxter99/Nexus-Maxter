import { Component, computed, input } from '@angular/core';
import { CopyButton } from '../ui/copy-button';
import { Icon } from '../ui/icon';
import { type Publication, packageUrl } from './publication';

@Component({
  selector: 'nx-publisher',
  imports: [CopyButton, Icon],
  host: { class: 'column' },
  template: `
    <h2>Publicador en npm</h2>
    <ul class="list publisher">
      @for (field of fields(); track field.label) {
        <li>
          <span class="lines">
            <span class="label-sub">{{ field.label }}</span>
            <span class="mono">{{ field.value }}</span>
          </span>
          <nx-copy-button
            [compact]="true"
            [label]="'Copiar ' + field.label.toLowerCase()"
            [text]="field.value"
          />
        </li>
      }
    </ul>
    <a class="button" [class.primary]="primary()" [href]="settingsUrl()" target="_blank" rel="noopener">
      <nx-icon name="external" [size]="18" />
      Configurar en npm
    </a>
  `,
})
export class Publisher {
  readonly publication = input.required<Publication>();
  readonly primary = input(false);
  protected readonly fields = computed(() => {
    const { repository, workflow, command } = this.publication();
    const [owner = '', name = ''] = repository.split('/');
    return [
      { label: 'Organización', value: owner },
      { label: 'Repositorio', value: name },
      { label: 'Workflow', value: workflow },
      { label: 'Acción permitida', value: command },
    ];
  });
  protected readonly settingsUrl = computed(
    () => `${packageUrl(this.publication().packageName)}/access`,
  );
}
