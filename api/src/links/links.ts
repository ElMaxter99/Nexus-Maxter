import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import { recordActivity } from '../audit/activity';
import { describeSigner, verifyPasskeySignature } from '../auth/passkeys';
import { isRecent, type Session } from '../auth/sessions';
import {
  openComponent,
  type Place,
  readDraft,
  signatureFile,
} from '../configuration/configuration';
import { getProjectTree } from '../db/projects';
import { environmentNames, passkeys, serverLinks } from '../db/schema';
import { findPlace, variableName, writeServer } from '../domain/configuration';
import { lookup, type Machine, type Report, writeStatement } from '../domain/links';
import { Problem } from '../http/problem';
import { passkeyAnswer } from '../http/request';
import { readEnvironment } from '../providers/github-configuration';
import { commitFiles } from '../providers/github-setup';
import { updateRefs } from '../providers/github-versions';
import { randomBytes, randomToken } from '../security/random';
import type { Services } from '../services';
import { rememberServer, rememberVersion } from './servers';

type Link = typeof serverLinks.$inferSelect;

const MINUTE = 60_000;
const TO_SCAN = 10 * MINUTE;
const TO_PASTE = 15 * MINUTE;
const TO_FINISH = 30 * MINUTE;
const SILENCE = 20_000;
const BEAT = 4_000;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const placeOfLink = {
  componentId: z.string().min(1).max(200),
  environment: z.enum(environmentNames),
};
export const linkPlace = z.object(placeOfLink);
export const newOrder = z.object({ ...placeOfLink, lookup });
export const newApproval = z.object({
  ...placeOfLink,
  endorsement: z.string().max(12_000),
  mac: z
    .string()
    .regex(/^[A-Za-z0-9+/]{43}=$/)
    .nullable(),
  answer: passkeyAnswer,
  replace: z.boolean().default(false),
});
export const newApplication = z.object({
  version: z.number().int().positive(),
  kept: z.array(variableName).max(300),
});
const endorsed = z.object({
  statement: z.string(),
  signers: z
    .array(z.object({ id: z.string(), publicKey: z.string() }).loose())
    .min(1)
    .max(2),
});

export async function openLink(services: Services, machine: Machine) {
  const code = [...randomBytes(8)].map((byte) => ALPHABET[byte & 31]).join('');
  const token = randomToken();
  const id = crypto.randomUUID();
  await services.database.insert(serverLinks).values({
    id,
    codeHash: await hash(services, 'linkCode', code),
    tokenHash: await hash(services, 'linkToken', token),
    status: 'waiting',
    machine,
    seenAt: services.now(),
    expiresAt: after(services, TO_SCAN),
  });
  const shown = `${code.slice(0, 4)}-${code.slice(4)}`;
  return { id, token, code: shown, secondsLeft: TO_SCAN / 1000 };
}

/** Only half of the code of the order gets here. The server and the browser keep the rest. */
export async function orderLink(
  services: Services,
  { lookup, ...place }: Place & { lookup: string },
) {
  const { path } = await readPlace(services, place);
  const id = crypto.randomUUID();
  await services.database.insert(serverLinks).values({
    id,
    codeHash: await hash(services, 'linkOrder', lookup),
    status: 'ordered',
    ...place,
    path,
    expiresAt: after(services, TO_PASTE),
  });
  return { id, secondsLeft: TO_PASTE / 1000 };
}

export async function claimLink(services: Services, lookup: string, machine: Machine) {
  const token = randomToken();
  const [claimed] = await services.database
    .update(serverLinks)
    .set({
      status: 'waiting',
      machine,
      tokenHash: await hash(services, 'linkToken', token),
      seenAt: services.now(),
      expiresAt: after(services, TO_SCAN),
    })
    .where(
      and(
        eq(serverLinks.codeHash, await hash(services, 'linkOrder', lookup)),
        eq(serverLinks.status, 'ordered'),
        alive(services),
      ),
    )
    .returning({ id: serverLinks.id });
  if (!claimed) throw new Problem('accessRequestExpired');
  return { id: claimed.id, token, secondsLeft: TO_SCAN / 1000 };
}

/** Each time the server asks also says that its terminal is still open. */
export async function readForServer(services: Services, token: string) {
  const link = await findByToken(services, token);
  const { approval, application, seenAt } = link;
  if (services.now().getTime() - (seenAt?.getTime() ?? 0) >= BEAT) {
    await change(services, link, { seenAt: services.now() });
  }
  return { approval, application };
}

const MOVES: Record<Report['phase'], Link['status']> = {
  unpublished: 'finished',
  compared: 'working',
  applying: 'working',
  restarting: 'working',
  finished: 'finished',
  failed: 'failed',
};

