import { Component, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { problemText } from '../core/text';
import type { EnvironmentName } from '../projects/project-details';
import { Page } from '../shell/page';
import { EnvironmentTag } from '../ui/environment-tag';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { SubmitButton } from '../ui/submit-button';
import { connectPath, type Link } from './link';

type Place = {
  componentId: string;
  component: string;
  project: string;
  environment: EnvironmentName;
  server: string | null;
};

const keyOf = ({ componentId, environment }: Place) => `${componentId}/${environment}`;

/** Where the camera of the phone leads, without knowing what the server is for. */
@Component({
  imports: [EnvironmentTag, LoadError, Page, RouterLink, SubmitButton],
  template: `
    <nx-page [heading]="heading()" close="/projects">
      @if (page.value(); as current) {
        <form class="column connect" (submit)="$event.preventDefault(); go()">
          <fieldset class="list choices" [attr.aria-label]="heading()">
            @for (place of current.places; track key(place)) {
              <label>
                <input type="radio" name="place" [checked]="chosen() === place" (change)="chosen.set(place)" />
                <strong class="lines">{{ place.project }} · {{ place.component }}</strong>
                <nx-environment-tag [name]="place.environment" />
                <span class="muted">{{ place.server ?? 'Sin servidor' }}</span>
              </label>
            }
          </fieldset>
          <div class="connect-actions">
            <button nxSubmit [disabled]="!chosen()">Continuar</button>
            <a class="button" routerLink="/projects">Cancelar</a>
          </div>
        </form>
      } @else if (page.failure()) {
        <nx-load-error [text]="problemText(page.failure())" (retry)="page.load()" />
      } @else {
        <div class="column connect" role="status" aria-label="Cargando">
          <span class="skeleton half-block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class ChoosePage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly id = input.required<string>();
  protected readonly key = keyOf;
  protected readonly problemText = problemText;
  protected readonly chosen = signal<Place | undefined>(undefined);
  protected readonly page = createLoader(async () => {
    const [link, places] = await Promise.all([
      this.api.get<Link>(`/links/${this.id()}`),
      this.api.get<Place[]>('/links/places'),
    ]);
    return { link, places };
  });
  protected readonly heading = computed(() => {
    const name = this.page.value()?.link.machine?.name;
    return name ? `Conectar ${name} con` : 'Conectar servidor';
  });

  protected go() {
    const place = this.chosen();
    const { fragment } = this.route.snapshot;
    if (!place) return;
    void this.router.navigate([connectPath(place.componentId)], {
      queryParams: { environment: place.environment, link: this.id() },
      ...(fragment && { fragment }),
      replaceUrl: true,
    });
  }
}
