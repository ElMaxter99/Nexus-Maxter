import {
  componentLabel,
  type State,
  stateBadge,
  summaryBadges,
  targetsOf,
  versionLabel,
} from './project-details';

const summary = (state: State, checkFailure: string | null = null) => ({ state, checkFailure });

describe('project details', () => {
  it('tells which project a component belongs to, without repeating it', () => {
    expect(componentLabel('Tienda', 'API')).toBe('Tienda · API');
    expect(componentLabel('Tienda', 'tienda-api')).toBe('tienda-api');
  });

  it('names a version by its tag, its number in production or its commit', () => {
    const deployment = { version: null, number: 48, commit: 'a41c9e2f00' };
    expect(versionLabel({ ...deployment, version: 'v2.1.0' }, 'pro')).toBe('v2.1.0');
    expect(versionLabel(deployment, 'pro')).toBe('N.º 48');
    expect(versionLabel(deployment, 'pre')).toBe('a41c9e2');
    expect(versionLabel({ version: null, number: null, commit: null }, 'pro')).toBe('Manual');
  });

  it('says what each state needs', () => {
    expect(stateBadge({ kind: 'pending', commits: 3 }).label).toBe('3 por desplegar');
    expect(stateBadge({ kind: 'awaitingApproval' }).label).toBe('Por aprobar');
    expect(stateBadge({ kind: 'upToDate' })).toEqual({ kind: 'ok', label: 'Al día' });
  });

  it('adds up the components of a project', () => {
    expect(
      summaryBadges([
        summary({ kind: 'pending', commits: 3 }),
        summary({ kind: 'diverged', commits: 1 }),
        summary({ kind: 'failed' }),
        summary({ kind: 'upToDate' }, 'unreachable'),
      ]).map(({ label }) => label),
    ).toEqual(['1 fallo', '4 por desplegar', '1 sin datos']);
    expect(summaryBadges([summary({ kind: 'upToDate' })])[0]?.label).toBe('Correcto');
    expect(summaryBadges([])).toEqual([]);
  });

  it('lists each kind of target once, always in the same order', () => {
    const targets = (['npm', 'vercel', 'server', 'npm'] as const).map((target) => ({ target }));
    expect(targetsOf(targets)).toEqual(['server', 'vercel', 'npm']);
  });
});
