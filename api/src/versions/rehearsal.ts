import { and, eq, inArray, ne, notInArray } from 'drizzle-orm';
import { repositoryToken } from '../connections/access';
import { findProject } from '../db/projects';
import { awaitedVersions, versions } from '../db/schema';
import { localDate } from '../domain/calendar';
import { addToChangelog } from '../domain/changelog';
import {
  type Level,
  type Merge,
  planMerges,
  planNumbers,
  recommendLevel,
  tagOf,
  tipOf,
  type VersionCheck,
} from '../domain/version-plan';
import { Problem } from '../http/problem';
import { passedIf, unknownState } from '../operations/checks';
import { getComponent } from '../operations/components';
import type { Component, Environment } from '../operations/drivers/driver';
import { changesBetween, commitChecks, pullRequestTitles, resolveTag } from '../operations/github';
import { listCommits, readChanges } from '../providers/github';
import { commitFiles } from '../providers/github-setup';
import { commitVersion, readChangelog } from '../providers/github-versions';
import type { Services } from '../services';
import { hasVersion, type NativeProject, readNativeProjects, withVersion } from './native-projects';
import { compareTips, createCommit, mergeApart, readCommit, readVersionState } from './repository';
import { deploysWithTag, findSettings, getVersioned, type VersionSettings } from './settings';
import { startsWithTag } from './tag-workflows';

export type Version = typeof versions.$inferSelect;

const SKIPS = /\[(skip ci|ci skip|no ci|skip actions|actions skip)\]/i;

export const versionToken = (services: Services, { userId, repository }: Component) =>
  repositoryToken(services, userId, repository, {
    actions: 'read',
    checks: 'read',
    contents: 'write',
    pull_requests: 'read',
    statuses: 'read',
    workflows: 'write',
  });

export const branchesOf = ({ source, target, align }: VersionSettings) => [
  ...new Set([source, target, ...align]),
];

/** What the next version would be, or null while nobody has said how versions are created. */
export async function describeNext(services: Services, userId: string, componentId: string) {
  const { component } = await getComponent(services, userId, componentId);
  const settings = await findSettings(services, userId, componentId);
  if (!settings) return null;
  const { source, target, manifest } = settings;
  const token = await repositoryToken(services, userId, component.repository, {
    contents: 'read',
  });
  const { heads, tags, written } = await readVersionState(token, component.repository, {
    source,
    branches: branchesOf(settings),
    manifest,
  });
  if (!heads[source] || !heads[target]) throw new Problem('notSupported', { reason: 'branch' });
  const { latest, prepared } = planNumbers(tags, written ?? null);
  const commits = await listCommits(token, component.repository, latest ?? target, source);
  return { source, latest, tag: prepared && tagOf(prepared, latest), commits };
}

/** The last version that has been created, whoever did it. */
export async function describeLatest(services: Services, userId: string, componentId: string) {
  const { component } = await getComponent(services, userId, componentId);
  const settings = await findSettings(services, userId, componentId);
  if (!settings) throw new Problem('notSupported', { reason: 'settings' });
  const { source, manifest } = settings;
  const token = await repositoryToken(services, userId, component.repository, { contents: 'read' });
  const { tags } = await readVersionState(token, component.repository, {
    source,
    branches: [],
    manifest,
  });
  const { latest } = planNumbers(tags, null);
  const tagged = latest && (await resolveTag(token, component.repository, latest));
  return latest && tagged ? { tag: latest, commit: tagged.sha } : null;
}

