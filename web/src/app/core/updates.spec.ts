import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { Api } from './api';
import { PAGE_COPY } from './page-copy';
import { Toasts } from './toasts';
import { Unfinished } from './unfinished';
import { Updates } from './updates';
import { version } from './version';

const HOUR = 60 * 60_000;

function open({ stored = true, old = false, busy = false, typed = false } = {}) {
  const events = new Subject<unknown>();
  const versionUpdates = new Subject<{ type: string }>();
  const unrecoverable = new Subject<void>();
  const worker = {
    isEnabled: stored,
    versionUpdates,
    unrecoverable,
    checkForUpdate: vi.fn(async () => false),
    activateUpdate: vi.fn(async () => old),
  };
  const page = {
    stored,
    reload: vi.fn(),
    erase: vi.fn(async () => {}),
    isOld: vi.fn(async () => old),
  };
  const unfinished = { any: vi.fn((_: { leftAlone: boolean }) => busy), isWritten: () => typed };
  const server = signal({ version });
  const outdated = signal(false);
  const releaseOutdated = vi.fn(() => outdated.set(false));
  TestBed.configureTestingModule({
    providers: [
      { provide: SwUpdate, useValue: worker },
      { provide: PAGE_COPY, useValue: page },
      { provide: Unfinished, useValue: unfinished },
      { provide: Api, useValue: { server, outdated, releaseOutdated } },
      { provide: Router, useValue: { events } },
    ],
  });
  const updates = TestBed.inject(Updates);
  const navigate = () => events.next(new NavigationEnd(1, '/', '/'));
  const refuse = () => {
    outdated.set(true);
    TestBed.tick();
  };
  return {
    updates,
    server,
    worker,
    page,
    unfinished,
    navigate,
    versionUpdates,
    unrecoverable,
    refuse,
    releaseOutdated,
  };
}

function setHidden(hidden: boolean) {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('Updates', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const pass = (time = 2_000) => vi.advanceTimersByTimeAsync(time);

  it('leaves the page alone when it is the latest', async () => {
    const { updates, page } = open();
    await pass();
    expect(updates.status()).toBe('idle');
    expect(page.reload).not.toHaveBeenCalled();
  });

  it.each([true, false])('updates on opening, with the page stored: %s', async (stored) => {
    const { updates, page } = open({ stored, old: true });
    await pass(500);
    expect(updates.status()).toBe('updating');
    await pass();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('updates a tab that comes back after days', async () => {
    const { worker, page, unfinished } = open();
    await pass();
    setHidden(true);
    await pass(240 * HOUR);
    worker.activateUpdate.mockResolvedValue(true);
    setHidden(false);
    await pass();
    expect(unfinished.any).toHaveBeenLastCalledWith({ leftAlone: true });
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('updates as soon as another version of Nexus answers', async () => {
    const { server, worker, page } = open();
    await pass(15_000);
    worker.activateUpdate.mockResolvedValue(true);
    server.set({ version: 'v0.0.0' });
    TestBed.tick();
    await pass();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('waits for the work in progress and updates on leaving it', async () => {
    const { updates, worker, page, unfinished, navigate } = open({ old: true, busy: true });
    await pass();
    expect(updates.status()).toBe('idle');
    expect(worker.activateUpdate).not.toHaveBeenCalled();
    unfinished.any.mockReturnValue(false);
    navigate();
    await pass();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('does not reload again and again', async () => {
    sessionStorage.setItem('nexus.reloaded-at', `${Date.now()}`);
    const { updates, page } = open({ old: true });
    await pass();
    expect(page.reload).not.toHaveBeenCalled();
    expect(updates.status()).toBe('idle');
  });

  it('gives the page back when the download takes too long', async () => {
    const { updates, worker, versionUpdates } = open();
    await pass();
    setHidden(true);
    await pass(HOUR);
    worker.checkForUpdate.mockReturnValue(new Promise(() => {}));
    setHidden(false);
    versionUpdates.next({ type: 'VERSION_DETECTED' });
    expect(updates.status()).toBe('updating');
    await pass(10_000);
    expect(updates.status()).toBe('idle');
  });

  it('gives the page back when something is typed during the download', async () => {
    const { updates, worker, unfinished, versionUpdates } = open();
    await pass();
    setHidden(true);
    await pass(HOUR);
    worker.checkForUpdate.mockReturnValue(new Promise(() => {}));
    setHidden(false);
    versionUpdates.next({ type: 'VERSION_DETECTED' });
    unfinished.any.mockReturnValue(true);
    versionUpdates.next({ type: 'VERSION_READY' });
    await pass(0);
    expect(updates.status()).toBe('idle');
    expect(worker.activateUpdate).toHaveBeenCalledOnce();
  });

  it('updates at once when Nexus refuses a change', async () => {
    const { updates, worker, page, refuse } = open({ busy: true });
    await pass();
    refuse();
    expect(updates.status()).toBe('updating');
    await pass();
    expect(worker.activateUpdate).toHaveBeenCalledOnce();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('asks before losing what was typed, and gives it back when dismissed', async () => {
    const { updates, page, refuse, releaseOutdated } = open({ typed: true });
    await pass();
    refuse();
    expect(updates.status()).toBe('asking');
    updates.dismiss();
    expect(releaseOutdated).toHaveBeenCalledOnce();
    expect(updates.status()).toBe('idle');
    refuse();
    void updates.updateNow();
    await pass();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('says so when the version it needs does not arrive', async () => {
    const { updates, worker, page, refuse } = open();
    await pass();
    worker.checkForUpdate.mockReturnValue(new Promise(() => {}));
    refuse();
    await pass(10_000);
    expect(updates.status()).toBe('failed');
    expect(page.reload).not.toHaveBeenCalled();
  });

  it.each([
    ['v0.0.1', 'idle', 'Actualizado. Vuelve a intentarlo'],
    [version, 'failed', undefined],
  ])('coming back from %s ends %s', (before, status, text) => {
    sessionStorage.setItem('nexus.required-from', before);
    const { updates } = open();
    expect(updates.status()).toBe(status);
    expect(TestBed.inject(Toasts).current()?.text).toBe(text);
    expect(sessionStorage.getItem('nexus.required-from')).toBeNull();
  });

  it('repairs a broken copy once and then says so', async () => {
    const { updates, page, unrecoverable } = open();
    await pass();
    unrecoverable.next();
    await pass();
    expect(page.erase).toHaveBeenCalledOnce();
    expect(page.reload).toHaveBeenCalledOnce();

    TestBed.resetTestingModule();
    const again = open();
    await pass();
    again.unrecoverable.next();
    await pass();
    expect(again.updates.status()).toBe('failed');
    expect(updates.status()).toBe('updating');
  });
});
