import { badgeOfRun, noteOfRun, outcomeOf, type Run, stepsOf } from './run';
import {
  dayName,
  fullDate,
  lastRunOf,
  missedText,
  nextMoment,
  pastMoment,
  type Schedule,
  stateOf,
  summary,
  waitingText,
} from './schedule';

const now = new Date('2026-12-24T09:00:00Z');
const once: Schedule = {
  id: 'one',
  componentId: 'api',
  component: 'Tienda · API',
  target: 'server',
  environment: 'pro',
  action: 'deploy',
  level: null,
  deployTime: null,
  run: null,
  release: { kind: 'version', commit: 'a'.repeat(40), version: 'v1.30.0' },
  date: '2026-12-26',
  time: '10:00',
  repeat: 'once',
  requireCi: true,
  requirePre: true,
  requireIdle: true,
  requireApproval: false,
  status: 'active',
  nextRunAt: '2026-12-26T09:00:00Z',
  blockedBy: [],
  waitingUntil: null,
  lastRun: null,
  checksUrl: null,
};
const weekly: Schedule = {
  ...once,
  repeat: 'weekly',
  date: '2026-12-28',
  nextRunAt: '2026-12-28T09:00:00Z',
};

describe('schedules', () => {
  it('say when they run', () => {
    expect(summary(once, now)).toBe('26 dic, 10:00');
    expect(summary(weekly, now)).toBe('Cada lunes, 10:00');
    expect(nextMoment(weekly, now)).toBe('Lunes, 10:00');
    expect(fullDate('2026-12-28', '03:00')).toBe('Lunes, 28 dic, 03:00');
  });

  it('count the days in Madrid', () => {
    const lateInMadrid = new Date('2026-12-24T23:30:00Z');
    expect(dayName('2026-12-25T08:00:00Z', lateInMadrid)).toBe('hoy');
    expect(dayName('2026-12-26T08:00:00Z', lateInMadrid)).toBe('mañana');
  });

  it.each([
    [once, { kind: 'ok', label: 'Listo' }],
    [weekly, { kind: 'ok', label: 'Próximo: lunes' }],
    [
      { ...once, status: 'paused' as const },
      { kind: 'off', label: 'En pausa' },
    ],
    [
      { ...once, status: 'blocked' as const, blockedBy: ['ciFailed' as const] },
      { kind: 'bad', label: 'CI con fallos' },
    ],
  ])('have a state', (schedule, expected) => {
    expect(stateOf(schedule, now)).toEqual(expected);
  });

  it('tell what they wait for', () => {
    const waiting: Schedule = {
      ...once,
      blockedBy: ['ciRunning'],
      waitingUntil: '2026-12-24T02:30:00Z',
    };
    expect(stateOf(waiting, now)).toEqual({ kind: 'wait', label: 'CI en curso' });
    expect(waitingText(waiting)).toBe('Esperando a la CI hasta las 03:30');
  });

  it.each([
    ['2026-12-24T19:00:00Z', 'Desplegará a las 20:00'],
    ['2026-12-25T07:00:00Z', 'Desplegará mañana a las 08:00'],
    ['2026-12-28T07:00:00Z', 'Desplegará el lunes a las 08:00'],
  ])('tell when the rules let them deploy', (waitingUntil, expected) => {
    const moved: Schedule = { ...once, blockedBy: ['hours'], waitingUntil };
    expect(waitingText(moved, now)).toBe(expected);
    expect(stateOf(moved, now)).toEqual({ kind: 'wait', label: 'Fuera de horario' });
  });

  it('tell why a day was missed', () => {
    const missed: Schedule = {
      ...weekly,
      blockedBy: ['ciFailed', 'weekend'],
      lastRun: { at: '2026-12-24T06:00:00Z', outcome: 'blocked' },
    };
    expect(missedText(missed, now)).toBe('Hoy no se ha desplegado: CI con fallos, Fin de semana');
    expect(lastRunOf(missed, now)).toEqual({ kind: 'bad', label: 'Hoy, 07:00' });
    expect(missedText(once, now)).toBeUndefined();
  });

  it('tell when something happened', () => {
    expect(pastMoment('2026-12-24T07:03:00Z', now)).toBe('Hoy, 08:03');
    expect(pastMoment('2026-12-23T07:03:00Z', now)).toBe('Ayer, 08:03');
    expect(pastMoment('2026-12-18T07:03:00Z', now)).toBe('Viernes, 08:03');
    expect(pastMoment('2026-12-17T07:03:00Z', now)).toBe('17 dic, 08:03');
  });

  it('say both times when the deployment has its own', () => {
    expect(summary({ ...weekly, deployTime: '11:00' }, now)).toBe('Cada lunes, 10:00 y 11:00');
    expect(summary({ ...once, deployTime: '11:00' }, now)).toBe('26 dic, 10:00 y 11:00');
  });
});