/** The tag that each component of the project has prepared and has not published yet. */
export async function listPrepared(services: Services, userId: string, projectId: string) {
  const { database } = services;
  const project = await findProject(database, userId, projectId);
  if (!project) throw new Problem('notFound');
  const found = await Promise.all(
    project.components.map(async (component) => {
      try {
        const settings = await findSettings(services, userId, component.id);
        if (!settings) return [];
        const token = await repositoryToken(services, userId, component.repository, {
          contents: 'read',
        });
        const { source, manifest } = settings;
        const { tags, written } = await readVersionState(token, component.repository, {
          source,
          branches: [],
          manifest,
        });
        const { latest, prepared } = planNumbers(tags, written ?? null);
        return prepared ? [[component.id, tagOf(prepared, latest)] as const] : [];
      } catch (error) {
        console.error(error);
        return [];
      }
    }),
  );
  return Object.fromEntries(found.flat());
}

export type Pending = {
  latest: string | null;
  unchanged: boolean;
  /** Written in package.json, and so whatever is chosen. */
  prepared: string | null;
  recommended: Level;
  choices: Record<Level, string>;
};

/** What has changed since the last version, for whoever creates the next one with nobody around. */
export async function readPending(
  services: Services,
  userId: string,
  componentId: string,
): Promise<Pending> {
  const { component } = await getVersioned(services, userId, componentId);
  const settings = await findSettings(services, userId, componentId);
  if (!settings) throw new Problem('notSupported', { reason: 'settings' });
  const { source, manifest } = settings;
  const token = await versionToken(services, component);
  const { tags, written } = await readVersionState(token, component.repository, {
    source,
    branches: [],
    manifest,
  });
  const { latest, prepared, choices } = planNumbers(tags, written ?? null);
  const changes = latest ? await readChanges(token, component.repository, latest, source) : null;
  const commits = changes?.commits ?? [];
  const titles = await pullRequestTitles(token, component.repository, commits);
  return {
    latest,
    unchanged: changes !== null && changes.changedFiles === 0,
    prepared,
    recommended: recommendLevel(commits, titles),
    choices,
  };
}

/** The numbers there were to choose from, or null when the repository already had one. */
export async function choicesOf(services: Services, userId: string, id: string) {
  const { previousTag, checks } = await getVersion(services, userId, id);
  const wasPrepared = checks.some(({ name, status }) => name === 'package' && status === 'passed');
  return previousTag && !wasPrepared ? planNumbers([previousTag], null).choices : null;
}

