import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { ComponentQueue } from './component-queue';
import { Draft } from './draft';
import { shortName, targetNames } from './setup';

const names = ['Repositorio', 'Plantilla', 'Entornos', 'Secretos'];

@Component({
  selector: 'nx-setup-step',
  imports: [ComponentQueue, Icon, Page, RouterLink],
  host: { '[class.narrow]': '!full()' },
  template: `
    <nx-page heading="Añadir componente" [back]="locked() ? undefined : back()" [task]="true">
      <nx-component-queue [failing]="failing()" />
      @if (total() > 1) {
        <div class="steps" [class.phone-only]="full()">
          @for (name of names.slice(0, total()); track name; let index = $index) {
            <i [class.done]="index < step()"></i>
          }
          {{ step() }} de {{ total() }}
        </div>
      }
      @if (full()) {
        <ol class="step-names wide-only">
          @for (name of names; track name; let index = $index) {
            <li [class.reached]="index < step()" [attr.aria-current]="index + 1 === step() ? 'step' : null">
              <span class="step-number">
                @if (index + 1 < step()) {
                  <nx-icon name="check" [size]="16" [weight]="2.5" />
                } @else {
                  {{ index + 1 }}
                }
              </span>
              {{ name }}
            </li>
          }
        </ol>
      }
      <ng-content />
      <ng-container ngProjectAs="[foot]">
        @if (full() && step() > 1 && !locked()) {
          <a
            class="button wide-only"
            [routerLink]="back().path"
            [queryParams]="back().query"
          >
            Atrás
          </a>
        }
        <ng-content select="[foot]" />
      </ng-container>
    </nx-page>
  `,
})
export class SetupStep {
  private readonly draft = inject(Draft);
  readonly step = input(1);
  readonly total = input(1);
  /** While something is being created there is no way back. */
  readonly locked = input(false);
  readonly failing = input(false);
  protected readonly names = names;
  protected readonly full = computed(() => this.total() === names.length);

  protected readonly back = computed(() => {
    const target = this.draft.target();
    const repository = this.draft.repository();
    const step = this.step();
    const label =
      step > 1 && this.full() && target && repository
        ? `${shortName(repository.name)} · ${targetNames[target]}`
        : (names[step - 2] ?? 'Tipo de componente');
    return {
      path: this.draft.path,
      label,
      query: step > 1 && target ? this.draft.queryFor(target, step - 1) : this.draft.listQuery(),
    };
  });
}
