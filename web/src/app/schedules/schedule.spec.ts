import {
  dayName,
  fullDate,
  lastRunOf,
  missedText,
  nextMoment,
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
    expect(summary(weekly, now)).toBe('Cada semana, 10:00');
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
});
