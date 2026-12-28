import { type Activity, describeSituation } from './activity';

const START = '2026-12-28T12:00:00Z';
const after = (minutes: number, seconds = 0) => Date.parse(START) + (minutes * 60 + seconds) * 1000;
const known = { hasChanges: true, usualCi: 1020, latest: 'v1.5.0 desplegada', now: after(6, 12) };
const ci = (changes: object = {}): Activity => ({
  deployment: null,
  ci: {
    commit: 'a'.repeat(40),
    status: 'running',
    startedAt: START,
    finishedAt: null,
    failed: [],
    ...changes,
  },
});

describe('the situation of Nexus', () => {
  it('is busy with the CI of what has no version yet', () => {
    expect(describeSituation(ci(), known)).toMatchObject({
      state: 'busy',
      dot: 'running',
      reason: 'CI de master en curso',
      detail: '6 min 12 s · Quedan unos 11 min',
      percent: 36,
      link: ['/nexus/new'],
    });
    expect(
      describeSituation(ci({ status: 'queued' }), { ...known, now: after(0, 20) }),
    ).toMatchObject({ reason: 'CI de master en cola', detail: '20 s · Suele tardar 17 min' });
    expect(describeSituation(ci(), { ...known, now: after(24, 40) })).toMatchObject({
      dot: 'late',
      reason: 'CI de master lenta',
      detail: '24 min 40 s · Suele tardar 17 min',
      late: true,
    });
  });

  it('is free when no version waits for that CI', () => {
    expect(describeSituation(ci(), { ...known, hasChanges: false })).toMatchObject({
      state: 'free',
      detail: 'v1.5.0 desplegada',
      link: null,
    });
    const passed = ci({ status: 'passed', finishedAt: START });
    expect(describeSituation(passed, known)).toMatchObject({
      state: 'free',
      detail: 'CI en verde · Hace 6 min',
    });
  });

  it('is blocked by a CI that has not ended well', () => {
    const failed = ci({ status: 'failed', finishedAt: START, failed: ['safari'] });
    expect(describeSituation(failed, known)).toMatchObject({
      state: 'blocked',
      reason: 'CI de master con fallos',
      detail: 'Hace 6 min · Safari',
      percent: null,
    });
    expect(describeSituation(ci({ status: 'cancelled', finishedAt: START }), known)).toMatchObject({
      reason: 'CI de master cortada',
      detail: 'Hace 6 min',
    });
  });

  it('is busy with a deployment before anything else', () => {
    const phases = (['check', 'prepare', 'database', 'publish', 'verify'] as const).map(
      (name, index) => ({
        name,
        status: index < 2 ? ('succeeded' as const) : ('waiting' as const),
      }),
    );
    const deployment = {
      id: '9',
      version: 'v1.6.0',
      returning: false,
      phases,
      startedAt: START,
      usual: 70,
    };
    const now = after(0, 30);
    expect(describeSituation({ ...ci(), deployment }, { ...known, now })).toMatchObject({
      state: 'busy',
      reason: 'Desplegando v1.6.0',
      detail: 'Paso 3 de 5 · Queda 1 min',
      percent: 50,
      link: ['/nexus/deployments', '9'],
    });
    expect(
      describeSituation(
        { ci: null, deployment: { ...deployment, returning: true } },
        { ...known, now: after(3) },
      ),
    ).toMatchObject({ reason: 'Volviendo a v1.6.0', detail: 'Paso 3 de 5' });
  });
});
