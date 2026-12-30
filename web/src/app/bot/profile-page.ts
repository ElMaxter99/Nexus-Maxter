import { Component, computed, inject, signal } from '@angular/core';
import { Api, ApiProblem } from '../core/api';
import { problemText, relativeTime } from '../core/text';
import { Toasts } from '../core/toasts';
import { Page } from '../shell/page';
import { LoadError } from '../ui/load-error';
import { createLoader } from '../ui/loader';
import { Note } from '../ui/note';
import { SubmitButton } from '../ui/submit-button';
import { Toggle } from '../ui/toggle';
import { BOT_API, backToBot, createChange } from './bot';
import { BotPhoto } from './bot-photo';
import { readPhoto, readSoldier } from './photo-file';
import { TextBox } from './text-box';

type Profile = {
  name: string;
  shortDescription: string;
  description: string;
  joinsGroups: boolean;
};
type StoredProfile = Profile & { username: string; photo: boolean; suggestsPhoto: boolean };

@Component({
  imports: [BotPhoto, LoadError, Note, Page, SubmitButton, TextBox, Toggle],
  template: `
    <form (submit)="$event.preventDefault(); save()">
      <nx-page heading="Perfil del bot" [back]="back" [task]="true">
        <div class="bot-page wider">
          @if (profile.value(); as current) {
            @if (limitedUntil(); as time) {
              <nx-note kind="wait">Telegram limita estos cambios hasta las {{ time }}</nx-note>
            } @else if (change.problem()) {
              <nx-note kind="bad">{{ problemText() }}</nx-note>
            }
            <div class="bot-profile">
              <div class="card roomy">
                <div>
                  <div class="photo-row">
                    <nx-bot-photo
 [name]="current.name"
 [stored]="current.photo"
 [chosen]="photo()" />
                    <span class="photo-actions">
                      <button class="button" type="button" [disabled]="busy()" (click)="file.click()">
                        {{ hasPhoto() ? 'Cambiar foto' : 'Subir foto' }}
                      </button>
                      <input
                        #file
                        type="file"
                        hidden
                        accept="image/jpeg,image/png,image/webp"
                        aria-label="Foto"
                        (change)="choose(file)"
                      />
                      @if (!busy() && !isSoldier()) {
                        <button class="button" type="button" (click)="useSoldier()">
                          <img class="soldier" src="/logo.svg" alt="" />
                          Usar el soldadito
                        </button>
                      }
                      @if (!busy() && hasPhoto()) {
                        <button class="button ghost" type="button" (click)="photo.set(null)">
                          Quitar foto
                        </button>
                      }
                    </span>
                  </div>
                  <span class="field-error" role="alert" [hidden]="!photoRejected()">
                    La foto debe ser JPG, PNG o WebP y pesar menos de 5 MB
                  </span>
                </div>
                <nx-text-box
                  label="Nombre"
                  [maxLength]="64"
                  [value]="current.name"
                  (valueChange)="write({ name: $event })"
                  [disabled]="busy()"
                />
                <nx-text-box
                  label="Descripción corta"
                  [maxLength]="120"
                  [value]="current.shortDescription"
                  (valueChange)="write({ shortDescription: $event })"
                  [disabled]="busy()"
                />
                <nx-text-box
                  label="Descripción"
                  [maxLength]="512"
                  [rows]="4"
                  [value]="current.description"
                  (valueChange)="write({ description: $event })"
                  [disabled]="busy()"
                />
                <nx-toggle
                  label="Se puede añadir a grupos"
                  [checked]="current.joinsGroups"
                  (checkedChange)="write({ joinsGroups: $event })"
                  [disabled]="busy()"
                />
                <div class="actions wide-only">
                  <button nxSubmit busyLabel="Guardando" [busy]="busy()" [disabled]="!ready()">
                    Guardar
                  </button>
                </div>
              </div>
              <section class="profile-preview">
                <h2 class="phone-only">Vista previa</h2>
                <div class="chat-preview centered">
                  <nx-bot-photo
 [name]="current.name"
 [stored]="current.photo"
 [chosen]="photo()" />
                  <span>
                    <strong>{{ current.name }}</strong>
                    <span class="label-sub">bot</span>
                  </span>
                  @if (current.description.trim(); as text) {
                    <p class="bubble">{{ text }}</p>
                  }
                  <span class="label-sub mono">&#64;{{ current.username }}</span>
                </div>
              </section>
            </div>
          } @else if (profile.failure()) {
            <nx-load-error (retry)="profile.load()" />
          } @else {
            <div class="card roomy" aria-busy="true">
              <span class="skeleton bot-photo"></span>
              @for (row of [1, 2, 3]; track row) {
                <span class="skeleton text short"></span>
                <span class="skeleton control"></span>
              }
            </div>
          }
        </div>
        @if (profile.value()) {
          <button
            foot
            class="phone-only"
            nxSubmit
            busyLabel="Guardando"
            [busy]="busy()"
            [disabled]="!ready()"
          >
            Guardar
          </button>
        }
      </nx-page>
    </form>
  `,
})
export class ProfilePage {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  protected readonly back = backToBot;
  protected readonly change = createChange();
  protected readonly profile = createLoader(async () => {
    const profile = await this.api.get<StoredProfile>(`${BOT_API}/profile`);
    if (profile.suggestsPhoto && this.photo() === undefined) await this.useSoldier();
    return profile;
  });
  /** Undefined while it stays as it is, and null when it goes away. */
  protected readonly photo = signal<string | null | undefined>(undefined);
  private readonly soldier = signal<string | undefined>(undefined);
  protected readonly isSoldier = computed(() => !!this.photo() && this.photo() === this.soldier());
  protected readonly hasPhoto = computed(() => {
    const photo = this.photo();
    return photo === undefined ? !!this.profile.value()?.photo : photo !== null;
  });
  private savedPhoto: string | null | undefined;
  protected readonly photoRejected = signal(false);
  private readonly limitedFor = computed(() => {
    const problem = this.change.problem();
    return problem instanceof ApiProblem && problem.details.reason === 'quota'
      ? problem.details.retryAfterSeconds
      : undefined;
  });
  protected readonly limitedUntil = computed(() => {
    const seconds = this.limitedFor();
    if (!seconds) return undefined;
    const now = new Date();
    return relativeTime(new Date(now.getTime() + seconds * 1000), now).replace('hoy, ', '');
  });
  protected readonly problemText = computed(() => problemText(this.change.problem(), 'Telegram'));
  protected readonly busy = computed(() => !!this.change.busy());
  protected readonly ready = computed(
    () => !!this.profile.value()?.name.trim() && !this.limitedUntil(),
  );

  protected write(changes: Partial<Profile>) {
    const current = this.profile.value();
    if (current) this.profile.set({ ...current, ...changes });
  }

  protected async choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const photo = await readPhoto(file);
    this.photoRejected.set(!photo);
    if (photo) this.photo.set(photo);
  }

  protected async useSoldier() {
    const photo = this.soldier() ?? (await readSoldier());
    if (!photo) return this.toasts.show('No se ha podido cargar el soldadito', 'bad');
    this.soldier.set(photo);
    this.photoRejected.set(false);
    this.photo.set(photo);
  }

  protected async save() {
    const current = this.profile.value();
    if (!current || !this.ready()) return;
    const { name, shortDescription, description, joinsGroups } = current;
    const photo = this.photo();
    const saved = await this.change.run('save', () =>
      this.api.put(`${BOT_API}/profile`, {
        name,
        shortDescription,
        description,
        joinsGroups,
        ...(photo !== this.savedPhoto && { photo: photo?.split(',')[1] ?? null }),
      }),
    );
    if (!saved) return;
    this.savedPhoto = photo;
    this.toasts.show('Perfil guardado');
  }
}