describe('the version of a schedule', () => {
  const run: Run = {
    id: 'run',
    action: 'both',
    environment: 'pro',
    state: 'waiting',
    unfinished: true,
    plannedAt: '2026-12-28T07:00:00Z',
    deployAt: '2026-12-28T08:00:00Z',
    taggedAt: '2026-12-28T07:01:00Z',
    tag: 'v2.11.0',
    previousTag: 'v2.10.2',
    movedFrom: null,
    movedBy: null,
    reason: null,
    branches: null,
    staging: null,
    deployment: null,
    rollback: null,
    returnTo: null,
  };
  const both = { action: 'both', requirePre: true } as const;
  const details = (changes: Partial<Run>) =>
    stepsOf({ ...run, ...changes }, both).map(({ status, detail }) => `${status} ${detail}`);

  it('takes the place of the next day while it lasts', () => {
    expect(stateOf({ ...weekly, run }, now).label).toBe('Desplegará a las 09:00');
    const over = { ...run, state: 'deployed', unfinished: false } as const;
    expect(stateOf({ ...weekly, run: over }, now).label).toBe('Próximo: lunes');
  });

  it('goes step by step', () => {
    expect(details({ state: 'creating', taggedAt: null, reason: 'ciRunning' })).toEqual([
      'running Esperando a la CI',
      'waiting ',
      'waiting 09:00',
    ]);
    expect(details({ state: 'failed', taggedAt: null, reason: 'conflict' })).toEqual([
      'failed 08:00',
      'waiting No',
      'waiting No',
    ]);
    expect(details({ state: 'failed', reason: 'weekend' }).at(-1)).toBe('failed 09:00');
  });

  it('waits for another day when the rules move it', () => {
    const moved = {
      ...run,
      deployAt: '2026-12-29T07:00:00Z',
      movedFrom: '2026-12-28T20:00:00Z',
      movedBy: 'hours',
    } as const;
    expect(stepsOf(moved, both).slice(-2)).toEqual([
      { name: 'Lunes, 21:00', status: 'waiting', detail: 'Fuera de horario' },
      { name: 'Desplegar en PRO', status: 'approval', detail: 'Martes, 08:00' },
    ]);
    const unborn = { ...moved, taggedAt: null, tag: null };
    expect(stepsOf(unborn, { ...both, requirePre: false })[0]).toEqual({
      name: 'Crear versión',
      status: 'waiting',
      detail: 'Martes, 08:00',
    });
    expect(badgeOfRun({ ...run, state: 'replaced' }).label).toBe('Sustituida');
  });

  it('tells why it stopped', () => {
    const failed = { ...run, state: 'failed', taggedAt: null } as const;
    expect(noteOfRun({ ...failed, reason: 'conflict', branches: ['develop', 'main'] })?.text).toBe(
      'v2.11.0 no se ha creado: develop choca con main',
    );
    expect(noteOfRun({ ...failed, tag: null, reason: 'missed' })?.text).toBe(
      'La versión no se ha creado: Nexus no estaba activo',
    );
    expect(outcomeOf({ ...failed, reason: 'conflict' }).label).toBe('Conflicto');
  });

  it('is only a deployment when nothing had to be created', () => {
    const deploy = {
      ...run,
      action: 'deploy',
      environment: 'pre',
      state: 'failed',
      tag: 'main',
      taggedAt: null,
      deployAt: null,
    } as const;
    expect(stepsOf(deploy, both)).toEqual([
      { name: 'Desplegar en PRE', status: 'failed', detail: '08:00' },
    ]);
    expect(noteOfRun({ ...deploy, reason: 'ciFailed' })?.text).toBe(
      'main no se ha desplegado: CI con fallos',
    );
    expect(outcomeOf(deploy).label).toBe('Fallida');
  });
});
