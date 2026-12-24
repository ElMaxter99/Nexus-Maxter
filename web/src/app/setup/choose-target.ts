import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { TargetIcon } from '../ui/target-icon';
import { Draft } from './draft';

@Component({
  selector: 'nx-choose-target',
  imports: [Icon, Page, RouterLink, TargetIcon],
  template: `
    <nx-page
      heading="Añadir componente"
      [back]="{ path: '/projects/' + draft.projectId, label: draft.project.value()?.name ?? 'Proyecto' }"
    >
      <section class="column choices">
        <h2>Tipo</h2>
        @for (choice of choices; track choice.target) {
          <a class="option" [routerLink]="choice.path" [queryParams]="choice.query">
            <nx-target-icon [target]="choice.target" />
            <span class="lines">
              <span class="label-main">{{ choice.label }}</span>
              <span class="label-sub">{{ choice.detail }}</span>
            </span>
            <nx-icon class="chevron" name="chevron" />
          </a>
        }
      </section>
    </nx-page>
  `,
})
export class ChooseTarget {
  protected readonly draft = inject(Draft);
  protected readonly choices = [
    this.wizard('server', 'Servidor con Docker', 'GitHub Actions y Raspberry Pi'),
    this.wizard('vercel', 'Web', 'Vercel'),
    this.wizard('render', 'Backend en la nube', 'Render'),
    this.wizard('mobile', 'App móvil con Capacitor', 'Android e iOS'),
    {
      target: 'npm' as const,
      label: 'Librerías',
      detail: 'npm',
      path: `/projects/${this.draft.projectId}/libraries/new`,
      query: null,
    },
  ];

  constructor() {
    this.draft.forgetReview();
  }

  private wizard<Target extends string>(target: Target, label: string, detail: string) {
    return { target, label, detail, path: this.draft.path, query: { type: target } };
  }
}