export async function saveReport(services: Services, token: string, report: Report) {
  const link = await findByToken(services, token);
  const place = placeOf(link);
  if (!place || !link.machine || !link.approval) throw new Problem('notFound');
  if (link.status !== 'approved' && link.status !== 'working') return;
  await change(services, link, {
    report: { ...link.report, step: undefined, ...report },
    status: MOVES[report.phase],
    seenAt: services.now(),
    expiresAt: after(services, TO_FINISH),
  });
  if (link.status === 'approved' && report.phase !== 'failed') {
    const { name, recipient } = link.machine;
    await rememberServer(services, place, { name, recipient, passkey: link.approval.passkey });
  }
  if (report.phase !== 'finished' && report.phase !== 'failed') return;
  if (report.phase === 'finished' && report.version) {
    await rememberVersion(services, place, report.version);
  }
  const where = `${link.path} en ${link.machine.name}`;
  await recordActivity(
    services,
    { userId: place.userId, device: link.machine.name, place: null },
    report.phase === 'finished'
      ? { action: 'project', summary: `Versión ${report.version} aplicada: ${where}` }
      : { action: 'project', summary: `No se ha podido aplicar: ${where}`, failed: true },
  );
}

/** The terminal was closed. Whoever has the page open still has to know. */
export async function leaveLink(services: Services, token: string) {
  const link = await findByToken(services, token);
  await change(services, link, { tokenHash: null, seenAt: new Date(0) });
}

export async function describeLink(services: Services, userId: string, id: string) {
  const link = await findLink(services, userId, id);
  const { status, machine, report, componentId, environment, path, approval, seenAt } = link;
  const now = services.now().getTime();
  const isOver = status === 'finished' || status === 'failed' || status === 'ordered';
  return {
    id,
    status,
    machine,
    report,
    place: componentId && environment ? { componentId, environment, path } : null,
    passkey: approval?.passkey ?? null,
    isGone: !isOver && now - (seenAt?.getTime() ?? 0) > SILENCE,
    secondsLeft: Math.ceil((link.expiresAt.getTime() - now) / 1000),
  };
}

export async function findLinkByCode(services: Services, userId: string, code: string) {
  const [found] = await services.database
    .select({ id: serverLinks.id })
    .from(serverLinks)
    .where(
      and(
        eq(serverLinks.codeHash, await hash(services, 'linkCode', code)),
        eq(serverLinks.status, 'waiting'),
        visibleTo(userId),
        alive(services),
      ),
    );
  if (!found) throw new Problem('invalidCode');
  return found;
}

/** What the browser needs before the passkey signs. */
export async function prepareLink(services: Services, id: string, place: Place) {
  const { machine } = await findLink(services, place.userId, id);
  if (!machine) throw new Problem('notFound');
  const { path, recipient, isUsed, publisher } = await readPlace(services, place);
  const own = await listPasskeys(services, place.userId);
  return {
    statement: writeStatement(id, path, machine.recipient),
    path,
    /** Who has it now, when it is not this server. */
    taken: recipient && recipient !== machine.recipient ? { isUsed } : null,
    signers: await Promise.all(
      own.map(async ({ id, name }) => ({
        name,
        publishes: id === publisher,
        signer: await describeSigner(services, place.userId, id),
      })),
    ),
  };
}

export async function approveLink(
  services: Services,
  id: string,
  place: Place,
  account: string,
  { endorsement, mac, answer, replace }: z.infer<typeof newApproval>,
) {
  const link = await findLink(services, place.userId, id);
  const { machine } = link;
  if (!machine || link.status !== 'waiting') throw new Problem('accessRequestExpired');
  const found = await readPlace(services, place);
  const { statement, signers } = readEndorsement(endorsement);
  if (statement !== writeStatement(id, found.path, machine.recipient)) {
    throw new Problem('invalidRequest');
  }
  await checkSigners(services, place.userId, signers, answer.id);
  await verifyPasskeySignature(services, place.userId, answer, statement);
  if (found.recipient !== machine.recipient) {
    if (found.isUsed || (found.recipient && !replace)) throw new Problem('serverTaken');
    await registerServer(found, machine.recipient, account);
  }
  const passkey = (await listPasskeys(services, place.userId)).find((one) => one.id === answer.id);
  const [approved] = await services.database
    .update(serverLinks)
    .set({
      status: 'approved',
      ...place,
      path: found.path,
      approval: {
        endorsement,
        mac,
        proof: signatureFile(answer),
        account,
        passkey: passkey?.name ?? '',
      },
      expiresAt: after(services, TO_FINISH),
    })
    .where(and(eq(serverLinks.id, id), eq(serverLinks.status, 'waiting')))
    .returning({ id: serverLinks.id });
  if (!approved) throw new Problem('accessRequestExpired');
  return { name: machine.name, path: found.path };
}

