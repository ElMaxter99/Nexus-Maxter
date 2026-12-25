import { Component, computed, inject, input, output, signal } from '@angular/core';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { displayName, plural } from '../core/text';
import { Toasts } from '../core/toasts';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { Progress } from '../ui/progress';
import type { BulkAction } from './bulk-actions';
import type { UserSummary } from './user-details';

type Status = 'todo' | 'run' | 'ok' | 'bad';

@Component({
  selector: 'nx-bulk-dialog',
  imports: [Dialog, Icon, Progress],
  template: `
    <nx-dialog [label]="heading()" (closed)="dismiss()">
      <h2>{{ heading() }}</h2>
      @if (statuses(); as current) {
        <nx-progress
          [label]="action().title(who())"
          [status]="running() ? action().running : 'Terminado'"
          [done]="settled()"
          [total]="users().length"
        />
        <ul class="list">
          @for (user of users(); track user.id) {
            <li class="row brief">
              <span class="lines label-main">{{ displayName(user.username) }}</span>
              @switch (current[user.id]) {
                @case ('run') {
                  <span class="user-outcome">
                    <nx-icon name="spinner" [size]="16" [weight]="2.25" />
                    {{ action().running }}
                  </span>
                }
                @case ('ok') {
                  <span class="user-outcome ok">
                    <nx-icon name="check" [size]="16" [weight]="2.25" />
                    {{ action().done }}
                  </span>
                }
                @case ('bad') {
                  <span class="user-outcome bad">
                    <nx-icon name="close" [size]="16" [weight]="2.25" />
                    No se ha podido
                  </span>
                }
              }
            </li>
          }
        </ul>
        @if (!running()) {
          <div class="actions">
            <button class="button" type="button" (click)="dismiss()">Cerrar</button>
            <button class="button primary grow" type="button" (click)="start()">
              <nx-icon name="retry" [size]="18" />
              Reintentar
            </button>
          </div>
        }
      } @else {
        <ul class="list">
          @for (user of users(); track user.id) {
            <li class="row brief">
              <span class="lines label-main">{{ displayName(user.username) }}</span>
              <span class="muted">{{ action().detail(user) }}</span>
            </li>
          }
        </ul>
        <div class="actions">
          <button class="button" type="button" (click)="dismiss()">Cancelar</button>
          <button
            class="button grow"
            type="button"
            [class]="action().danger ? 'danger' : 'primary'"
            (click)="start()"
          >
            {{ action().confirm }}
          </button>
        </div>
      }
    </nx-dialog>
  `,
})
export class BulkDialog {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  protected readonly displayName = displayName;

  readonly action = input.required<BulkAction>();
  readonly users = input.required<UserSummary[]>();
  readonly dismissed = output<void>();
  readonly finished = output<void>();

  protected readonly statuses = signal<Record<string, Status> | undefined>(undefined);
  protected readonly running = signal(false);
  protected readonly settled = computed(
    () => Object.values(this.statuses() ?? {}).filter((s) => s === 'ok' || s === 'bad').length,
  );
  protected readonly who = computed(() => {
    const [first, ...others] = this.users();
    return first && others.length === 0
      ? displayName(first.username)
      : plural(this.users().length, 'usuario', 'usuarios');
  });
  protected readonly heading = computed(() =>
    this.statuses() ? this.action().title(this.who()) : this.action().question(this.who()),
  );
  private total = 0;

  protected async start() {
    const queue = this.users().filter(({ id }) => this.statuses()?.[id] !== 'ok');
    this.running.set(true);
    for (const { id } of queue) this.mark(id, 'todo');
    for (const [index, user] of queue.entries()) {
      this.mark(user.id, 'run');
      try {
        const done = await this.confirmation.guard(() => this.action().run(this.api, user));
        if (done === cancelled) return this.stop(queue.slice(index));
        this.total += done;
        this.mark(user.id, 'ok');
      } catch {
        this.mark(user.id, 'bad');
      }
    }
    this.running.set(false);
    if (Object.values(this.statuses() ?? {}).includes('bad')) return;
    this.toasts.show(this.action().outcome(this.total));
    this.finished.emit();
  }

  protected dismiss() {
    if (this.running()) return;
    if (this.statuses()) this.finished.emit();
    else this.dismissed.emit();
  }

  private stop(pending: UserSummary[]) {
    this.running.set(false);
    if (pending.length === this.users().length) this.statuses.set(undefined);
    else for (const { id } of pending) this.mark(id, 'bad');
  }

  private mark(id: string, status: Status) {
    this.statuses.update((statuses) => ({ ...statuses, [id]: status }));
  }
}
