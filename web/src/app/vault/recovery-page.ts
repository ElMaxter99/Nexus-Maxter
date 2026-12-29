import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { configurationProblem } from '../configuration/configuration-data';
import { fullDay, relativeDay } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { NeedsConnection } from '../ui/needs-connection';
import { Note } from '../ui/note';
import { placesText } from './hideouts';
import { RecoveryCreation } from './recovery-creation';
import { Vault } from './vault';

const MONTH = 30 * 86_400_000;

export const monthsSince = (date: string, now = Date.now()) =>
  Math.floor((now - Date.parse(date)) / MONTH);

/** Once a year is enough to know that it has not been lost. */
export const isStale = ({ checkedAt }: { checkedAt: string }) => monthsSince(checkedAt) >= 12;

@Component({
  imports: [Badge, Icon, LoadError, NeedsConnection, Note, Page, RecoveryCreation, RouterLink],
  template: `
    @if (creating()) {
      <nx-recovery-creation [back]="back" (created)="settle()" />
    } @else {
      <nx-page heading="Código de recuperación" [back]="back">
        @if (saved()) {
          <nx-note kind="ok">
            Código guardado
            <button action class="button" type="button" (click)="saved.set(false)">Hecho</button>
          </nx-note>
        }
        @if (state.value(); as current) {
          @if (current.recovery; as recovery) {
            <div class="column vault">
              <dl class="list fact-rows">
                <div>
                  <dt>Estado</dt>
                  <dd>
                    @if (stale(recovery)) {
                      <nx-badge kind="wait">Sin comprobar {{ monthsSince(recovery.checkedAt) }} meses</nx-badge>
                    } @else {
                      <nx-badge kind="ok">Comprobado {{ relativeDay(recovery.checkedAt) }}</nx-badge>
                    }
                  </dd>
                </div>
                <div>
                  <dt>Creado</dt>
                  <dd>{{ fullDay(recovery.createdAt) }}</dd>
                </div>
                @if (recovery.places.length) {
                  <div>
                    <dt>Guardado en</dt>
                    <dd>{{ placesText(recovery.places) }}</dd>
                  </div>
                }
              </dl>
              <div class="actions">
                <a nxNeedsConnection class="button" [class.primary]="stale(recovery)" routerLink="check">
                  <nx-icon name="check" [size]="18" />
                  Comprobar
                </a>
                <a nxNeedsConnection class="button" routerLink="change">
                  <nx-icon name="reload" [size]="18" />
                  Cambiar código
                </a>
              </div>
            </div>
          } @else {
            <div class="empty">
              <span class="emblem accent"><nx-icon name="key" [size]="32" /></span>
              <h2>Sin código</h2>
              @if (failure()) {
                <nx-note kind="bad">{{ problemText(failure()) }}</nx-note>
              }
              <button nxNeedsConnection class="button primary" type="button" [disabled]="looking()" [attr.aria-busy]="looking() || null" (click)="create()">
                <nx-icon [name]="looking() ? 'spinner' : 'plus'" [size]="18" />
                Crear código
              </button>
            </div>
          }
        } @else if (state.failure()) {
          <nx-load-error text="No se ha podido cargar" (retry)="state.load()" />
        } @else {
          <span class="skeleton block vault" aria-busy="true"></span>
        }
      </nx-page>
    }
  `,
})
export class RecoveryPage {
  private readonly vault = inject(Vault);
  private readonly router = inject(Router);
  protected readonly back = { path: '/account/passkeys', label: 'Passkeys' };
  protected readonly state = createLoader(() => this.vault.read());
  protected readonly creating = signal(false);
  protected readonly looking = signal(false);
  protected readonly saved = signal(history.state?.['saved'] === true);
  protected readonly failure = signal<unknown>(undefined);
  protected readonly problemText = configurationProblem;
  protected readonly placesText = placesText;
  protected readonly fullDay = fullDay;
  protected readonly relativeDay = relativeDay;
  protected readonly monthsSince = monthsSince;
  protected readonly stale = isStale;

  protected async create() {
    this.failure.set(undefined);
    this.looking.set(true);
    try {
      if (await this.vault.findRecovery())
        await this.router.navigateByUrl('/account/recovery/change');
      else this.creating.set(true);
    } catch (error) {
      this.failure.set(error);
    } finally {
      this.looking.set(false);
    }
  }

  protected async settle() {
    await this.state.load();
    this.creating.set(false);
    this.saved.set(true);
  }
}