export async function startRehearsal(
  services: Services,
  userId: string,
  componentId: string,
  level: Level,
  trigger: Version['trigger'] = 'manual',
): Promise<{ id: string; choices: Record<Level, string> | null }> {
  const { component, environments } = await getVersioned(services, userId, componentId);
  const settings = await findSettings(services, userId, componentId);
  if (!settings) throw new Problem('notSupported', { reason: 'settings' });
  const { source, target, align, manifest, workflow } = settings;
  const { repository } = component;
  const token = await versionToken(services, component);
  const branches = branchesOf(settings);
  const state = await readVersionState(token, repository, { source, branches, manifest });
  const head = state.heads[source];
  if (!head || branches.some((branch) => !state.heads[branch])) {
    throw new Problem('notSupported', { reason: 'branch' });
  }
  if (state.written === undefined) throw new Problem('notSupported', { reason: 'package' });

  const { latest, prepared, choices } = planNumbers(state.tags, state.written);
  const number = prepared ?? choices[level];
  const tag = tagOf(number, latest);
  const directory = manifest.split('/').slice(0, -1).join('/');
  const projects =
    component.target === 'mobile'
      ? await readNativeProjects(token, repository, { commit: head, directory })
      : [];
  const behind = projects.filter((project) => !hasVersion(project, number));
  const [notes, ci, changelog] = await Promise.all([
    changesBetween(token, repository, latest ?? target, head).catch(missing),
    checkCi(token, repository, head, environments, workflow),
    settings.changelog
      ? readChangelog(token, repository, { commit: head, directory }).catch(missing)
      : null,
  ]);
  const entry =
    notes &&
    changelog &&
    addToChangelog(changelog.content, { version: tag, date: localDate(services.now()), notes });
  const checks: VersionCheck[] = [
    { name: 'package', status: prepared ? 'passed' : 'none', blocking: false },
    ...nativeCheck(projects, behind),
    ...changelogCheck(settings, { isRead: notes !== null && changelog !== null, adds: !!entry }),
    { name: 'tag', status: passedIf(!state.tags.includes(tag)), blocking: true },
    ci,
    checkTagWorkflow(state.workflows, environments, workflow, tag),
  ];
  const message = `chore: Update to v${number}`;
  const others = [
    ...behind.map((project) => withVersion(project, number)),
    ...(changelog && entry ? [{ path: changelog.path, content: entry.content }] : []),
  ];
  let commit = head;
  if (!prepared) {
    commit = await commitVersion(token, repository, {
      parent: head,
      version: number,
      message,
      directory,
      others,
    });
  } else if (others.length > 0) {
    commit = await commitFiles(token, repository, head, message, others);
  }
  const merges = planMerges(source, target, align);
  const now = services.now();
  await services.database.delete(versions).where(
    and(
      eq(versions.userId, userId),
      eq(versions.componentId, componentId),
      ne(versions.status, 'created'),
      notInArray(
        versions.id,
        services.database
          .select({ id: awaitedVersions.versionId })
          .from(awaitedVersions)
          .where(
            and(
              eq(awaitedVersions.userId, userId),
              inArray(awaitedVersions.status, ['waiting', 'creating']),
            ),
          ),
      ),
    ),
  );
  const [version] = await services.database
    .insert(versions)
    .values({
      userId,
      id: crypto.randomUUID(),
      componentId,
      tag,
      previousTag: latest,
      source,
      target,
      workflow,
      trigger,
      commit,
      heads: state.heads,
      checks,
      merges,
      notes,
      changelog: changelog && entry ? { path: changelog.path, text: entry.text } : null,
      status: merges.length > 0 ? 'rehearsing' : 'ready',
      createdAt: now,
      rehearsedAt: merges.length > 0 ? null : now,
    })
    .returning({ id: versions.id });
  if (!version) throw new Problem('notFound');
  return { ...version, choices: prepared ? null : choices };
}

/** GitHub may fail to tell the changes, and nothing else of the rehearsal depends on them. */
function missing(error: unknown) {
  if (error instanceof Problem) return null;
  throw error;
}

function changelogCheck(
  { changelog }: VersionSettings,
  { isRead, adds }: { isRead: boolean; adds: boolean },
): VersionCheck[] {
  if (!changelog) return [];
  if (!isRead) return [{ name: 'changelog', status: 'unknown', blocking: true }];
  return [{ name: 'changelog', status: adds ? 'passed' : 'none', blocking: false }];
}

function nativeCheck(projects: NativeProject[], behind: NativeProject[]): VersionCheck[] {
  if (projects.length === 0) return [];
  const shown = behind.length > 0 ? behind : projects;
  return [
    {
      name: 'native',
      status: behind.length > 0 ? 'none' : 'passed',
      blocking: false,
      platforms: [...new Set(shown.map(({ platform }) => platform))],
    },
  ];
}

function checkTagWorkflow(
  workflows: Record<string, string>,
  environments: Environment[],
  workflow: string,
  tag: string,
): VersionCheck {
  const starts = (file: string) => startsWithTag(workflows[file] ?? '', tag);
  if (deploysWithTag({ workflow })) {
    return { name: 'tagWorkflow', status: passedIf(starts(workflow)), blocking: true };
  }
  const deploying = environments.flatMap((environment) => environment.workflow ?? []);
  return { name: 'noTagWorkflow', status: passedIf(!deploying.some(starts)), blocking: true };
}

export const deployWorkflows = (environments: Environment[], workflow: string) => [
  workflow,
  ...environments.flatMap((environment) => environment.workflow ?? []),
];

