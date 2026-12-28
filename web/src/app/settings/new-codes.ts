import { Injectable, inject, signal } from '@angular/core';
import { SettingsData } from './settings-data';

/** The recovery codes just created take over the whole page until they are saved. */
@Injectable()
export class NewCodes {
  private readonly data = inject(SettingsData);
  private readonly codes = signal<string[] | undefined>(undefined);
  readonly shown = this.codes.asReadonly();

  show(codes: string[]) {
    this.codes.set(codes);
  }

  saved() {
    this.codes.set(undefined);
    void this.data.account.load();
  }
}
