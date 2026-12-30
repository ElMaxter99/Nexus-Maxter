import {
  afterNextRender,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { readCamera } from '../phone/camera';
import { Icon } from '../ui/icon';
import { Note } from '../ui/note';
import { linkIn } from './link';

type State = 'opening' | 'reading' | 'read' | 'foreign' | 'denied' | 'failed';

const texts: Record<State, string> = {
  opening: 'Abriendo la cámara',
  reading: 'Apunta al QR de la terminal',
  read: 'QR leído',
  foreign: 'Este QR no es de Nexus',
  denied: 'Nexus no puede usar la cámara',
  failed: 'La cámara no funciona',
};
const SEEN = 500;

@Component({
  selector: 'nx-link-camera',
  imports: [Icon, Note],
  template: `
    @if (state() === 'denied' || state() === 'failed') {
      <nx-note kind="wait" icon="camera">{{ texts[state()] }}</nx-note>
      <div class="connect-actions">
        <button class="button primary" type="button" (click)="typed.emit()">Escribir código</button>
        <button class="button" type="button" (click)="open()">
          <nx-icon name="retry" [size]="18" />
          Reintentar
        </button>
      </div>
    } @else if (state() === 'foreign') {
      <nx-note kind="bad">{{ texts.foreign }}</nx-note>
      <div class="connect-actions">
        <button class="button primary" type="button" (click)="open()">Escanear otra vez</button>
      </div>
    } @else {
      <div class="link-camera">
        <div class="link-camera-bar phone-only">
          <button class="icon-button" type="button" aria-label="Cerrar" (click)="closed.emit()">
            <nx-icon name="close" [size]="24" />
          </button>
          @if (light()) {
            <button class="icon-button" type="button" aria-label="Linterna" [attr.aria-pressed]="isLit()" (click)="switchLight()">
              <nx-icon name="light" [size]="24" />
            </button>
          }
        </div>
        <div class="viewfinder" [class.read]="state() === 'read'">
          <video #video muted playsinline aria-hidden="true"></video>
          <i></i><i></i><i></i><i></i>
          @if (state() === 'opening') {
            <nx-icon name="spinner" [size]="32" />
          } @else if (state() === 'reading') {
            <span class="scan-line"></span>
          }
        </div>
        <strong role="status">
          @if (state() === 'read') {
            <nx-icon name="check" [size]="20" [weight]="2.25" />
          }
          {{ texts[state()] }}
        </strong>
        <button class="button" type="button" (click)="typed.emit()">Escribir código</button>
      </div>
    }
  `,
})
export class LinkCamera {
  readonly found = output<{ id: string; key: string }>();
  readonly typed = output<void>();
  readonly closed = output<void>();
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  protected readonly texts = texts;
  protected readonly state = signal<State>('opening');
  protected readonly light = signal<MediaStreamTrack | undefined>(undefined);
  protected readonly isLit = signal(false);
  private reading?: AbortController;

  constructor() {
    const followVisibility = () => {
      if (document.hidden) this.reading?.abort();
      else if (this.reading?.signal.aborted && this.state() !== 'read') this.open();
    };
    document.addEventListener('visibilitychange', followVisibility);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', followVisibility);
      this.reading?.abort();
    });
    afterNextRender(() => this.open());
  }

  protected open() {
    this.state.set('opening');
    // The timeout leaves Angular time to draw the video again after a failure.
    setTimeout(() => this.read());
  }

  protected async switchLight() {
    const isLit = !this.isLit();
    try {
      await this.light()?.applyConstraints({ advanced: [{ torch: isLit } as object] });
      this.isLit.set(isLit);
    } catch {
      this.light.set(undefined);
    }
  }

  private async read() {
    const video = this.video()?.nativeElement;
    if (!video) return;
    this.reading?.abort();
    const reading = new AbortController();
    this.reading = reading;
    try {
      await readCamera(video, (text) => this.see(text), reading.signal);
      if (reading.signal.aborted) return;
      this.state.set('reading');
      this.light.set(findLight(video));
      this.isLit.set(false);
    } catch (error) {
      if (reading.signal.aborted) return;
      const denied = error instanceof DOMException && error.name === 'NotAllowedError';
      this.state.set(denied ? 'denied' : 'failed');
    }
  }

  private see(text: string) {
    if (this.state() === 'read') return;
    const link = linkIn(text);
    if (!link) {
      this.reading?.abort();
      this.state.set('foreign');
      return;
    }
    this.state.set('read');
    setTimeout(() => {
      this.reading?.abort();
      this.found.emit(link);
    }, SEEN);
  }
}

function findLight({ srcObject }: HTMLVideoElement) {
  const [track] = srcObject instanceof MediaStream ? srcObject.getVideoTracks() : [];
  const abilities = track?.getCapabilities?.() as { torch?: boolean } | undefined;
  return abilities?.torch ? track : undefined;
}
