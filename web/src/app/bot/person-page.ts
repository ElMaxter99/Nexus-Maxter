import { Component, computed, inject, input, signal } from '@angular/core';
import { Api } from '../core/api';
import { displayName, problemText, relativeDay, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { BOT_API, BOT_PATH, createChange, type PersonSummary } from './bot';
import { Initials } from './initials';

type Person = PersonSummary & {
  accounts: string[];
  firstMessageAt: string;
  moderation: { id: string; summary: string; moderator: string | null; createdAt: string }[];
};
type Action = 'warn' | 'mute' | 'block' | 'forgive';

const durations = [
  { minutes: 60, label: '1 hora' },
  { minutes: 1440, label: '24 horas' },
  { minutes: 10080, label: '7 días' },
  { minutes: null, label: 'Hasta que lo quite' },
];

@Component({
  imports: [Badge, Dialog, Icon, Initials, LoadError, Note, Page],
  template: `
    <nx-page [heading]="person.value()?.name ?? 'Persona'" [back]="back">
      <div class="bot-page">
        @if (person.value(); as current) {
          @if (change.problem()) {
            <nx-note kind="bad">{{ problemText() }}</nx-note>
          }
          <div class="card">
            <div class="identity-row">
              <nx-initials [name]="current.name" />
              <span class="lines">
                <span class="label-main">{{ current.name }}</span>
                <span class="label-sub">{{
                  current.username ? '@' + current.username : 'Sin usuario'
                }}</span>
              </span>
              @if (current.status === 'blocked') {
                <nx-badge kind="bad">Bloqueada</nx-badge>
              } @else if (current.status === 'muted') {
                <nx-badge kind="wait">Silenciada</nx-badge>
              } @else if (current.accounts.length) {
                <nx-badge kind="ok">Conectada</nx-badge>
              } @else {
                <nx-badge kind="off" icon="minus">Sin cuenta</nx-badge>
              }
            </div>
            <dl class="facts text">
              <div>
                <dt>Cuenta de Nexus</dt>
                <dd>{{ current.accounts.join(', ') || 'Ninguna' }}</dd>
              </div>
              <div>
                <dt>Mensajes hoy</dt>
                <dd>{{ current.messagesToday }}</dd>
              </div>
              <div>
                <dt>Avisos</dt>
                <dd>{{ current.warnings }} de {{ current.maxWarnings }}</dd>
              </div>
              @if (current.mutedUntil) {
                <div>
                  <dt>Silenciada hasta</dt>
                  <dd>{{ when(current.mutedUntil) }}</dd>
                </div>
              }
              <div>
                <dt>Primer mensaje</dt>
                <dd>{{ since(current.firstMessageAt) }}</dd>
              </div>
            </dl>
          </div>
          <div class="person-actions">
            @switch (current.status) {
              @case ('blocked') {
                <button class="button whole" type="button" [disabled]="busy()" (click)="forgive()">
                  Desbloquear
                </button>
              }
              @case ('muted') {
                <button class="button whole" type="button" [disabled]="busy()" (click)="forgive()">
                  Quitar silencio
                </button>
              }
              @default {
                <button class="button" type="button" [disabled]="busy()" (click)="warn()">
                  <nx-icon [name]="change.busy() === 'warn' ? 'spinner' : 'bell'" [size]="18" />
                  Avisar
                </button>
                <button
                  class="button"
                  type="button"
                  [disabled]="busy()"
                  (click)="asking.set('mute')"
                >
                  <nx-icon name="mute" [size]="18" />
                  Silenciar
                </button>
              }
            }
            @if (current.status !== 'blocked') {
              <button
                class="button ghost whole"
                type="button"
                [disabled]="busy()"
                (click)="asking.set('block')"
              >
                <nx-icon name="ban" [size]="18" />
                Bloquear
              </button>
            }
          </div>
          <h2>Moderación</h2>
          <ul class="list">
            @for (event of current.moderation; track event.id) {
              <li class="row">
                <span class="lines">
                  <span class="label-main">{{ event.summary }}</span>
                  <span class="label-sub">{{ event.moderator ?? 'Automático' }}</span>
                </span>
                <span class="event-time">{{ when(event.createdAt) }}</span>
              </li>
            } @empty {
              <li class="row muted">Sin avisos ni silencios</li>
            }
          </ul>
        } @else if (person.failure()) {
          <nx-load-error (retry)="person.load()" />
        } @else {
          <span class="skeleton half-block" aria-busy="true"></span>
          <span class="skeleton control"></span>
        }
      </div>
    </nx-page>
    @if (person.value(); as current) {
      @if (asking() === 'mute') {
        <nx-dialog label="Silenciar" (closed)="asking.set(undefined)">
          <h2>Silenciar a {{ current.name }}</h2>
          <fieldset class="durations">
            <legend class="visually-hidden">Duración</legend>
            @for (duration of durations; track duration.label) {
              <label>
                <input
                  type="radio"
                  name="duration"
                  [checked]="minutes() === duration.minutes"
                  (change)="minutes.set(duration.minutes)"
                />
                {{ duration.label }}
              </label>
            }
          </fieldset>
          <div class="actions">
            <button class="button" type="button" [disabled]="busy()" (click)="asking.set(undefined)">
              Cancelar
            </button>
            <button class="button primary grow" type="button" [disabled]="busy()" (click)="mute()">
              @if (busy()) {
                <nx-icon name="spinner" [size]="18" />
              }
              Silenciar
            </button>
          </div>
        </nx-dialog>
      } @else if (asking() === 'block') {
        <nx-dialog label="Bloquear" (closed)="asking.set(undefined)">
          <h2>¿Bloquear a {{ current.name }}?</h2>
          <p class="muted">
            {{
              current.accounts.length
                ? 'Su cuenta se desconectará y dejará de recibir avisos en Telegram.'
                : 'El bot dejará de responderle.'
            }}
          </p>
          <div class="actions">
            <button class="button" type="button" [disabled]="busy()" (click)="asking.set(undefined)">
              Cancelar
            </button>
            <button class="button danger grow" type="button" [disabled]="busy()" (click)="block()">
              @if (busy()) {
                <nx-icon name="spinner" [size]="18" />
              }
              Bloquear
            </button>
          </div>
        </nx-dialog>
      }
    }
  `,
})
export class PersonPage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  readonly id = input.required<string>();
  protected readonly back = { path: `${BOT_PATH}/people`, label: 'Personas' };
  protected readonly durations = durations;
  protected readonly minutes = signal<number | null>(1440);
  protected readonly asking = signal<'mute' | 'block' | undefined>(undefined);
  protected readonly change = createChange<Action>();
  protected readonly person = createLoader(() => this.api.get<Person>(this.path()));
  protected readonly busy = computed(() => !!this.change.busy());
  protected readonly problemText = computed(() => problemText(this.change.problem(), 'Telegram'));

  protected when(moment: string) {
    return displayName(relativeTime(moment));
  }

  protected since(moment: string) {
    return relativeDay(moment) === 'hoy' ? this.when(moment) : displayName(relativeDay(moment));
  }

  protected warn() {
    return this.act('warn', 'Aviso enviado');
  }

  protected mute() {
    const minutes = this.minutes();
    const duration = durations.find((one) => one.minutes === minutes && minutes !== null);
    const name = this.person.value()?.name;
    return this.act('mute', [`${name}, en silencio`, duration?.label].filter(Boolean).join(' '), {
      minutes,
    });
  }

  protected block() {
    return this.act('block', 'Persona bloqueada');
  }

  protected forgive() {
    return this.act('forgive');
  }

  private async act(action: Action, message?: string, body?: object) {
    const done = await this.change.run(action, async () => {
      this.person.set(await this.api.post<Person>(`${this.path()}/${action}`, body));
    });
    this.asking.set(undefined);
    if (done && message) this.toasts.show(message);
  }

  private path() {
    return `${BOT_API}/people/${this.id()}`;
  }
}
