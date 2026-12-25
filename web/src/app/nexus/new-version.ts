import { Injectable, inject, signal } from '@angular/core';
import { Api } from '../core/api';

@Injectable({ providedIn: 'root' })
export class NewVersion {
  private readonly api = inject(Api);
  private readonly state = signal<string | null>(null);

  readonly found = this.state.asReadonly();

  /** Without an answer there is simply no notice: the version page tells what goes wrong. */
  async find() {
    try {
      const { version } = await this.api.get<{ version: string | null }>(
        '/admin/nexus/new-version',
      );
      this.state.set(version);
    } catch {
      this.state.set(null);
    }
  }
}
