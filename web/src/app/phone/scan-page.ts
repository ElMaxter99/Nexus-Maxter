import { Component, DestroyRef, type ElementRef, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Page } from '../shell/page';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { accessCodeIn, approvalPath } from './access-link';
import { readCamera } from './camera';

@Component({
  imports: [Icon, Note, Page],
  template: `
    <nx-page
      heading="Entrar en un ordenador"
      close="/settings/account"
      [class.camera-page]="state() !== 'denied' && state() !== 'failed'"
      [task]="true"
    >
      @if (state() === 'denied' || state() === 'failed') {
        <div class="empty approval-result" role="alert">
          <span class="emblem plain"><nx-icon name="camera" [size]="32" /></span>
          <h2>
            {{ state() === 'denied' ? 'Sin permiso para usar la cámara' : 'Algo ha fallado' }}
          </h2>
          <button class="button" type="button" (click)="open()">
            <nx-icon name="retry" [size]="18" />
            Reintentar
          </button>
        </div>
      } @else {
        @if (state() === 'foreign') {
          <nx-note kind="bad">Este QR no es de Nexus</nx-note>
        }
        <div class="viewfinder">
          <video #video muted playsinline aria-hidden="true"></video>
          <i></i><i></i><i></i><i></i>
          @if (state() === 'opening') {
            <span role="status" aria-label="Abriendo la cámara">
              <nx-icon name="spinner" [size]="32" />
            </span>
          } @else {
            <span class="scan-line"></span>
          }
        </div>
      }
    </nx-page>
  `,
})
export class ScanPage {
  private readonly router = inject(Router);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  protected readonly state = signal<'opening' | 'reading' | 'foreign' | 'denied' | 'failed'>(
    'opening',
  );
  private reading?: AbortController;

  constructor() {
    const followVisibility = () => {
      if (document.hidden) this.reading?.abort();
      else if (this.reading?.signal.aborted) this.open();
    };
    document.addEventListener('visibilitychange', followVisibility);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', followVisibility);
      this.reading?.abort();
    });
    this.open();
  }

  protected open() {
    this.state.set('opening');
    // The timeout leaves Angular time to draw the video again after a failure.
    setTimeout(() => this.read());
  }

  private async read() {
    const video = this.video()?.nativeElement;
    if (!video) return;
    this.reading?.abort();
    const reading = new AbortController();
    this.reading = reading;
    try {
      await readCamera(video, (text) => this.found(text), reading.signal);
      if (!reading.signal.aborted) this.state.set('reading');
    } catch (error) {
      if (reading.signal.aborted) return;
      const denied = error instanceof DOMException && error.name === 'NotAllowedError';
      this.state.set(denied ? 'denied' : 'failed');
    }
  }

  private found(text: string) {
    const code = accessCodeIn(text);
    if (!code) return this.state.set('foreign');
    this.reading?.abort();
    void this.router.navigateByUrl(approvalPath(code), { replaceUrl: true });
  }
}
