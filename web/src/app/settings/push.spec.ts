import { devicesText } from './push';

const devices = (...names: string[]) =>
  names.map((name, index) => ({ id: `${index}`, name, createdAt: '2026-12-28T20:00:00Z' }));

describe('devicesText', () => {
  it('names up to two devices', () => {
    expect(devicesText(devices('iPhone'))).toBe('iPhone');
    expect(devicesText(devices('iPhone', 'Mac, Chrome'))).toBe('iPhone y Mac');
  });

  it('counts them when the names do not tell them apart', () => {
    expect(devicesText(devices('Mac, Chrome', 'Mac, Safari'))).toBe('2 dispositivos');
    expect(devicesText(devices('iPhone', 'iPad', 'Mac, Chrome'))).toBe('3 dispositivos');
  });
});
