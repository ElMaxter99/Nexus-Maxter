import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { phoneAccessRequests, type phoneAccessStatuses, sessions, users } from '../db/schema';
import { Problem } from '../http/problem';
import { encodeBase64Url } from '../security/encoding';
import { randomBytes, randomToken } from '../security/random';
import type { Services } from '../services';
import { addressRange } from './client';
import type { Device } from './sessions';
import type { User } from './users';

type Request = typeof phoneAccessRequests.$inferSelect;
type Progress = {
  status: (typeof phoneAccessStatuses)[number];
  secondsLeft?: number;
  phone?: string;
  number?: string | null;
  user?: User;
};

const DURATION = 2 * 60_000;

export async function startPhoneAccess(
  services: Services,
  { device, place }: Device,
  address: string,
) {
  const code = encodeBase64Url(randomBytes(16));
  const secret = randomToken();
  await services.database.insert(phoneAccessRequests).values({
    codeHash: await hashCode(services, code),
    secretHash: await hashSecret(services, secret),
    number: randomNumber(),
    status: 'waiting',
    device,
    place,
    networkHash: await hashNetwork(services, address),
    expiresAt: expiry(services),
  });
  return { code, secret, secondsLeft: DURATION / 1000 };
}

export async function checkPhoneAccess(services: Services, secret: string): Promise<Progress> {
  const { database, now } = services;
  const secretHash = await hashSecret(services, secret);
  const [found] = await database
    .select({ request: phoneAccessRequests, phone: sessions.device, user: users })
    .from(phoneAccessRequests)
    .leftJoin(sessions, eq(sessions.id, phoneAccessRequests.phoneSessionId))
    .leftJoin(users, eq(users.id, sessions.userId))
    .where(
      and(eq(phoneAccessRequests.secretHash, secretHash), gt(phoneAccessRequests.expiresAt, now())),
    );
  if (!found) throw new Problem('accessRequestExpired');
  const { request, phone, user } = found;
  const { status } = request;
  if (status === 'waiting') return { status, secondsLeft: secondsLeft(services, request) };
  if (status === 'scanned') {
    return {
      status,
      secondsLeft: secondsLeft(services, request),
      phone: phone ?? undefined,
      number: request.sameNetwork ? null : request.number,
    };
  }
  if (status !== 'approved') return { status };
  const claimed = await database
    .delete(phoneAccessRequests)
    .where(eq(phoneAccessRequests.secretHash, secretHash))
    .returning({ codeHash: phoneAccessRequests.codeHash });
  if (claimed.length === 0 || !user || user.status === 'disabled') {
    throw new Problem('accessRequestExpired');
  }
  return { status, user };
}

export async function cancelPhoneAccess(services: Services, secret: string) {
  await services.database
    .delete(phoneAccessRequests)
    .where(eq(phoneAccessRequests.secretHash, await hashSecret(services, secret)));
}

export async function scanPhoneAccess(
  services: Services,
  phoneSessionId: string,
  code: string,
  address: string,
) {
  const { database, now } = services;
  const codeHash = await hashCode(services, code);
  const networkHash = await hashNetwork(services, address);
  const [scanned] = await database
    .update(phoneAccessRequests)
    .set({
      status: 'scanned',
      phoneSessionId,
      sameNetwork: sql`${phoneAccessRequests.networkHash} = ${networkHash}`,
      expiresAt: expiry(services),
    })
    .where(
      and(
        eq(phoneAccessRequests.codeHash, codeHash),
        eq(phoneAccessRequests.status, 'waiting'),
        gt(phoneAccessRequests.expiresAt, now()),
      ),
    )
    .returning();
  const [request] = scanned
    ? [scanned]
    : await database
        .select()
        .from(phoneAccessRequests)
        .where(scannedBy(services, phoneSessionId, codeHash));
  if (!request) throw new Problem('accessRequestExpired');
  return {
    device: request.device,
    place: request.place,
    sameNetwork: request.sameNetwork === true,
    secondsLeft: secondsLeft(services, request),
  };
}

export async function approvePhoneAccess(
  services: Services,
  phoneSessionId: string,
  code: string,
  number = '',
) {
  const { sameNetwork, number: expected } = phoneAccessRequests;
  const [answered] = await services.database
    .update(phoneAccessRequests)
    .set({
      status: sql`case when ${sameNetwork} or ${expected} = ${number} then 'approved' else 'mismatched' end`,
    })
    .where(scannedBy(services, phoneSessionId, await hashCode(services, code)))
    .returning({ status: phoneAccessRequests.status });
  if (!answered) throw new Problem('accessRequestExpired');
  if (answered.status === 'mismatched') throw new Problem('numberMismatch');
}

export async function rejectPhoneAccess(services: Services, phoneSessionId: string, code: string) {
  await services.database
    .update(phoneAccessRequests)
    .set({ status: 'rejected' })
    .where(scannedBy(services, phoneSessionId, await hashCode(services, code)));
}

export async function purgePhoneAccess({ database, now }: Services) {
  await database.delete(phoneAccessRequests).where(lte(phoneAccessRequests.expiresAt, now()));
}

function scannedBy({ now }: Services, phoneSessionId: string, codeHash: string) {
  return and(
    eq(phoneAccessRequests.codeHash, codeHash),
    eq(phoneAccessRequests.phoneSessionId, phoneSessionId),
    eq(phoneAccessRequests.status, 'scanned'),
    gt(phoneAccessRequests.expiresAt, now()),
  );
}

const hashCode = ({ hasher }: Services, code: string) => hasher.hash('phoneAccessCode', code);
const hashSecret = ({ hasher }: Services, secret: string) =>
  hasher.hash('phoneAccessSecret', secret);
const hashNetwork = ({ hasher }: Services, address: string) =>
  hasher.hash('phoneAccessNetwork', addressRange(address));

const expiry = ({ now }: Services) => new Date(now().getTime() + DURATION);
const secondsLeft = ({ now }: Services, { expiresAt }: Request) =>
  Math.ceil((expiresAt.getTime() - now().getTime()) / 1000);

function randomNumber(): string {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return String(10 + (value % 90));
}