export async function applyLink(
  services: Services,
  session: Session,
  id: string,
  { version, kept }: z.infer<typeof newApplication>,
) {
  const link = await findLink(services, session.userId, id);
  const { report } = link;
  /** The passkey has just approved this server, and that is enough for PRE. */
  if (link.environment === 'pro' && !isRecent(services, session)) {
    throw new Problem('confirmationRequired');
  }
  if (report?.phase !== 'compared' || report.version !== version) {
    throw new Problem('repositoryChanged');
  }
  const removed = report.differences?.filter(({ change }) => change === 'removed') ?? [];
  if (kept.some((name) => !removed.some((one) => one.name === name))) {
    throw new Problem('invalidRequest');
  }
  await change(services, link, {
    application: { kept },
    report: { ...report, phase: 'applying' },
    expiresAt: after(services, TO_FINISH),
  });
}

export async function purgeLinks({ database, now }: Services) {
  await database.delete(serverLinks).where(lte(serverLinks.expiresAt, now()));
}

async function readPlace(services: Services, place: Place) {
  const { component, repository, token, registry } = await openComponent(services, place);
  const project = await getProjectTree(services.database, place.userId, component.projectId);
  const names = { repository: component.repository, name: component.name, project: project.name };
  const found = findPlace(registry.text, names, place.environment);
  if (!found) throw new Problem('repositoryNotReady', { reason: 'registry' });
  const [{ manifest, signature }, draft] = await Promise.all([
    readEnvironment(token, repository, found.path, registry.commit),
    readDraft(services, place),
  ]);
  const hasSecrets = Object.values(draft.changes).some(({ kind }) => kind === 'secret');
  return {
    ...found,
    /** What is already encrypted is not for the key of another server. */
    isUsed: manifest !== null || hasSecrets,
    publisher: readSigner(signature),
    component,
    repository,
    token,
    registry,
  };
}

function readSigner(signature: string | null) {
  try {
    return z.object({ signer: z.string() }).parse(JSON.parse(signature ?? '')).signer;
  } catch {
    return null;
  }
}

function readEndorsement(text: string) {
  try {
    return endorsed.parse(JSON.parse(text));
  } catch {
    throw new Problem('invalidRequest');
  }
}

async function checkSigners(
  services: Services,
  userId: string,
  signers: z.infer<typeof endorsed>['signers'],
  approver: string,
) {
  if (signers[0]?.id !== approver) throw new Problem('invalidRequest');
  for (const signer of signers) {
    const own = await describeSigner(services, userId, signer.id);
    const isOwn = Object.entries(own).every(([key, text]) => signer[key] === text);
    if (!isOwn || Object.keys(signer).length !== Object.keys(own).length) {
      throw new Problem('invalidRequest');
    }
  }
}

async function registerServer(
  { component, repository, token, registry, path }: Awaited<ReturnType<typeof readPlace>>,
  recipient: string,
  author: string,
) {
  const content = writeServer(registry.text, path, component.repository, recipient);
  const created = await commitFiles(
    token,
    repository,
    registry.commit,
    `${path}: servidor vinculado`,
    [{ path: 'registry.yaml', content }],
    { name: author, email: 'nexus@users.noreply.github.com' },
  );
  const moved = await updateRefs(token, repository, [
    { name: `refs/heads/${registry.branch}`, before: registry.commit, after: created },
  ]);
  if (!moved) throw new Problem('repositoryChanged');
}

const listPasskeys = ({ database }: Services, userId: string) =>
  database
    .select({ id: passkeys.id, name: passkeys.name })
    .from(passkeys)
    .where(eq(passkeys.userId, userId));

async function findLink(services: Services, userId: string, id: string) {
  const [found] = await services.database
    .select()
    .from(serverLinks)
    .where(and(eq(serverLinks.id, id), visibleTo(userId), alive(services)));
  if (!found) throw new Problem('accessRequestExpired');
  return found;
}

async function findByToken(services: Services, token: string) {
  const [found] = await services.database
    .select()
    .from(serverLinks)
    .where(
      and(eq(serverLinks.tokenHash, await hash(services, 'linkToken', token)), alive(services)),
    );
  if (!found) throw new Problem('accessRequestExpired');
  return found;
}

async function change({ database }: Services, { id }: Link, values: Partial<Link>) {
  await database.update(serverLinks).set(values).where(eq(serverLinks.id, id));
}

/** Until someone approves it, a link belongs to whoever can see the terminal. */
const visibleTo = (userId: string) =>
  or(isNull(serverLinks.userId), eq(serverLinks.userId, userId));
const alive = ({ now }: Services) => gt(serverLinks.expiresAt, now());
const after = ({ now }: Services, time: number) => new Date(now().getTime() + time);
const hash = ({ hasher }: Services, purpose: string, text: string) => hasher.hash(purpose, text);

const placeOf = ({ userId, componentId, environment }: Link): Place | null =>
  userId && componentId && environment ? { userId, componentId, environment } : null;
