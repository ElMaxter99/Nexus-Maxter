import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { homeOf, type Session, SessionStore } from './session';

const session = (changes: Partial<Session>): Session => ({
  stage: 'active',
  user: { username: 'maxter', email: 'maxter@example.com', role: 'user' },
  ...changes,
});

describe('homeOf', () => {
  const superadmin = { username: 'admin', email: 'admin@example.com', role: 'superadmin' } as const;

  it.each([
    [null, '/login'],
    [session({ stage: 'secondFactor' }), '/second-factor'],
    [session({ stage: 'newPassword' }), '/new-password'],
    [session({ stage: 'changePassword' }), '/change-password'],
    [session({}), '/projects'],
    [session({ user: superadmin }), '/users'],
    [
      session({ stage: 'setup', missing: { password: true, secondFactor: true } }),
      '/setup/password',
    ],
    [
      session({
        stage: 'setup',
        missing: { password: false, secondFactor: true },
        emailVerified: true,
      }),
      '/setup/second-factor',
    ],
    [
      session({
        stage: 'setup',
        missing: { password: false, secondFactor: true },
        emailVerified: false,
      }),
      '/setup/app',
    ],
    [
      session({
        stage: 'setup',
        user: superadmin,
        missing: { password: false, secondFactor: true },
        emailVerified: true,
      }),
      '/setup/app',
    ],
  ])('sends %j to %s', (current, path) => {
    expect(homeOf(current)).toBe(path);
  });
});

describe('SessionStore', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('tells being signed out from being offline', async () => {
    const store = TestBed.inject(SessionStore);
    vi.stubGlobal('fetch', async () => Response.json({ code: 'signedOut' }, { status: 401 }));
    expect(await store.load()).toBeNull();
    expect(store.unreachable()).toBe(false);

    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(store.enter()).rejects.toMatchObject({ code: 'offline' });
    expect(store.unreachable()).toBe(true);
  });

  it('asks the server once', async () => {
    const request = vi.fn(async () => Response.json(session({})));
    vi.stubGlobal('fetch', request);
    const store = TestBed.inject(SessionStore);
    await Promise.all([store.load(), store.load()]);
    expect(store.current()?.user.username).toBe('maxter');
    expect(request).toHaveBeenCalledOnce();
  });

  it('goes to the login when it is over', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    vi.stubGlobal('fetch', async () => new Response(null, { status: 204 }));
    const store = TestBed.inject(SessionStore);
    await store.leave();
    expect(navigate).toHaveBeenCalledWith('/login');
    expect(store.endedElsewhere()).toBe(false);
    await store.forget();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(store.endedElsewhere()).toBe(true);
  });
});