async function checkCi(
  token: string,
  repository: string,
  commit: string,
  environments: Environment[],
  workflow: string,
): Promise<VersionCheck> {
  const deploying = deployWorkflows(environments, workflow);
  const status = await commitChecks(token, repository, commit, deploying).catch(unknownState);
  return { name: 'ci', status, blocking: status !== 'none' };
}

const isVersion = ({ userId, id }: Pick<Version, 'userId' | 'id'>) =>
  and(eq(versions.userId, userId), eq(versions.id, id));

export async function getVersion({ database }: Services, userId: string, id: string) {
  const [version] = await database.select().from(versions).where(isVersion({ userId, id }));
  if (!version) throw new Problem('notFound');
  return version;
}

const isUnsettledCi = ({ name, status }: VersionCheck) =>
  name === 'ci' && status !== 'passed' && status !== 'none';

/** Tries the next merge, so that whoever waits sees each of them. Then it only waits for the CI. */
export async function advanceRehearsal(services: Services, userId: string, id: string) {
  const version = await getVersion(services, userId, id);
  const { component, environments } = await getVersioned(services, userId, version.componentId);
  const { repository } = component;
  if (version.status === 'ready' && version.checks.some(isUnsettledCi)) {
    const token = await versionToken(services, component);
    const head = version.heads[version.source] ?? version.commit;
    const ci = await checkCi(token, repository, head, environments, version.workflow);
    await services.database
      .update(versions)
      .set({ checks: version.checks.map((check) => (check.name === 'ci' ? ci : check)) })
      .where(and(isVersion(version), eq(versions.status, 'ready')));
    return;
  }
  const merge = version.merges[version.rehearsed];
  if (version.status !== 'rehearsing' || !merge) return;
  const token = await versionToken(services, component);
  const staging = environments.find(({ name }) => name === 'pre')?.branch;
  const done = await rehearse(token, repository, version, merge, staging === merge.into);
  const merges = version.merges.with(version.rehearsed, done);
  const rehearsed = version.rehearsed + 1;
  const finished = rehearsed === merges.length;
  await services.database
    .update(versions)
    .set({
      merges,
      rehearsed,
      ...(done.status === 'conflict' && { status: 'conflict' as const }),
      ...(done.status !== 'conflict' &&
        finished && { status: 'ready' as const, rehearsedAt: services.now() }),
    })
    .where(
      and(
        isVersion(version),
        eq(versions.status, 'rehearsing'),
        eq(versions.rehearsed, version.rehearsed),
      ),
    );
}

export const alignmentMessage = (
  { tag }: Pick<Version, 'tag'>,
  { into }: Pick<Merge, 'into'>,
  deploys: boolean,
) => `Alineado ${into} con la versión ${tag}${deploys ? '' : ' [skip ci]'}`;

async function rehearse(
  token: string,
  repository: string,
  version: Version,
  merge: Merge,
  deploysPre: boolean,
): Promise<Merge> {
  const base = tipOf(version, merge.into);
  const head = tipOf(version, merge.from);
  const { status, aheadBy: changes } = await compareTips(token, repository, base, head);
  if (status === 'identical' || status === 'behind') return { ...merge, status: 'current' };

  const publishes = merge.into === version.target;
  const message = publishes
    ? `Upgrade to ${version.tag}`
    : alignmentMessage(version, merge, merge.into === version.source && !deploysPre);
  if (status === 'ahead') {
    const { tree, message: last } = await readCommit(token, repository, head);
    // GitHub ignores a tag on a commit that asks to skip the CI, so that one is never published as is.
    const commit =
      publishes && !SKIPS.test(last)
        ? head
        : await createCommit(token, repository, { message, tree, parents: [base, head] });
    return { ...merge, status: 'merged', changes, commit, tree };
  }
  const name = `nexus/${version.tag}-${crypto.randomUUID().slice(0, 8)}`;
  const result = await mergeApart(token, repository, { name, base, head, message });
  return { ...merge, changes, ...result };
}
