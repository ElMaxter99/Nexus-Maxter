import { TestBed } from '@angular/core/testing';
import { Accounts } from './accounts';

const maxter = { username: 'maxter', email: 'maxter@example.com', role: 'user' } as const;
const admin = { username: 'admin', email: 'admin@example.com', role: 'superadmin' } as const;

describe('Accounts', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('remembers each account and the last page it was on', () => {
    const accounts = TestBed.inject(Accounts);
    accounts.enter(maxter);
    accounts.leavePlace('/libraries');
    accounts.leavePlace('/accounts/add');
    accounts.enter(admin);
    accounts.enter(maxter);

    expect(accounts.known()).toMatchObject([maxter, admin]);
    expect(accounts.placeOf('maxter')).toBe('/libraries');
    expect(accounts.placeOf('admin')).toBeUndefined();
  });

  it('tells which sessions are still open', async () => {
    const accounts = TestBed.inject(Accounts);
    accounts.enter(maxter);
    accounts.enter(admin);
    expect(accounts.stateOf(maxter)).toBe('unknown');

    vi.stubGlobal('fetch', async () => Response.json([admin]));
    await accounts.load();
    expect(accounts.stateOf(admin)).toBe('current');
    expect(accounts.stateOf(maxter)).toBe('expired');

    vi.stubGlobal('fetch', async () => Response.json([admin, maxter]));
    await accounts.load();
    expect(accounts.stateOf(maxter)).toBe('open');
  });

  it('starts empty when what was kept cannot be read', () => {
    localStorage.setItem('nexus.accounts', '{');
    expect(TestBed.inject(Accounts).known()).toEqual([]);
  });
});
