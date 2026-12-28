import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { Countdown } from '../core/countdown';
import { focusPage } from '../core/focus';
import { SessionStore } from '../core/session';
import { displayName, problemText } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { isAccessCode } from './access-link';

type Computer = {
  device: string;
  place: string | null;
  sameNetwork: boolean;
  secondsLeft: number;
};
type Outcome = 'approved' | 'rejected' | 'mismatched' | 'expired';

const outcomes: Record<Outcome, { icon: IconName; tone: 'ok' | 'bad' | 'plain' }> = {
  approved: { icon: 'check', tone: 'ok' },
  rejected: { icon: 'close', tone: 'plain' },
  mismatched: { icon: 'close', tone: 'bad' },
  expired: { icon: 'clock', tone: 'plain' },
};

@Component({
  imports: [Badge, Icon, LoadError, Note, Page, RouterLink, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); approve()">
      <nx-page heading="Entrar en un ordenador" close="/settings/account" [form]="true" [task]="true">
        @if (outcome(); as outcome) {
          <div
            class="empty approval-result"
            [attr.role]="outcome === 'approved' || outcome === 'rejected' ? 'status' : 'alert'"
          >
            <span class="emblem" [class]="outcomes[outcome].tone">
              <nx-icon [name]="outcomes[outcome].icon" [size]="32" />
            </span>
            <h2>{{ outcomeText(outcome) }}</h2>
          </div>
        } @else if (computer.value(); as computer) {
          @if (failure(); as error) {
            <nx-note kind="bad">{{ problemText(error) }}</nx-note>
          }
          <div class="approval-heading">
            <span class="emblem accent"><nx-icon name="laptop" [size]="32" /></span>
            <h2>¿Entrar en {{ computer.device }}?</h2>
          </div>
          <dl class="list fact-rows">
            @if (computer.place) {
              <div>
                <dt>Lugar</dt>
                <dd>{{ computer.place }}</dd>
              </div>
            }
            <div>
              <dt>Red</dt>
              <dd>
                @if (computer.sameNetwork) {
                  <nx-badge kind="ok">La de este móvil</nx-badge>
                } @else {
                  <nx-badge kind="wait" icon="warning">Otra</nx-badge>
                }
              </dd>
            </div>
            <div>
              <dt>Cuenta</dt>
              <dd>{{ account }}</dd>
            </div>
            <div>
              <dt>Caduca en</dt>
              <dd class="digits">{{ countdown.text() }}</dd>
            </div>
          </dl>
          @if (!computer.sameNetwork) {
            <div class="computer-number">
              <label for="computer-number">Número del ordenador</label>
              <input
                #box
                id="computer-number"
                class="input"
                inputmode="numeric"
                maxlength="2"
                autocomplete="off"
                [value]="number()"
                [disabled]="busy()"
                (input)="number.set((box.value = box.value.replace(notDigits, '')))"
              />
            </div>
          }
        } @else if (computer.failure(); as error) {
          <nx-load-error [text]="problemText(error)" (retry)="computer.load()" />
        } @else {
          <div class="approval-heading" aria-busy="true">
            <span class="skeleton emblem"></span>
            <span class="skeleton heading"></span>
          </div>
          <span class="skeleton block"></span>
        }
        @if (outcome(); as outcome) {
          <div foot class="stack tight approval-actions">
            @if (outcome === 'approved' || outcome === 'rejected') {
              <a class="button primary wide" routerLink="/" autofocus>Listo</a>
            } @else {
              <a class="button primary wide" routerLink="/account/scan" autofocus>
                <nx-icon name="qr" [size]="18" />
                Escanear otra vez
              </a>
            }
            @if (outcome === 'approved') {
              <a class="button ghost wide" routerLink="/settings/account">Ver sesiones</a>
            }
          </div>
        } @else if (computer.value(); as computer) {
          <div foot class="actions approval-actions">
            <button class="button" type="button" [disabled]="busy()" (click)="reject()">
              No soy yo
            </button>
            <button
              nxSubmit
              class="grow"
              busyLabel="Aprobando"
              [busy]="approving()"
              [disabled]="busy() || (!computer.sameNetwork && number().length < 2)"
            >
              Aprobar
            </button>
          </div>
        }
      </nx-page>
    </form>
  `,
})
export class ApprovePage {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly confirmation = inject(Confirmation);
  private readonly code = inject(ActivatedRoute).snapshot.fragment ?? '';
  protected readonly outcomes = outcomes;
  protected readonly problemText = problemText;
  protected readonly notDigits = /\D/g;
  protected readonly account = displayName(this.session.current()?.user.username ?? '');
  protected readonly countdown = new Countdown();
  protected readonly number = signal('');
  protected readonly approving = signal(false);
  protected readonly rejecting = signal(false);
  protected readonly busy = computed(() => this.approving() || this.rejecting());
  protected readonly failure = signal<unknown>(undefined);
  private readonly answer = signal<Outcome | undefined>(undefined);
  protected readonly computer = createLoader(async () => {
    try {
      if (!isAccessCode(this.code)) throw new ApiProblem('accessRequestExpired');
      const computer = await this.api.post<Computer>('/account/phone-access/scan', {
        code: this.code,
      });
      this.countdown.start(computer.secondsLeft);
      return computer;
    } catch (error) {
      if (this.settles(error)) return undefined;
      throw error;
    }
  });
  protected readonly outcome = computed(() => {
    const isOver = this.computer.value() && !this.busy() && !this.countdown.running();
    return this.answer() ?? (isOver ? 'expired' : undefined);
  });

  protected outcomeText(outcome: Outcome) {
    switch (outcome) {
      case 'approved':
        return `Ya has entrado en ${this.computer.value()?.device}`;
      case 'rejected':
        return 'Entrada rechazada';
      case 'mismatched':
        return 'El número no coincide';
      case 'expired':
        return 'Este QR ha caducado';
    }
  }

  protected async approve() {
    const { code } = this;
    const number = this.number() || undefined;
    await this.send(this.approving, 'approved', () =>
      this.api.post('/account/phone-access/approve', { code, number }),
    );
  }

  protected async reject() {
    const { code } = this;
    await this.send(this.rejecting, 'rejected', () =>
      this.api.post('/account/phone-access/reject', { code }),
    );
  }

  private async send(busy: typeof this.approving, outcome: Outcome, action: () => Promise<void>) {
    if (this.busy() || this.outcome()) return;
    this.failure.set(undefined);
    busy.set(true);
    try {
      if ((await this.confirmation.guard(action)) !== cancelled) this.finish(outcome);
    } catch (error) {
      if (!this.settles(error)) this.failure.set(error);
    } finally {
      busy.set(false);
    }
  }

  private settles(error: unknown) {
    if (!(error instanceof ApiProblem)) return false;
    if (error.code === 'numberMismatch') this.finish('mismatched');
    else if (error.code === 'accessRequestExpired') this.finish('expired');
    else return false;
    return true;
  }

  private finish(outcome: Outcome) {
    this.answer.set(outcome);
    focusPage();
  }
}
