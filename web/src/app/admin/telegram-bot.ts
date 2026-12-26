import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation } from '../core/confirmation';
import { plural, problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Field } from '../ui/field';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';

const PATH = '/admin/integrations/telegram';
const HIDDEN_TOKEN = '•••••••••••';

export type Bot = { username: string; accounts: number };

@Component({
  imports: [Badge, Dialog, Field, Icon, LoadError, Note, Page, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page heading="Telegram" [back]="back()" [form]="true" [task]="true">
        @if (stored.value() !== undefined) {
          @if (verified()) {
            <nx-note kind="ok">&#64;{{ verified() }} responde</nx-note>
          } @else if (problem() && !rejected()) {
            <nx-note kind="bad">{{ problemText() }}</nx-note>
          } @else if (stored.value() === null && !token()) {
            <a class="button" href="https://t.me/BotFather" target="_blank" rel="noopener">
              <nx-icon name="external" [size]="18" />
              Abrir BotFather
            </a>
          }
          <div class="identity-row">
            <h2 class="lines">Bot</h2>
            @if (stored.value()) {
              <nx-badge kind="ok">Activa</nx-badge>
            }
          </div>
          @if (stored.value(); as bot) {
            <dl class="facts text">
              <div>
                <dt>Usuario del bot</dt>
                <dd class="mono">&#64;{{ bot.username }}</dd>
              </div>
              <div>
                <dt>Cuentas conectadas</dt>
                <dd>{{ bot.accounts }}</dd>
              </div>
            </dl>
          }
          <nx-field
            label="Token del bot"
            kind="password"
            [placeholder]="stored.value() ? hiddenToken : undefined"
            [value]="token()"
            (valueChange)="write($event)"
            [error]="rejected() ? 'Telegram no acepta este token' : undefined"
            [disabled]="!!busy()"
          />
          @if (stored.value()) {
            <button class="button ghost phone-only" type="button" (click)="asking.set(true)">
              Quitar bot
            </button>
          }
        } @else if (stored.failure()) {
          <nx-load-error (retry)="stored.load()" />
        } @else {
          <span class="skeleton control" aria-busy="true"></span>
        }
        @if (stored.value() !== undefined) {
          <ng-container foot>
            @if (busy() === 'test') {
              <button class="button" type="button" disabled aria-busy="true">
                <nx-icon name="spinner" [size]="18" />
                Comprobando
              </button>
            } @else {
              <button
                class="button"
                type="button"
                [disabled]="!complete() || !!busy()"
                (click)="test()"
              >
                Comprobar
              </button>
            }
            <button
              nxSubmit
              busyLabel="Guardando"
              [busy]="busy() === 'save'"
              [disabled]="!ready() || busy() === 'test'"
            >
              Guardar
            </button>
            @if (stored.value()) {
              <button class="button ghost wide-only" type="button" (click)="asking.set(true)">
                Quitar bot
              </button>
            }
          </ng-container>
        }
      </nx-page>
    </form>
    @if (asking()) {
      <nx-dialog label="Quitar el bot" (closed)="asking.set(false)">
        <h2>¿Quitar el bot?</h2>
        @if (consequence(); as text) {
          <p class="muted">{{ text }}</p>
        }
        <div class="actions">
          <button
            class="button"
            type="button"
            [disabled]="busy() === 'remove'"
            (click)="asking.set(false)"
          >
            Cancelar
          </button>
          <button
            class="button danger grow"
            type="button"
            [disabled]="busy() === 'remove'"
            (click)="remove()"
          >
            @if (busy() === 'remove') {
              <nx-icon name="spinner" [size]="18" />
            }
            Quitar bot
          </button>
        </div>
      </nx-dialog>
    }
  `,
})
export class TelegramBot {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  protected readonly hiddenToken = HIDDEN_TOKEN;
  protected readonly token = signal('');
  protected readonly busy = signal<'test' | 'save' | 'remove' | false>(false);
  protected readonly problem = signal<unknown>(undefined);
  protected readonly verified = signal('');
  protected readonly asking = signal(false);
  protected readonly stored = createLoader(() => this.api.get<Bot | null>(PATH));
  protected readonly back = computed(() =>
    this.stored.value()
      ? { path: '/integrations/telegram', label: 'Telegram' }
      : { path: '/integrations', label: 'Integraciones' },
  );
  protected readonly complete = computed(() => !!this.token().trim() || !!this.stored.value());
  protected readonly ready = computed(
    () => !!this.verified() || (!!this.stored.value() && !this.token().trim()),
  );
  protected readonly rejected = computed(() => {
    const problem = this.problem();
    return (
      problem instanceof ApiProblem &&
      (problem.code === 'invalidRequest' || problem.details.reason === 'credentials')
    );
  });
  protected readonly problemText = computed(() => problemText(this.problem(), 'Telegram'));
  protected readonly consequence = computed(() => {
    const accounts = this.stored.value()?.accounts;
    if (!accounts) return undefined;
    const verb = accounts === 1 ? 'dejará' : 'dejarán';
    return `${plural(accounts, 'cuenta', 'cuentas')} ${verb} de recibir avisos en Telegram.`;
  });

  protected write(token: string) {
    this.token.set(token);
    this.verified.set('');
    this.problem.set(undefined);
  }

  protected test() {
    return this.run('test', async () => {
      const { username } = await this.api.post<{ username: string }>(
        `${PATH}/test`,
        this.request(),
      );
      this.verified.set(username);
    });
  }

  protected save() {
    if (!this.ready()) return undefined;
    return this.run('save', async () => {
      await this.api.put(PATH, this.request());
      await this.leave('Telegram guardado');
    });
  }

  protected async remove() {
    await this.run('remove', async () => {
      await this.api.delete(PATH);
      await this.leave('Bot quitado');
    });
    this.asking.set(false);
  }

  private leave(message: string) {
    this.toasts.show(message);
    return this.router.navigateByUrl('/integrations');
  }

  private async run(kind: 'test' | 'save' | 'remove', action: () => Promise<unknown>) {
    if (this.busy()) return;
    this.busy.set(kind);
    this.problem.set(undefined);
    this.verified.set('');
    try {
      await this.confirmation.guard(action);
    } catch (error) {
      this.problem.set(error);
    } finally {
      this.busy.set(false);
    }
  }

  private request() {
    const token = this.token().trim();
    return token ? { token } : {};
  }
}
