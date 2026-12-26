import { Component, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { problemText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { MailContent } from './mail-content';
import {
  kindNames,
  type MailDetails,
  mailBadges,
  type Reason,
  reasonNames,
  when,
} from './sent-mail';

const providerNames = { resend: 'Resend', smtp: 'SMTP' } as const;
const fixedInSettings: (Reason | null)[] = ['credentials', 'sender', 'encryption', 'notConfigured'];

@Component({
  imports: [Badge, Icon, LoadError, MailContent, Note, Page, RouterLink, SubmitButton],
  template: `
    <nx-page [heading]="heading()" [back]="back">
      <ng-container action>
        @if (canRetry()) {
          @if (needsSettings()) {
            <a class="button wide-only" routerLink="/integrations/mail">Revisar correo</a>
          }
          <button
            nxSubmit
            class="wide-only"
            type="button"
            busyLabel="Enviando"
            [busy]="!!sending()"
            (click)="retry()"
          >
            <nx-icon name="retry" [size]="18" />
            Reintentar
          </button>
        }
      </ng-container>
      <ng-container foot>
        @if (canRetry()) {
          @if (needsSettings()) {
            <a class="button phone-only" routerLink="/integrations/mail">Revisar correo</a>
          }
          <button
            nxSubmit
            class="phone-only"
            type="button"
            busyLabel="Enviando"
            [busy]="!!sending()"
            (click)="retry()"
          >
            <nx-icon name="retry" [size]="18" />
            Reintentar
          </button>
        }
      </ng-container>
      @if (mail.value(); as current) {
        <div class="mail-details">
          <div class="stack">
            @if (current.status === 'failed' && current.reason && !sending()) {
              <nx-note kind="bad" icon="close">{{ reasons[current.reason] }}</nx-note>
            }
            <dl class="card data">
              <div>
                <dt>Estado</dt>
                <dd>
                  @if (sending()) {
                    <nx-badge kind="wait" icon="spinner">Enviando</nx-badge>
                  } @else {
                    <nx-badge [kind]="badges[current.status].kind">
                      {{ badges[current.status].label }}
                    </nx-badge>
                  }
                </dd>
              </div>
              <div>
                <dt>Para</dt>
                <dd>
                  @if (current.user; as user) {
                    {{ user.username }} ·
                  }
                  {{ current.recipient }}
                </dd>
              </div>
              <div>
                <dt>Tipo</dt>
                <dd>{{ kinds[current.kind] }}</dd>
              </div>
              <div>
                <dt>Asunto</dt>
                <dd>{{ current.subject }}</dd>
              </div>
              @if (current.sender) {
                <div>
                  <dt>Remitente</dt>
                  <dd>{{ current.sender }}</dd>
                </div>
              }
              @if (current.provider; as provider) {
                <div>
                  <dt>Proveedor</dt>
                  <dd>{{ providers[provider] }}</dd>
                </div>
              }
            </dl>
            <section class="card">
              <h2>Intentos</h2>
              <ol class="attempts">
                @if (sending(); as since) {
                  <li>
                    <span class="dot wait">
                      <nx-icon name="spinner" [size]="14" [weight]="2.25" />
                    </span>
                    <strong>Enviando</strong>
                    <span class="muted">{{ when(since) }}</span>
                  </li>
                }
                @for (attempt of attempts(); track attempt.at) {
                  <li>
                    <span class="dot" [class]="attempt.reason ? 'bad' : 'ok'">
                      <nx-icon
                        [name]="attempt.reason ? 'close' : 'check'"
                        [size]="14"
                        [weight]="2.25"
                      />
                    </span>
                    <strong>{{ attempt.reason ? reasons[attempt.reason] : 'Enviado' }}</strong>
                    <span class="muted">{{ when(attempt.at) }}</span>
                  </li>
                }
              </ol>
            </section>
          </div>
          @if (current.preview; as preview) {
            <div class="stack">
              <h2 class="phone-only">Contenido</h2>
              <nx-mail-content [preview]="preview" />
            </div>
          }
        </div>
      } @else if (mail.failure()) {
        <nx-load-error (retry)="mail.load()" />
      } @else {
        <div class="mail-details" role="status" aria-label="Cargando">
          <div class="stack">
            <span class="skeleton block"></span>
            <span class="skeleton half-block"></span>
          </div>
          <span class="skeleton block"></span>
        </div>
      }
    </nx-page>
  `,
})
export class AuditMail {
  private readonly api = inject(Api);
  private readonly confirmation = inject(Confirmation);
  private readonly toasts = inject(Toasts);
  readonly id = input.required<string>();
  protected readonly badges = mailBadges;
  protected readonly kinds = kindNames;
  protected readonly reasons = reasonNames;
  protected readonly providers = providerNames;
  protected readonly when = when;
  protected readonly back = {
    path: '/audit',
    label: 'Auditoría',
    query: inject(ActivatedRoute).snapshot.queryParams,
  };

  private readonly path = computed(() => `/admin/audit/mails/${encodeURIComponent(this.id())}`);
  protected readonly mail = createLoader(() => this.api.get<MailDetails>(this.path()));
  protected readonly heading = computed(() => {
    const mail = this.mail.value();
    return mail?.preview?.title ?? mail?.subject ?? 'Correo';
  });
  protected readonly attempts = computed(() => this.mail.value()?.attempts.toReversed() ?? []);
  protected readonly canRetry = computed(() => !!this.mail.value()?.canRetry);
  protected readonly needsSettings = computed(
    () => !this.sending() && fixedInSettings.includes(this.mail.value()?.reason ?? null),
  );
  /** When the attempt that is on its way started. */
  protected readonly sending = signal<string | false>(false);

  protected async retry() {
    this.sending.set(new Date().toISOString());
    try {
      const mail = await this.confirmation.guard(() =>
        this.api.post<MailDetails>(`${this.path()}/retry`),
      );
      if (mail === cancelled) return;
      this.mail.set(mail);
      if (mail.status === 'sent') this.toasts.show('Correo enviado');
    } catch (error) {
      this.toasts.show(problemText(error), 'bad');
      await this.mail.load();
    } finally {
      this.sending.set(false);
    }
  }
}
