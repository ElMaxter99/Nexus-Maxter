import { computed, Injectable, inject } from '@angular/core';
import type { AccountDetails, OpenSession } from '../account/account-details';
import { expiryOf } from '../connections/expiry';
import type { Connection } from '../connections/providers';
import { Api } from '../core/api';
import { AppAlerts } from '../core/app-alerts';
import { matchesMedia } from '../core/media';
import { SessionStore } from '../core/session';
import type { Telegram } from '../telegram/telegram';
import { createLoader } from '../ui/loader';
import type { Push } from './push';

const hasExpired = (connection: Connection) =>
  !!connection.account && expiryOf(connection)?.kind === 'bad';

/** What the groups of the settings share, so that going from one to another does not load it again. */
@Injectable()
export class SettingsData {
  private readonly api = inject(Api);
  private readonly app = inject(AppAlerts);
  readonly user = inject(SessionStore).current()?.user;
  readonly admin = this.user?.role === 'superadmin';
  /** The menu and the open group do not fit side by side. */
  readonly narrow = matchesMedia('(max-width: 999.98px)');

  readonly account = createLoader(async () => {
    const [account, sessions] = await Promise.all([
      this.api.get<AccountDetails>('/account'),
      this.api.get<OpenSession[]>('/account/sessions'),
    ]);
    return { ...account, sessions };
  });

  readonly links = createLoader(async () => {
    if (this.admin) return undefined;
    const [connections, telegram] = await Promise.all([
      this.api.get<Connection[]>('/connections'),
      this.api.get<Telegram>('/telegram'),
    ]);
    return { connections, telegram };
  });

  readonly push = createLoader(async () => (this.admin ? undefined : this.api.get<Push>('/push')));
  readonly activeHere = computed(() => {
    const here = this.app.device();
    return !!this.push.value()?.devices.some(({ id }) => id === here);
  });

  readonly expired = computed(() => this.links.value()?.connections.filter(hasExpired).length ?? 0);
  readonly lostAccess = computed(() => {
    const links = this.links.value();
    if (!links) return false;
    return (
      !!links.telegram.account?.lostAccess ||
      links.connections.some(({ account, lostAccess }) => account && lostAccess)
    );
  });
  readonly connected = computed(() => {
    const links = this.links.value();
    if (!links) return undefined;
    const { connections, telegram } = links;
    const working = connections.filter(
      (connection) => connection.account && !connection.lostAccess && !hasExpired(connection),
    ).length;
    return {
      count: working + (telegram.account && !telegram.account.lostAccess ? 1 : 0),
      total: connections.length + (telegram.bot ? 1 : 0),
    };
  });
}
