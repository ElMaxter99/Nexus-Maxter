import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { actionNames } from '../schedules/schedule';
import { Icon } from '../ui/icon';
import { createLoader } from '../ui/loader';
import { Toggle } from '../ui/toggle';
import { type AwaitedNexus, isPending } from '../versions/awaited';
import { type NexusRules, RULES_PATH, ruleSummary } from './rules';
import { badgeOf, momentOf, type NexusSchedule } from './schedule';

@Component({
  selector: 'nx-nexus-schedules',
  imports: [Icon, RouterLink, Toggle],
  template: `
    <section class="card nexus-schedules">
      <div class="column-head">
        <h2>Programados</h2>
        <a class="button ghost" routerLink="/nexus/schedules/new">
          <nx-icon name="plus" [size]="18" />
          Programar
        </a>
      </div>
      @if (schedules.value(); as all) {
        <ul class="rows">
          @if (awaited(); as waiting) {
            <li class="row">
              <span class="tile"><nx-icon name="clock" [size]="19" /></span>
              <span class="lines">
                <a class="label-main cover" routerLink="/nexus/new">
                  {{ waiting.deploy ? 'Crear y desplegar' : 'Crear' }} {{ waiting.version }}
                </a>
                <span class="label-sub">Al pasar la CI</span>
              </span>
            </li>
          }
          @for (schedule of all; track schedule.id) {
            <li class="row">
              <span class="tile">
                <nx-icon [name]="schedule.action === 'deploy' ? 'rocket' : 'tag'" [size]="19" />
              </span>
              <span class="lines">
                <a class="label-main cover" [routerLink]="['/nexus/schedules', schedule.id]">
                  {{ names[schedule.action] }}
                </a>
                <span class="label-sub">{{ describe(schedule) }}</span>
              </span>
              @if (schedule.status !== 'done') {
                <nx-toggle
                  bare
                  [label]="names[schedule.action] + ', ' + describe(schedule)"
                  [checked]="schedule.status === 'active'"
                  [disabled]="busy() === schedule.id"
                  (checkedChange)="turn(schedule, $event)"
                />
              }
            </li>
          }
          @if (!all.length && !awaited()) {
            <li class="row muted">
              <nx-icon name="clock" [size]="18" />
              Nada programado
            </li>
          }
          <li>
            <a class="row" routerLink="/nexus/rules">
              <span class="lines">
                <span class="label-main">Reglas</span>
                <span class="label-sub">{{ ruleSummary() }}</span>
              </span>
              <nx-icon class="chevron" name="chevron" [size]="18" />
            </a>
          </li>
        </ul>
      } @else if (schedules.failure()) {
        <div class="row">
          <span class="lines">No se han podido cargar</span>
          <button class="button" type="button" (click)="schedules.load()">Reintentar</button>
        </div>
      } @else {
        <div class="row" role="status" aria-label="Cargando">
          <span class="skeleton tile"></span>
          <span class="lines stack tight">
            <span class="skeleton text short"></span>
            <span class="skeleton text short"></span>
          </span>
        </div>
      }
    </section>
  `,
})
export class NexusSchedules {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);

  protected readonly names = actionNames;
  protected readonly busy = signal('');
  protected readonly schedules = createLoader(() =>
    this.api.get<NexusSchedule[]>('/admin/nexus/schedules'),
  );

  private readonly pending = createLoader(() =>
    this.api.get<AwaitedNexus | null>('/admin/nexus/versions/awaited'),
  );
  protected readonly awaited = computed(() => {
    const found = this.pending.value();
    return found && isPending(found) ? found : null;
  });

  private readonly rules = createLoader(() => this.api.get<NexusRules>(RULES_PATH));
  protected readonly ruleSummary = computed(() => {
    const rules = this.rules.value();
    return rules && ruleSummary(rules);
  });

  protected describe(schedule: NexusSchedule) {
    const { run } = schedule;
    const needsSomeone = run?.unfinished || run?.state === 'review' || run?.state === 'failed';
    return needsSomeone ? `${momentOf(schedule)} · ${badgeOf(run).label}` : momentOf(schedule);
  }

  protected async turn({ id }: NexusSchedule, active: boolean) {
    this.busy.set(id);
    try {
      const done = await this.confirmation.guard(() =>
        this.api.post(`/admin/nexus/schedules/${id}/${active ? 'resume' : 'pause'}`),
      );
      if (done !== cancelled) this.toasts.show(active ? 'Reanudado' : 'En pausa');
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
    } finally {
      await this.schedules.load();
      this.busy.set('');
    }
  }
}
