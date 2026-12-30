import { Component, computed, effect, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { plural } from '../core/text';
import { Page } from '../shell/page';
import { Badge } from '../ui/badge';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { BOT_API, BOT_PATH } from './bot';
import { BotPhoto } from './bot-photo';

type Summary = {
  username: string;
  name: string | null;
  photo: boolean | null;
  accounts: number;
  people: number;
  messagesToday: number;
  muted: number;
  blocked: number;
  texts: number;
  replies: number;
  phrases: number;
  messagesPerMinute: number | null;
};

type Section = { path: string; icon: IconName; name: string; detail: string };

@Component({
  imports: [Badge, BotPhoto, Icon, LoadError, Note, Page, RouterLink],
  template: `
    <nx-page heading="Telegram" [back]="back">
      <div class="bot-page">
        @if (bot.value(); as current) {
          @if (current.name === null) {
            <nx-note kind="bad">Telegram no responde</nx-note>
            <button class="button" type="button" (click)="bot.load()">Reintentar</button>
          }
          <div class="card">
            <div class="identity-row">
              <nx-bot-photo
                [name]="current.name ?? current.username"
                [stored]="current.photo"
                [small]="true"
              />
              <span class="lines">
                <span class="label-main">{{ current.name ?? current.username }}</span>
                <span class="label-sub mono">&#64;{{ current.username }}</span>
              </span>
              @if (current.name === null) {
                <nx-badge kind="bad">Sin respuesta</nx-badge>
              } @else {
                <nx-badge kind="ok">Activa</nx-badge>
              }
            </div>
            <dl class="facts text">
              <div>
                <dt>Cuentas conectadas</dt>
                <dd>{{ current.accounts }}</dd>
              </div>
              <div>
                <dt>Mensajes hoy</dt>
                <dd>{{ current.messagesToday }}</dd>
              </div>
              <div>
                <dt>Silenciadas</dt>
                <dd>{{ current.muted }}</dd>
              </div>
              <div>
                <dt>Bloqueadas</dt>
                <dd>{{ current.blocked }}</dd>
              </div>
            </dl>
          </div>
          <ul class="list">
            @for (section of sections(); track section.path) {
              <li>
                <a class="row" [routerLink]="section.path">
                  <span class="tile"><nx-icon [name]="section.icon" [size]="19" /></span>
                  <span class="lines">
                    <span class="label-main">{{ section.name }}</span>
                    <span class="label-sub">{{ section.detail }}</span>
                  </span>
                  <nx-icon class="chevron" name="chevron" [size]="18" />
                </a>
              </li>
            }
          </ul>
        } @else if (bot.failure()) {
          <nx-load-error (retry)="bot.load()" />
        } @else {
          <span class="skeleton half-block" aria-busy="true"></span>
          <ul class="list" aria-busy="true">
            @for (row of [1, 2, 3, 4, 5]; track row) {
              <li class="row">
                <span class="skeleton tile"></span>
                <span class="lines stack tight">
                  <span class="skeleton text short"></span>
                  <span class="skeleton text"></span>
                </span>
              </li>
            }
          </ul>
        }
      </div>
    </nx-page>
  `,
})
export class BotPage {
  private readonly api = inject(Api);
  protected readonly back = { path: '/integrations', label: 'Integraciones' };
  protected readonly bot = createLoader(() => this.api.get<Summary | null>(BOT_API));
  protected readonly sections = computed((): Section[] => {
    const bot = this.bot.value();
    if (!bot) return [];
    const { photo, people, texts, replies, phrases, messagesPerMinute } = bot;
    const messages = [
      plural(texts, 'texto', 'textos'),
      plural(replies, 'respuesta', 'respuestas'),
      ...(phrases ? [plural(phrases, 'muletilla', 'muletillas')] : []),
    ];
    return [
      {
        path: 'profile',
        icon: 'user',
        name: 'Perfil',
        detail: photo === false ? 'Sin foto' : 'Nombre, foto y descripción',
      },
      {
        path: 'messages',
        icon: 'chat',
        name: 'Mensajes',
        detail: new Intl.ListFormat('es').format(messages),
      },
      {
        path: 'people',
        icon: 'ban',
        name: 'Personas',
        detail: people
          ? `${people} ${people === 1 ? 'ha' : 'han'} escrito al bot`
          : 'Nadie ha escrito al bot',
      },
      {
        path: 'limits',
        icon: 'gauge',
        name: 'Límites',
        detail: messagesPerMinute
          ? `${plural(messagesPerMinute, 'mensaje', 'mensajes')} por minuto`
          : 'Sin moderación',
      },
      { path: 'token', icon: 'key', name: 'Token', detail: 'Configurado' },
    ];
  });

  constructor() {
    const router = inject(Router);
    effect(() => {
      if (this.bot.value() === null) {
        void router.navigateByUrl(`${BOT_PATH}/token`, { replaceUrl: true });
      }
    });
  }
}
