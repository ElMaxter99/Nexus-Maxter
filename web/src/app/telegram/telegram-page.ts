import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiProblem } from '../core/api';
import { Confirmation, cancelled } from '../core/confirmation';
import { SessionStore } from '../core/session';
import { displayName, problemText, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import { groupPage } from '../settings/groups';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Dialog } from '../ui/dialog';
import { Icon } from '../ui/icon';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Toggle } from '../ui/toggle';
import { accountStatus, type Telegram } from './telegram';

@Component({
  imports: [Badge, Dialog, Icon, LoadError, Page, RouterLink, Toggle],
  template: `
    <nx-page heading="Telegram" [back]="back" form="open">
      @if (telegram.value(); as current) {
        @if (current.account; as account) {
          <div class="card">
            <div class="identity-row">
              <span class="lines label-main">{{ account.name }}</span>
              @if (status(); as badge) {
                <nx-badge [kind]="badge.kind">{{ badge.label }}</nx-badge>
              }
            </div>
            <dl class="facts text">
              <div>
                <dt>Bot</dt>
                <dd class="mono">&#64;{{ current.bot }}</dd>
              </div>
              @if (account.lastAlertAt) {
                <div>
                  <dt>Último aviso</dt>
                  <dd>{{ when(account.lastAlertAt) }}</dd>
                </div>
              }
            </dl>
            @if (account.lostAccess) {
              <a class="button primary" routerLink="connect">Volver a conectar</a>
            }
          </div>
          @if (!account.lostAccess) {
            <div class="list conditions">
              <nx-toggle
                label="Avisos en Telegram"
                [checked]="account.enabled"
                (checkedChange)="setAccount($event)"
              />
            </div>
            @if (current.projects.length) {
              <h2>Proyectos</h2>
              <ul class="list conditions">
                @for (project of current.projects; track project.id) {
                  <li>
                    <nx-toggle
                      [label]="project.name"
                      [checked]="project.enabled"
                      [disabled]="!account.enabled"
                      (checkedChange)="setProject(project.id, $event)"
                    />
                  </li>
                }
              </ul>
            }
          }
          <div class="telegram-actions">
            @if (!account.lostAccess) {
              <a class="button" [href]="'https://t.me/' + current.bot" target="_blank" rel="noopener">
                <nx-icon name="external" [size]="18" />
                Abrir chat
              </a>
            }
            <button class="button ghost" type="button" (click)="asking.set(true)">
              Desconectar
            </button>
          </div>
        }
      } @else if (telegram.failure()) {
        <nx-load-error (retry)="telegram.load()" />
      } @else {
        <div class="card" aria-busy="true">
          <span class="skeleton text"></span>
          <span class="skeleton text short"></span>
          <span class="skeleton text"></span>
        </div>
        <span class="skeleton control"></span>
      }
    </nx-page>
    @if (asking()) {
      <nx-dialog label="Desconectar Telegram" (closed)="asking.set(false)">
        <h2>¿Desconectar Telegram?</h2>
        <p class="muted">Los avisos seguirán llegando por correo.</p>
        <div class="actions">
          <button class="button" type="button" [disabled]="leaving()" (click)="asking.set(false)">
            Cancelar
          </button>
          <button
            class="button danger grow"
            type="button"
            [disabled]="leaving()"
            (click)="disconnect()"
          >
            @if (leaving()) {
              <nx-icon name="spinner" [size]="18" />
            }
            Desconectar
          </button>
        </div>
      </nx-dialog>
    }
  `,
})
export class TelegramPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly confirmation = inject(Confirmation);
  private readonly session = inject(SessionStore);
  private readonly toasts = inject(Toasts);
  protected readonly back = groupPage('connections');
  protected readonly asking = signal(false);
  protected readonly leaving = signal(false);
  protected readonly telegram = createLoader(async () => {
    const telegram = await this.api.get<Telegram>('/telegram');
    if (!telegram.account) {
      await this.router.navigateByUrl('/connections/telegram/connect', { replaceUrl: true });
    }
    return telegram;
  });
  protected readonly status = computed(() => {
    const account = this.telegram.value()?.account;
    return account && accountStatus(account);
  });
  private saving: Promise<void> = Promise.resolve();

  protected readonly when = (at: string) => displayName(relativeTime(at));

  protected setAccount(enabled: boolean) {
    return this.change('/telegram', enabled, (current) => ({
      ...current,
      account: current.account && { ...current.account, enabled },
    }));
  }

  protected setProject(id: string, enabled: boolean) {
    return this.change(`/telegram/projects/${id}`, enabled, (current) => ({
      ...current,
      projects: current.projects.map((project) =>
        project.id === id ? { ...project, enabled } : project,
      ),
    }));
  }

  private change(path: string, enabled: boolean, apply: (current: Telegram) => Telegram) {
    const current = this.telegram.value();
    if (current) this.telegram.set(apply(current));
    this.saving = this.saving.then(async () => {
      try {
        await this.api.put(path, { enabled });
      } catch (error) {
        await this.explain(error);
        await this.telegram.load();
      }
    });
    return this.saving;
  }

  protected async disconnect() {
    this.leaving.set(true);
    try {
      const outcome = await this.confirmation.guard(() => this.api.delete('/telegram'));
      if (outcome === cancelled) return;
      this.toasts.show('Telegram desconectado');
      await this.router.navigateByUrl(this.back.path);
    } catch (error) {
      this.asking.set(false);
      await this.explain(error);
    } finally {
      this.leaving.set(false);
    }
  }

  private async explain(error: unknown) {
    if (error instanceof ApiProblem && error.code === 'signedOut') await this.session.forget();
    else this.toasts.show(problemText(error, 'Telegram'), 'bad');
  }
}
