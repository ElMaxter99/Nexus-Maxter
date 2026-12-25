import { ApiProblem } from './api';
import { displayName, fullDay, onDay, problemText, relativeDay, relativeTime } from './text';

const now = new Date(2026, 11, 23, 9, 30);

describe('text', () => {
  it('capitalises user names', () => {
    expect(displayName('maxter')).toBe('Maxter');
  });

  it.each([
    [new Date(2026, 11, 23, 0, 5), 'hoy'],
    [new Date(2026, 11, 22, 23, 59), 'ayer'],
    [new Date(2026, 9, 12), '12 oct'],
    [new Date(2025, 9, 12), '12 oct 2025'],
    [new Date(2026, 11, 24, 23, 59), 'mañana'],
  ])('says %s as %s', (date, expected) => {
    expect(relativeDay(date, now)).toBe(expected);
  });

  it('puts the article before a date', () => {
    expect(onDay(new Date(2026, 10, 12), now)).toBe('el 12 nov');
    expect(onDay(new Date(2026, 11, 22), now)).toBe('ayer');
  });

  it('writes the whole date, even within the year', () => {
    expect(fullDay(new Date(2026, 11, 31))).toBe('31 dic 2026');
  });

  it('adds the time', () => {
    expect(relativeTime(new Date(2026, 11, 22, 19, 40), now)).toBe('ayer, 19:40');
  });

  it.each([
    [new ApiProblem('invalidCode', { attemptsLeft: 1 }), 'Código incorrecto. Queda 1 intento'],
    [new ApiProblem('invalidCode', { attemptsLeft: 4 }), 'Código incorrecto. Quedan 4 intentos'],
    [new ApiProblem('invalidCode'), 'Código incorrecto'],
    [new ApiProblem('mailRejected', { reason: 'sender' }), 'Resend rechaza el remitente'],
    [new ApiProblem('mailRejected'), 'Resend rechaza el envío'],
    [new ApiProblem('offline'), 'Sin conexión con Nexus'],
    [new ApiProblem('unexpected'), 'Algo ha fallado'],
    [new Error('boom'), 'Algo ha fallado'],
  ])('explains %s', (problem, expected) => {
    expect(problemText(problem, 'Resend')).toBe(expected);
  });
});
