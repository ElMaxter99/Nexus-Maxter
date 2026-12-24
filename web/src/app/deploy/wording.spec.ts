import { ApiProblem } from '../core/api';
import { split } from './highlight';
import { deploymentProblem, duration, inSentence, longDuration, versionName } from './wording';

describe('wording', () => {
  it('names a version by its tag, its number in Vercel and Render or its commit', () => {
    const commit = 'e81b4d0'.padEnd(40, '0');
    expect(versionName({ version: 'v1.3.0', commit })).toBe('v1.3.0');
    expect(versionName({ version: null, commit, number: 47 }, 'vercel')).toBe('N.º 47');
    expect(versionName({ version: null, commit, number: 47 }, 'render')).toBe('N.º 47');
    expect(versionName({ version: null, commit, number: 47 }, 'server')).toBe('e81b4d0');
    expect(inSentence('N.º 47')).toBe('la n.º 47');
    expect(inSentence('v1.3.0')).toBe('v1.3.0');
  });

  it('counts time up to now while something is not finished', () => {
    const start = '2026-12-24T08:00:00Z';
    const now = Date.parse('2026-12-24T08:07:06Z');
    expect(duration(start, null, now)).toBe('7:06');
    expect(duration(null, null, now)).toBe('');
    expect(longDuration(start, null, now)).toBe('7 min 06 s');
    expect(longDuration(start, '2026-12-24T08:00:09Z', now)).toBe('9 s');
    expect(duration(start, '2026-12-24T11:05:09Z', now)).toBe('3:05:09');
    expect(longDuration(start, '2026-12-24T11:05:09Z', now)).toBe('3 h 05 min');
  });

  it('says who refused a deployment and why', () => {
    const rejected = new ApiProblem('providerRejected', { reason: 'permissions' });
    expect(deploymentProblem(rejected, 'Render')).toBe('Render no da permiso');
    expect(deploymentProblem(new ApiProblem('deploymentInProgress'), 'Render')).toBe(
      'Ya hay otro despliegue en curso',
    );
    expect(deploymentProblem(new ApiProblem('offline'), 'Render')).toBe('Sin conexión con Nexus');
  });

  it('highlights a search as it is written, without minding accents', () => {
    expect(split('Más gestión rápida', 'gestion')).toEqual({
      before: 'Más ',
      match: 'gestión',
      after: ' rápida',
    });
    expect(split('Trayectos', 'mapa')).toEqual({ before: 'Trayectos', match: '', after: '' });
  });
});
