import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase } from '#test-database';
import { savePassword } from '../src/auth/passwords';
import { phoneAccessRequests, users } from '../src/db/schema';
import type { Services } from '../src/services';
import { Browser, createTestServices, PASSWORD, signIn } from './support';

type Request = { code: string; secret: string; secondsLeft: number };

const HOME = '192.0.2.1';
const ELSEWHERE = '198.51.100.7';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/143.0 Safari/537.36';
const expired = { status: 410, body: { code: 'accessRequestExpired' } };

let services: Services;
let clock: { now: Date };
let phone: Browser;
let computer: Browser;

const wait = (seconds: number) => {
  clock.now = new Date(clock.now.getTime() + seconds * 1000);
};
const start = async (browser = computer): Promise<Request> =>
  (await browser.send('POST', '/auth/phone', undefined, { 'user-agent': MAC })).body;
const statusOf = ({ secret }: Request, browser = computer) =>
  browser.post('/auth/phone/status', { secret });
const scan = ({ code }: Request, browser = phone) =>
  browser.post('/account/phone-access/scan', { code });
const approve = ({ code }: Request, number?: string, browser = phone) =>
  browser.post('/account/phone-access/approve', { code, number });
const reject = ({ code }: Request, browser = phone) =>
  browser.post('/account/phone-access/reject', { code });

beforeEach(async () => {
  ({ services, clock } = await createTestServices(await createTestDatabase()));
  phone = await signIn(services, 'ana');
  await savePassword(services, 'ana-id', PASSWORD, { resetByEmail: false });
  computer = new Browser(services, HOME);
});

describe('entering a computer with the phone', () => {
  it('opens the account once the phone approves', async () => {
    const request = await start();
    expect(request.secondsLeft).toBe(120);
    expect((await statusOf(request)).body).toEqual({ status: 'waiting', secondsLeft: 120 });

    expect((await scan(request)).body).toEqual({
      device: 'Mac, Chrome',
      place: 'Málaga',
      sameNetwork: true,
      secondsLeft: 120,
    });
    expect((await statusOf(request)).body).toEqual({
      status: 'scanned',
      secondsLeft: 120,
      phone: 'Mac, Chrome',
      number: null,
    });

    expect((await approve(request)).status).toBe(204);
    expect((await statusOf(request)).body).toEqual({ status: 'approved', stage: 'active' });
    expect((await computer.get('/account')).body).toMatchObject({ username: 'ana' });
  });

  it('asks the new session for a confirmation before anything sensitive', async () => {
    const request = await start();
    await scan(request);
    await approve(request);
    await statusOf(request);

    expect((await computer.get('/account')).body.recentlyVerified).toBe(false);
    expect((await computer.post('/account/passkeys/options')).body).toEqual({
      code: 'confirmationRequired',
    });
  });

  it('opens a single session for each code', async () => {
    const request = await start();
    await scan(request);
    await approve(request);
    const answers = await Promise.all([
      statusOf(request, new Browser(services)),
      statusOf(request, new Browser(services)),
    ]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 410]);
    expect(await scan(request)).toMatchObject(expired);
  });

  it('never gives the session to whoever only has the code', async () => {
    const request = await start();
    await scan(request);
    await approve(request);

    const thief = new Browser(services, ELSEWHERE);
    expect((await thief.post('/auth/phone/status', { secret: request.code })).status).toBe(410);
    expect((await thief.get('/account')).status).toBe(401);
  });
});

describe('a computer in another network', () => {
  let request: Request;
  let number: string;

  beforeEach(async () => {
    computer = new Browser(services, ELSEWHERE);
    request = await start();
    expect((await scan(request)).body.sameNetwork).toBe(false);
    number = (await statusOf(request)).body.number;
  });

  it('needs the number it shows', async () => {
    expect(number).toMatch(/^[1-9]\d$/);
    expect((await approve(request, number)).status).toBe(204);
    expect((await statusOf(request)).body.stage).toBe('active');
  });

  it.each([
    ['a wrong number', () => (number === '10' ? '11' : '10')],
    ['no number', () => undefined],
  ])('ends the request with %s', async (_, answer) => {
    expect(await approve(request, answer())).toMatchObject({
      status: 409,
      body: { code: 'numberMismatch' },
    });
    expect((await statusOf(request)).body).toEqual({ status: 'mismatched' });
    expect(await approve(request, number)).toMatchObject(expired);
  });
});

describe('protecting the approval', () => {
  it('needs a phone that is signed in and recently confirmed', async () => {
    const request = await start();
    expect((await scan(request, new Browser(services))).status).toBe(401);

    wait(13 * 3600);
    const later = await start();
    await scan(later);
    expect((await approve(later)).body).toEqual({ code: 'confirmationRequired' });
    expect((await statusOf(later)).body.status).toBe('scanned');
  });

  it('belongs to the first phone that scans it', async () => {
    const other = await signIn(services, 'leo');
    const request = await start();
    await scan(request);

    expect((await scan(request)).status).toBe(200);
    expect(await scan(request, other)).toMatchObject(expired);
    expect(await approve(request, undefined, other)).toMatchObject(expired);
    await reject(request, other);
    expect((await statusOf(request)).body.status).toBe('scanned');
  });

  it('needs to be scanned before it is approved', async () => {
    expect(await approve(await start())).toMatchObject(expired);
  });

  it('stops when the phone rejects it or the computer cancels', async () => {
    const rejected = await start();
    await scan(rejected);
    await reject(rejected);
    expect((await statusOf(rejected)).body).toEqual({ status: 'rejected' });
    expect(await approve(rejected)).toMatchObject(expired);

    const cancelled = await start();
    await scan(cancelled);
    await computer.post('/auth/phone/cancel', { secret: cancelled.secret });
    expect(await approve(cancelled)).toMatchObject(expired);
  });

  it('expires after two minutes, counted again from the scan', async () => {
    const forgotten = await start();
    wait(120);
    expect(await scan(forgotten)).toMatchObject(expired);
    expect(await statusOf(forgotten)).toMatchObject(expired);

    const request = await start();
    wait(100);
    await scan(request);
    wait(60);
    expect((await scan(request)).body.secondsLeft).toBe(60);
    await approve(request);
    wait(60);
    expect(await statusOf(request)).toMatchObject(expired);
  });

  it('is worth nothing once the phone or the account is closed', async () => {
    const request = await start();
    await scan(request);
    await approve(request);
    await phone.delete('/auth/session');
    expect(await statusOf(request)).toMatchObject(expired);

    phone = await signIn(services, 'leo');
    const suspended = await start();
    await scan(suspended);
    await approve(suspended);
    await services.database
      .update(users)
      .set({ status: 'disabled' })
      .where(eq(users.username, 'leo'));
    expect(await statusOf(suspended)).toMatchObject(expired);
    expect((await computer.get('/account')).status).toBe(401);
  });

  it('limits the codes from each address and removes the old ones', async () => {
    await start();
    wait(121);
    for (let count = 1; count < 60; count++) await start();
    expect((await computer.post('/auth/phone')).status).toBe(429);

    wait(15 * 60);
    await start();
    expect(await services.database.select().from(phoneAccessRequests)).toHaveLength(1);
  });
});
