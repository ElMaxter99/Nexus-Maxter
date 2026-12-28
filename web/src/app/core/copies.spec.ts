import { TestBed } from '@angular/core/testing';
import { Api, REQUEST_TIMEOUT } from './api';
import { Connection } from './connection';
import { Copies, isCopied } from './copies';
import { type Session, SessionStore } from './session';

const session: Session = {
  stage: 'active',
  user: { username: 'ana', email: 'ana@example.com', role: 'user' },
};
const DAY = 86_400_000;
const answer = (value: unknown, status = 200) =>
  vi.stubGlobal('fetch', async () => Response.json(value, { status }));
const cutOff = () =>
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch');
  });

describe('isCopied', () => {
  it.each([
    '/projects',
    '/projects/shop',
    '/projects/shop/history',
    '/components/web',
    '/components/web/history?environment=pro',
    '/components/web/history/v1.3.0',
    '/components/web/operations',
    '/schedules/one',
    '/rules',
    '/libraries',
  ])('keeps %s', (path) => expect(isCopied(path)).toBe(true));

  it.each([
    '/account',
    '/account/sessions',
    '/admin/users',
    '/auth/session',
    '/connections',
    '/connections/npm/packages',
    '/operations/one',
    '/projects/shop/history?search=mapa',
    '/operations/one/log?stage=build',
    '/components/web/branches',
    '/schedules/targets',
  ])('never keeps %s', (path) => expect(isCopied(path)).toBe(false));
});

describe('Copies', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const signIn = () => TestBed.inject(Copies).keepFor(session);
  const seeProjects = async () => {
    signIn();
    answer(['Tienda']);
    await TestBed.inject(Api).get('/projects');
  };

  it('shows what was last seen when Nexus does not answer', async () => {
    await seeProjects();
    cutOff();
    expect(await TestBed.inject(Api).get('/projects')).toEqual(['Tienda']);
    expect(TestBed.inject(Connection).away()).toBe(true);
    expect(TestBed.inject(Connection).dataFrom()).toBeInstanceOf(Date);
    await expect(TestBed.inject(Api).get('/libraries')).rejects.toMatchObject({ code: 'offline' });
  });

  it('takes a failure of the host as not answering, and one of a provider as an answer', async () => {
    await seeProjects();
    answer({ code: 'providerRejected' }, 502);
    await expect(TestBed.inject(Api).get('/projects')).rejects.toMatchObject({
      code: 'providerRejected',
    });
    expect(TestBed.inject(Connection).away()).toBe(false);
    vi.stubGlobal('fetch', async () => new Response('error code: 522', { status: 522 }));
    expect(await TestBed.inject(Api).get('/projects')).toEqual(['Tienda']);
  });

  it('forgets everything after a week without connection', async () => {
    await seeProjects();
    vi.useFakeTimers({ now: Date.now() + 7 * DAY + 1_000, toFake: ['Date'] });
    const copies = TestBed.inject(Copies);
    expect(copies.find('/projects')).toBeUndefined();
    expect(copies.expired()).toBe(true);
    expect(copies.summary()).toBeUndefined();
  });

  it('erases the copy when the session is closed from another device', async () => {
    await seeProjects();
    answer({ code: 'signedOut' }, 401);
    await TestBed.inject(SessionStore).load();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('does not keep an answer that arrives once the session is over', async () => {
    signIn();
    let respond = (_: Response) => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (respond = resolve)));
    const reading = TestBed.inject(Api).get('/projects');
    TestBed.inject(SessionStore).clear();
    respond(Response.json(['Tienda']));
    await reading;
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('erases the copy of someone else and keeps none of a superadmin', async () => {
    await seeProjects();
    const copies = TestBed.inject(Copies);
    copies.keepFor({ ...session, user: { ...session.user, username: 'luis' } });
    expect(copies.find('/projects')).toBeUndefined();
    copies.keepFor({ ...session, user: { ...session.user, role: 'superadmin' } });
    expect(copies.owner()).toBeUndefined();
  });

  it('keeps nothing once it is turned off', async () => {
    await seeProjects();
    TestBed.inject(Copies).disable();
    await TestBed.inject(Api).get('/projects');
    expect(TestBed.inject(Copies).summary()).toBeUndefined();
    TestBed.inject(Copies).enable(session);
    await TestBed.inject(Api).get('/projects');
    expect(TestBed.inject(Copies).summary()).toBeDefined();
  });

  it('opens without connection as who was signed in', async () => {
    await seeProjects();
    cutOff();
    const store = TestBed.inject(SessionStore);
    expect(await store.load()).toEqual({
      stage: 'active',
      user: { username: 'ana', email: null, role: 'user' },
    });
  });

  it('makes room by dropping the oldest', () => {
    signIn();
    const copies = TestBed.inject(Copies);
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const id of ['one', 'two', 'three']) {
      vi.advanceTimersByTime(1_000);
      copies.save(`/projects/${id}`, 'x'.repeat(900_000), 'ana');
    }
    expect(copies.find('/projects/one')).toBeUndefined();
    expect(copies.find('/projects/three')).toBeDefined();
  });

  it('does not take a slow answer for a lost connection', async () => {
    TestBed.overrideProvider(REQUEST_TIMEOUT, { useValue: 5 });
    signIn();
    vi.stubGlobal(
      'fetch',
      (_: string, { signal }: RequestInit) =>
        new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason))),
    );
    await expect(TestBed.inject(Api).get('/projects')).rejects.toMatchObject({ code: 'offline' });
    expect(TestBed.inject(Connection).away()).toBe(false);
    expect(TestBed.inject(Connection).doubted()).toBe(1);
  });
});
