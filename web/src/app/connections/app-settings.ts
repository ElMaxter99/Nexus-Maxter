import { Component, computed, inject, signal } from '@angular/core';
import { Copies } from '../core/copies';
import { Installation } from '../core/installation';
import { SessionStore } from '../core/session';
import { displayName, relativeTime, sizeText } from '../core/text';
import { Toasts } from '../core/toasts';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { Toggle } from '../ui/toggle';

const steps: { text: string; icon: IconName }[] = [
  { text: 'Compartir', icon: 'share' },
  { text: 'Añadir a pantalla de inicio', icon: 'add' },
  { text: 'Añadir', icon: 'check' },
];

function deviceName() {
  const agent = navigator.userAgent;
  if (agent.includes('iPhone')) return 'iPhone';
  if (agent.includes('iPad') || (agent.includes('Macintosh') && navigator.maxTouchPoints > 1))
    return 'iPad';
  return agent.includes('Android') ? 'Este móvil' : 'Este ordenador';
}

@Component({
  selector: 'nx-app-settings',
  imports: [Badge, Dialog, Icon, Toggle],
  template: `
    <section class="column">
      <h2>App</h2>
      <ul class="list">
        @if (installation.installed() || installation.available()) {
          <li class="row">
            <span class="tile">
              <nx-icon [name]="device === 'Este ordenador' ? 'laptop' : 'phone'" [size]="19" />
            </span>
            <span class="lines">
              <span class="label-main">
                {{ installation.installed() ? 'Nexus' : 'Instalar Nexus' }}
              </span>
              <span class="label-sub">{{ device }}</span>
            </span>
            @if (installation.installed()) {
              <nx-badge kind="ok">Instalada</nx-badge>
            } @else {
              <button
                class="button"
                type="button"
                [disabled]="installation.installing()"
                [attr.aria-busy]="installation.installing() || null"
                (click)="install()"
              >
                @if (installation.installing()) {
                  <nx-icon name="spinner" [size]="18" />
                  Instalando
                } @else {
                  Instalar
                }
              </button>
            }
          </li>
        }
        <li>
          <nx-toggle
            label="Ver sin conexión"
            [checked]="copies.enabled()"
            (checkedChange)="keepCopies($event)"
          />
        </li>
        @if (copies.enabled()) {
          <li class="row">
            <span class="tile"><nx-icon name="save" [size]="19" /></span>
            <span class="lines">
              <span class="label-main">Copia guardada</span>
              <span class="label-sub">{{ summary() }}</span>
            </span>
            @if (copies.summary()) {
              <button
                class="button ghost"
                type="button"
                aria-label="Borrar copia guardada"
                (click)="empty()"
              >
                Borrar
              </button>
            }
          </li>
        }
      </ul>
    </section>
    @if (explaining()) {
      <nx-dialog label="Instalar en el {{ device }}" (closed)="explaining.set(false)">
        <h2>Instalar en el {{ device }}</h2>
        <ol class="install-steps">
          @for (step of steps; track step.text) {
            <li>
              <span class="step-number" aria-hidden="true">{{ $index + 1 }}</span>
              <span class="lines">{{ step.text }}</span>
              <nx-icon [name]="step.icon" [size]="24" />
            </li>
          }
        </ol>
        <button class="button primary wide" type="button" (click)="explaining.set(false)">
          Entendido
        </button>
      </nx-dialog>
    }
  `,
})
export class AppSettings {
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  protected readonly copies = inject(Copies);
  protected readonly installation = inject(Installation);
  protected readonly device = deviceName();
  protected readonly steps = steps;
  protected readonly explaining = signal(false);
  protected readonly summary = computed(() => {
    const summary = this.copies.summary();
    if (!summary) return 'Vacía';
    return `${displayName(relativeTime(summary.savedAt))} · ${sizeText(summary.size)}`;
  });

  protected install() {
    if (this.installation.byHand) this.explaining.set(true);
    else void this.installation.install();
  }

  protected keepCopies(keep: boolean) {
    const session = this.session.current();
    if (!keep) this.copies.disable();
    else if (session) this.copies.enable(session);
  }

  protected empty() {
    this.copies.empty();
    this.toasts.show('Copia borrada');
  }
}
