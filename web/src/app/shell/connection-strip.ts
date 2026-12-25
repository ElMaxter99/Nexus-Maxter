import { Component, computed, inject } from '@angular/core';
import { Connection, type ConnectionStatus } from '../core/connection';
import { Reconnection } from '../core/reconnection';
import { displayName, relativeTime } from '../core/text';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icons';

type Strip = { kind: 'off' | 'wait' | 'run' | 'ok'; icon: IconName; text: string };

const strips: Record<Exclude<ConnectionStatus, 'online'>, Strip> = {
  offline: { kind: 'off', icon: 'offline', text: 'Sin conexión' },
  unresponsive: { kind: 'wait', icon: 'warning', text: 'Nexus no responde' },
  updating: { kind: 'run', icon: 'spinner', text: 'Actualizando' },
  updated: { kind: 'ok', icon: 'check', text: 'Actualizado' },
};

@Component({
  selector: 'nx-connection-strip',
  imports: [Icon],
  template: `
    <div role="status">
      @if (strip(); as strip) {
        <div class="strip" [class]="strip.kind">
          <nx-icon [name]="strip.icon" [size]="18" [weight]="2" />
          <span class="strip-text">
            <span>{{ strip.text }}</span>
            <span class="strip-time">{{ time() }}</span>
          </span>
          @if (connection.status() === 'unresponsive') {
            <button
              class="button"
              type="button"
              [disabled]="reconnection.trying()"
              (click)="reconnection.retry()"
            >
              Reintentar
            </button>
          }
        </div>
      }
    </div>
  `,
})
export class ConnectionStrip {
  protected readonly connection = inject(Connection);
  protected readonly reconnection = inject(Reconnection);
  protected readonly strip = computed(() => {
    const status = this.connection.status();
    return status === 'online' ? undefined : strips[status];
  });
  protected readonly time = computed(() => {
    if (this.connection.status() === 'updated') return 'Ahora';
    const from = this.connection.dataFrom();
    return from ? displayName(relativeTime(from)) : '';
  });
}
