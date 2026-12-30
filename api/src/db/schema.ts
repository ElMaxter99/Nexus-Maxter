import type { AuthenticatorTransport } from '@simplewebauthn/server';
import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { AdminPreferences } from '../alerts/admin-preferences';
import type { Preferences } from '../alerts/preferences';
import { repetitions, ruleBreaks } from '../domain/calendar';
import type { ChangelogEntry } from '../domain/changelog';
import type { Changes } from '../domain/configuration';
import type { Approval, Machine, Report } from '../domain/links';
import type { ReleaseNotes } from '../domain/release-notes';
import { type Blocker, type RunReason, ruleKinds } from '../domain/rules';
import type { Stage } from '../domain/stages';
import type { Merge, Refusal, VersionCheck } from '../domain/version-plan';
import type { AlertContent, Preview } from '../mail/messages';
import type { Limits } from '../telegram/limits';
import type { StoredPhrases } from '../telegram/phrases';
import type { Reply, StoredTexts } from '../telegram/texts';

export const userRoles = ['user', 'superadmin'] as const;
export const userStatuses = ['invited', 'active', 'disabled'] as const;
export const providers = ['github', 'vercel', 'render', 'npm'] as const;
export const integrationProviders = ['github', 'vercel', 'telegram'] as const;
export const alertChannels = ['mail', 'telegram', 'push'] as const;
export const telegramStatuses = ['open', 'muted', 'blocked'] as const;
export const targets = ['server', 'vercel', 'render', 'npm', 'mobile'] as const;
export const secondFactors = ['app', 'email'] as const;
export const firstFactors = ['password', 'emailCode', 'passkey', 'phone'] as const;
export const passkeyKinds = ['phone', 'computer', 'key'] as const;
export const passkeyPurposes = ['access', 'registration', 'confirmation'] as const;
export const phoneAccessStatuses = [
  'waiting',
  'scanned',
  'approved',
  'rejected',
  'mismatched',
] as const;
export const sessionStages = [
  'secondFactor',
  'setup',
  'newPassword',
  'changePassword',
  'active',
] as const;
export const hideouts = ['manager', 'paper', 'usb', 'other'] as const;
export type Hideout = (typeof hideouts)[number];
export const codePurposes = ['access', 'secondFactor', 'recovery'] as const;
export const mailProviders = ['resend', 'smtp'] as const;
export const mailKinds = ['alert', 'code', 'invitation', 'password', 'test'] as const;
export const mailStatuses = ['queued', 'sent', 'failed'] as const;
export const mailReasons = [
  'credentials',
  'sender',
  'recipient',
  'quota',
  'encryption',
  'unreachable',
  'notConfigured',
  'unexpected',
] as const;
export type MailReason = (typeof mailReasons)[number];
export const activityAreas = [
  'access',
  'account',
  'users',
  'configuration',
  'connections',
  'projects',
  'deployments',
] as const;
export const activityStatuses = ['succeeded', 'failed'] as const;
export const environmentNames = ['pre', 'pro'] as const;
export const linkStatuses = [
  'ordered',
  'waiting',
  'approved',
  'working',
  'finished',
  'failed',
] as const;
export const branchComparisons = ['identical', 'ahead', 'behind', 'diverged'] as const;
export const deploymentStatuses = ['running', 'succeeded', 'failed', 'cancelled'] as const;
export const workflowRefs = ['ref', 'tag'] as const;
export const operationKinds = ['deploy', 'rollback'] as const;
export const operationMethods = ['workflow', 'promote', 'build', 'instant', 'tag'] as const;
export const operationTriggers = ['manual', 'schedule'] as const;
export const operationStatuses = [
  'waiting',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'rejected',
] as const;
export const versionStatuses = ['rehearsing', 'conflict', 'ready', 'refused', 'created'] as const;
/** A version that is only created if its CI passes. */
export const awaitedStatuses = ['waiting', 'creating', 'created', 'failed'] as const;
export const scheduleStatuses = ['active', 'paused', 'blocked', 'done'] as const;
export const scheduleActions = ['deploy', 'create', 'both'] as const;
export const scheduleLevels = ['recommended', 'patch', 'minor'] as const;
export type ScheduleLevel = (typeof scheduleLevels)[number];
export const nexusScheduleStatuses = ['active', 'paused', 'done'] as const;
export const nexusStepKinds = ['create', 'deploy', 'skip', 'repeat'] as const;
export const nexusRunStatuses = [
  'creating',
  'approval',
  'waiting',
  'deploying',
  'created',
  'deployed',
  'unchanged',
  'review',
  'failed',
  'skipped',
  'replaced',
] as const;
export type NexusRunReason = RunReason | 'irreversible' | 'token';
export const runStatuses = [
  'creating',
  'approval',
  'staging',
  'waiting',
  'launched',
  'created',
  'unchanged',
  'review',
  'failed',
  'skipped',
  'replaced',
] as const;

const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull();

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  email: text('email').unique(),
  role: text('role', { enum: userRoles }).notNull(),
  status: text('status', { enum: userStatuses }).notNull(),
  secondFactor: text('second_factor', { enum: secondFactors }),
  emailVerifiedAt: integer('email_verified_at', { mode: 'timestamp_ms' }),
  lastAccessAt: integer('last_access_at', { mode: 'timestamp_ms' }),
  createdAt: createdAt(),
});

const ownerId = () =>
  text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });

export const passwords = sqliteTable('passwords', {
  userId: ownerId().primaryKey(),
  salt: text('salt').notNull(),
  verifier: text('verifier').notNull(),
  resetByEmail: integer('reset_by_email', { mode: 'boolean' }).notNull(),
  mustChange: integer('must_change', { mode: 'boolean' }).notNull().default(false),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

export const authenticatorApps = sqliteTable('authenticator_apps', {
  userId: ownerId().primaryKey(),
  encryptedSecret: text('encrypted_secret'),
  pendingSecret: text('pending_secret'),
  lastUsedStep: integer('last_used_step').notNull().default(0),
});

export const recoveryCodes = sqliteTable(
  'recovery_codes',
  {
    userId: ownerId(),
    codeHash: text('code_hash').notNull(),
    usedAt: integer('used_at', { mode: 'timestamp_ms' }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.codeHash] })],
);

export const passkeys = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    userId: ownerId(),
    name: text('name').notNull(),
    kind: text('kind', { enum: passkeyKinds }).notNull(),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull(),
    transports: text('transports', { mode: 'json' }).$type<AuthenticatorTransport[]>().notNull(),
    createdAt: createdAt(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    /** The key that opens the secrets, encrypted so that only this passkey can use it. */
    viewerKey: text('viewer_key'),
  },
  (table) => [index('passkeys_user').on(table.userId)],
);

export const passkeyChallenges = sqliteTable(
  'passkey_challenges',
  {
    challenge: text('challenge').primaryKey(),
    purpose: text('purpose', { enum: passkeyPurposes }).notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('passkey_challenges_expiry').on(table.expiresAt)],
);

export const oneTimeCodes = sqliteTable(
  'one_time_codes',
  {
    userId: ownerId(),
    purpose: text('purpose', { enum: codePurposes }).notNull(),
    codeHash: text('code_hash').notNull(),
    provesEmail: integer('proves_email', { mode: 'boolean' }).notNull(),
    createdAt: createdAt(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.purpose] })],
);

export const sessions = sqliteTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    id: text('id').notNull().unique(),
    userId: ownerId(),
    stage: text('stage', { enum: sessionStages }).notNull(),
    firstFactor: text('first_factor', { enum: firstFactors }).notNull(),
    device: text('device').notNull(),
    place: text('place'),
    createdAt: createdAt(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp_ms' }).notNull(),
    verifiedAt: integer('verified_at', { mode: 'timestamp_ms' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('sessions_user').on(table.userId),
    index('sessions_expiry').on(table.expiresAt),
  ],
);

export const phoneAccessRequests = sqliteTable(
  'phone_access_requests',
  {
    codeHash: text('code_hash').primaryKey(),
    secretHash: text('secret_hash').notNull().unique(),
    number: text('number').notNull(),
    status: text('status', { enum: phoneAccessStatuses }).notNull(),
    device: text('device').notNull(),
    place: text('place'),
    networkHash: text('network_hash').notNull(),
    sameNetwork: integer('same_network', { mode: 'boolean' }),
    phoneSessionId: text('phone_session_id').references(() => sessions.id, {
      onDelete: 'cascade',
    }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('phone_access_requests_session').on(table.phoneSessionId),
    index('phone_access_requests_expiry').on(table.expiresAt),
  ],
);

export const attempts = sqliteTable(
  'attempts',
  {
    key: text('key').primaryKey(),
    count: integer('count').notNull(),
    resetsAt: integer('resets_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('attempts_expiry').on(table.resetsAt)],
);

export const mailSettings = sqliteTable('mail_settings', {
  id: text('id', { enum: ['current'] }).primaryKey(),
  provider: text('provider', { enum: mailProviders }).notNull(),
  sender: text('sender').notNull(),
  encryptedConfiguration: text('encrypted_configuration').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  lostAccessAt: integer('lost_access_at', { mode: 'timestamp_ms' }),
});

export const integrations = sqliteTable('integrations', {
  provider: text('provider', { enum: integrationProviders }).primaryKey(),
  encryptedConfiguration: text('encrypted_configuration').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  checkedAt: integer('checked_at', { mode: 'timestamp_ms' }),
  lostAccessAt: integer('lost_access_at', { mode: 'timestamp_ms' }),
});

export const connections = sqliteTable(
  'connections',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    provider: text('provider', { enum: providers }).notNull(),
    account: text('account').notNull(),
    encryptedCredential: text('encrypted_credential').notNull(),
    expiryKnown: integer('expiry_known', { mode: 'boolean' }).notNull().default(false),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    checkedAt: integer('checked_at', { mode: 'timestamp_ms' }),
    lostAccessAt: integer('lost_access_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    unique().on(table.userId, table.provider, table.account),
  ],
);

export const projects = sqliteTable(
  'projects',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    name: text('name').notNull(),
    telegramAlerts: integer('telegram_alerts', { mode: 'boolean' }).notNull().default(true),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    unique().on(table.userId, table.name),
  ],
);

export const components = sqliteTable(
  'components',
  {
    userId: text('user_id').notNull(),
    id: text('id').notNull(),
    projectId: text('project_id').notNull(),
    name: text('name').notNull(),
    repository: text('repository').notNull(),
    target: text('target', { enum: targets }).notNull(),
    connectionId: text('connection_id'),
    externalId: text('external_id'),
    templateSettings: text('template_settings', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    unique().on(table.userId, table.projectId, table.name),
    foreignKey({
      columns: [table.userId, table.projectId],
      foreignColumns: [projects.userId, projects.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.userId, table.connectionId],
      foreignColumns: [connections.userId, connections.id],
    }).onDelete('restrict'),
    index('components_connection').on(table.userId, table.connectionId),
  ],
);

export const environments = sqliteTable(
  'environments',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    name: text('name', { enum: environmentNames }).notNull(),
    branch: text('branch'),
    workflow: text('workflow'),
    workflowInput: text('workflow_input'),
    workflowAccepts: text('workflow_accepts', { enum: workflowRefs }),
    url: text('url'),
    requiresApproval: integer('requires_approval', { mode: 'boolean' }).notNull().default(true),
    deployedId: text('deployed_id'),
    deployedCommit: text('deployed_commit'),
    deployedVersion: text('deployed_version'),
    deployedAt: integer('deployed_at', { mode: 'timestamp_ms' }),
    lastStatus: text('last_status', { enum: deploymentStatuses }),
    availableCommit: text('available_commit'),
    availableVersion: text('available_version'),
    comparison: text('comparison', { enum: branchComparisons }),
    pendingCommits: integer('pending_commits'),
    checkedAt: integer('checked_at', { mode: 'timestamp_ms' }),
    attemptedAt: integer('attempted_at', { mode: 'timestamp_ms' }),
    checkFailure: text('check_failure'),
    failingProvider: text('failing_provider', { enum: providers }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId, table.name] }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
  ],
);

export const configurationDrafts = sqliteTable(
  'configuration_drafts',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    environment: text('environment', { enum: environmentNames }).notNull(),
    changes: text('changes', { mode: 'json' }).$type<Changes>().notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId, table.environment] }),
    foreignKey({
      columns: [table.userId, table.componentId, table.environment],
      foreignColumns: [environments.userId, environments.componentId, environments.name],
    }).onDelete('cascade'),
  ],
);

/** A server that waits for its owner, from the QR in its terminal until its app runs again. */
export const serverLinks = sqliteTable(
  'server_links',
  {
    id: text('id').primaryKey(),
    /** What finds it: the code of the terminal, or half of the order that was copied. */
    codeHash: text('code_hash').notNull().unique(),
    tokenHash: text('token_hash').unique(),
    status: text('status', { enum: linkStatuses }).notNull(),
    machine: text('machine', { mode: 'json' }).$type<Machine>(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    componentId: text('component_id'),
    environment: text('environment', { enum: environmentNames }),
    path: text('path'),
    approval: text('approval', { mode: 'json' }).$type<Approval>(),
    report: text('report', { mode: 'json' }).$type<Report>(),
    application: text('application', { mode: 'json' }).$type<{ kept: string[] }>(),
    seenAt: integer('seen_at', { mode: 'timestamp_ms' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('server_links_expiry').on(table.expiresAt)],
);

/** The last server that said it uses the configuration of an environment. */
export const linkedServers = sqliteTable(
  'linked_servers',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    environment: text('environment', { enum: environmentNames }).notNull(),
    name: text('name').notNull(),
    recipient: text('recipient').notNull(),
    passkey: text('passkey').notNull(),
    /** Nothing until it applies one. */
    version: integer('version'),
    appliedAt: integer('applied_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId, table.environment] }),
    foreignKey({
      columns: [table.userId, table.componentId, table.environment],
      foreignColumns: [environments.userId, environments.componentId, environments.name],
    }).onDelete('cascade'),
  ],
);

/** The public half of the keys that open the secrets of a person. */
export const vaults = sqliteTable('vaults', {
  userId: ownerId().primaryKey(),
  repository: text('repository').notNull(),
  recovery: text('recovery').notNull(),
  viewer: text('viewer'),
  places: text('places', { mode: 'json' }).$type<Hideout[]>().notNull(),
  createdAt: createdAt(),
  checkedAt: integer('checked_at', { mode: 'timestamp_ms' }).notNull(),
});

export const deployments = sqliteTable(
  'deployments',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    environment: text('environment', { enum: environmentNames }).notNull(),
    externalId: text('external_id').notNull(),
    number: integer('number'),
    version: text('version'),
    commit: text('commit_sha'),
    branch: text('branch'),
    title: text('title').notNull(),
    status: text('status', { enum: deploymentStatuses }).notNull(),
    url: text('url'),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.componentId, table.environment, table.externalId],
    }),
    unique().on(table.userId, table.componentId, table.environment, table.number),
    index('deployments_recent').on(
      table.userId,
      table.componentId,
      table.environment,
      table.createdAt,
    ),
    foreignKey({
      columns: [table.userId, table.componentId, table.environment],
      foreignColumns: [environments.userId, environments.componentId, environments.name],
    }).onDelete('cascade'),
  ],
);

export const operations = sqliteTable(
  'operations',
  {
    userId: text('user_id').notNull(),
    id: text('id').notNull(),
    componentId: text('component_id').notNull(),
    environment: text('environment', { enum: environmentNames }).notNull(),
    kind: text('kind', { enum: operationKinds }).notNull(),
    method: text('method', { enum: operationMethods }).notNull(),
    trigger: text('trigger', { enum: operationTriggers }).notNull(),
    idempotencyKey: text('idempotency_key'),
    sourceId: text('source_id'),
    commit: text('commit_sha').notNull(),
    version: text('version'),
    title: text('title').notNull(),
    replacedCommit: text('replaced_commit'),
    replacedVersion: text('replaced_version'),
    targetId: text('target_id'),
    externalId: text('external_id'),
    attempt: integer('attempt').notNull().default(1),
    status: text('status', { enum: operationStatuses }).notNull(),
    stages: text('stages', { mode: 'json' }).$type<Stage[]>().notNull(),
    switchRequested: integer('switch_requested', { mode: 'boolean' }).notNull().default(false),
    url: text('url'),
    failure: text('failure'),
    createdAt: createdAt(),
    checkedAt: integer('checked_at', { mode: 'timestamp_ms' }),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    foreignKey({
      columns: [table.userId, table.componentId, table.environment],
      foreignColumns: [environments.userId, environments.componentId, environments.name],
    }).onDelete('cascade'),
    uniqueIndex('operations_running')
      .on(table.userId, table.componentId, table.environment)
      .where(sql`status = 'running'`),
    index('operations_waiting').on(table.userId, table.createdAt).where(sql`status = 'waiting'`),
    uniqueIndex('operations_idempotency').on(table.userId, table.idempotencyKey),
    index('operations_component').on(table.userId, table.componentId, table.createdAt),
  ],
);

export const releaseNotes = sqliteTable(
  'release_notes',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    baseCommit: text('base_commit').notNull(),
    headCommit: text('head_commit').notNull(),
    notes: text('notes', { mode: 'json' }).$type<ReleaseNotes>().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.componentId, table.baseCommit, table.headCommit],
    }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
  ],
);

export const autoDeployPauses = sqliteTable(
  'auto_deploy_pauses',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    operationId: text('operation_id').notNull(),
    previousTrigger: text('previous_trigger'),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId] }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
  ],
);

export const versionSettings = sqliteTable(
  'version_settings',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    source: text('source').notNull(),
    target: text('target').notNull(),
    align: text('align', { mode: 'json' }).$type<string[]>().notNull(),
    manifest: text('manifest').notNull(),
    workflow: text('workflow').notNull(),
    changelog: integer('changelog', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId] }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
  ],
);

export const versions = sqliteTable(
  'versions',
  {
    userId: text('user_id').notNull(),
    id: text('id').notNull(),
    componentId: text('component_id').notNull(),
    tag: text('tag').notNull(),
    previousTag: text('previous_tag'),
    source: text('source').notNull(),
    target: text('target').notNull(),
    workflow: text('workflow').notNull(),
    commit: text('commit_sha').notNull(),
    heads: text('heads', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    checks: text('checks', { mode: 'json' }).$type<VersionCheck[]>().notNull(),
    merges: text('merges', { mode: 'json' }).$type<Merge[]>().notNull(),
    notes: text('notes', { mode: 'json' }).$type<ReleaseNotes>(),
    changelog: text('changelog', { mode: 'json' }).$type<ChangelogEntry>(),
    rehearsed: integer('rehearsed').notNull().default(0),
    status: text('status', { enum: versionStatuses }).notNull(),
    trigger: text('trigger', { enum: operationTriggers }).notNull().default('manual'),
    refusal: text('refusal', { mode: 'json' }).$type<Refusal>(),
    createdAt: createdAt(),
    rehearsedAt: integer('rehearsed_at', { mode: 'timestamp_ms' }),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
    index('versions_component').on(table.userId, table.componentId),
  ],
);

/** The version of each component that is created once its CI passes, or why it was not. */
export const awaitedVersions = sqliteTable(
  'awaited_versions',
  {
    userId: text('user_id').notNull(),
    componentId: text('component_id').notNull(),
    versionId: text('version_id').notNull(),
    tag: text('tag').notNull(),
    commit: text('commit_sha').notNull(),
    deployPre: integer('deploy_pre', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: awaitedStatuses }).notNull(),
    reason: text('reason').$type<RunReason>(),
    device: text('device').notNull(),
    place: text('place'),
    createdAt: createdAt(),
    attemptAt: integer('attempt_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId] }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
    index('awaited_versions_due').on(table.attemptAt),
  ],
);

export const schedules = sqliteTable(
  'schedules',
  {
    userId: text('user_id').notNull(),
    id: text('id').notNull(),
    componentId: text('component_id').notNull(),
    environment: text('environment', { enum: environmentNames }).notNull(),
    branch: text('branch'),
    commit: text('commit_sha'),
    version: text('version'),
    action: text('action', { enum: scheduleActions }).notNull().default('deploy'),
    level: text('level', { enum: scheduleLevels }),
    latest: integer('latest', { mode: 'boolean' }).notNull().default(false),
    date: text('date').notNull(),
    time: text('time').notNull(),
    deployTime: text('deploy_time'),
    repeat: text('repeat', { enum: repetitions }).notNull(),
    requireCi: integer('require_ci', { mode: 'boolean' }).notNull(),
    requirePre: integer('require_pre', { mode: 'boolean' }).notNull(),
    requireIdle: integer('require_idle', { mode: 'boolean' }).notNull(),
    requireApproval: integer('require_approval', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: scheduleStatuses }).notNull(),
    nextRunAt: integer('next_run_at', { mode: 'timestamp_ms' }).notNull(),
    attemptAt: integer('attempt_at', { mode: 'timestamp_ms' }).notNull(),
    /** When it will deploy, once a rule has moved it from the time it had. */
    movedTo: integer('moved_to', { mode: 'timestamp_ms' }),
    blockedBy: text('blocked_by', { mode: 'json' }).$type<Blocker[]>().notNull(),
    lastRunAt: integer('last_run_at', { mode: 'timestamp_ms' }),
    lastDeploymentId: text('last_deployment_id'),
    createdAt: createdAt(),
    /** It stays for its history, which goes on without it. */
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    foreignKey({
      columns: [table.userId, table.componentId, table.environment],
      foreignColumns: [environments.userId, environments.componentId, environments.name],
    }).onDelete('cascade'),
    index('schedules_due').on(table.status, table.attemptAt),
  ],
);

/** Each time that a schedule has run: a version from its rehearsal on, or how a deployment went. */
export const scheduleRuns = sqliteTable(
  'schedule_runs',
  {
    userId: text('user_id').notNull(),
    id: text('id').notNull(),
    scheduleId: text('schedule_id').notNull(),
    componentId: text('component_id').notNull(),
    action: text('action', { enum: scheduleActions }),
    environment: text('environment', { enum: environmentNames }),
    content: text('content'),
    status: text('status', { enum: runStatuses }).notNull(),
    plannedAt: integer('planned_at', { mode: 'timestamp_ms' }).notNull(),
    deployAt: integer('deploy_at', { mode: 'timestamp_ms' }),
    /** When it was going to be deployed, had a rule not moved it. */
    movedFrom: integer('moved_from', { mode: 'timestamp_ms' }),
    movedBy: text('moved_by', { enum: ruleBreaks }),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    attemptAt: integer('attempt_at', { mode: 'timestamp_ms' }),
    approved: integer('approved', { mode: 'boolean' }).notNull().default(false),
    versionId: text('version_id'),
    tag: text('tag'),
    previousTag: text('previous_tag'),
    commit: text('commit_sha'),
    taggedAt: integer('tagged_at', { mode: 'timestamp_ms' }),
    preOperationId: text('pre_operation_id'),
    operationId: text('operation_id'),
    reason: text('reason').$type<RunReason>(),
    branches: text('branches', { mode: 'json' }).$type<string[]>(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    foreignKey({
      columns: [table.userId, table.scheduleId],
      foreignColumns: [schedules.userId, schedules.id],
    }).onDelete('cascade'),
    uniqueIndex('schedule_runs_planned').on(table.userId, table.scheduleId, table.plannedAt),
    index('schedule_runs_due').on(table.attemptAt),
  ],
);

export const nexusSchedules = sqliteTable(
  'nexus_schedules',
  {
    id: text('id').primaryKey(),
    action: text('action', { enum: scheduleActions }).notNull(),
    level: text('level', { enum: scheduleLevels }),
    date: text('date').notNull(),
    time: text('time').notNull(),
    deployTime: text('deploy_time'),
    /** From 1, Monday, to 7. Without it, the same day that the version is created. */
    deployDay: integer('deploy_day'),
    repeat: text('repeat', { enum: repetitions }).notNull(),
    requireIdle: integer('require_idle', { mode: 'boolean' }).notNull(),
    requireApproval: integer('require_approval', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: nexusScheduleStatuses }).notNull(),
    nextRunAt: integer('next_run_at', { mode: 'timestamp_ms' }).notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    username: text('username'),
    createdAt: createdAt(),
  },
  (table) => [index('nexus_schedules_due').on(table.status, table.nextRunAt)],
);

/** It outlives its schedule, because it tells which versions were made by themselves. */
export const nexusRuns = sqliteTable(
  'nexus_runs',
  {
    id: text('id').primaryKey(),
    scheduleId: text('schedule_id').references(() => nexusSchedules.id, { onDelete: 'set null' }),
    action: text('action', { enum: scheduleActions }),
    status: text('status', { enum: nexusRunStatuses }).notNull(),
    plannedAt: integer('planned_at', { mode: 'timestamp_ms' }).notNull(),
    deployAt: integer('deploy_at', { mode: 'timestamp_ms' }),
    /** When it was going to be deployed, had a rule not moved it. */
    movedFrom: integer('moved_from', { mode: 'timestamp_ms' }),
    movedBy: text('moved_by', { enum: ruleBreaks }),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    attemptAt: integer('attempt_at', { mode: 'timestamp_ms' }),
    approved: integer('approved', { mode: 'boolean' }).notNull().default(false),
    version: text('version'),
    previousVersion: text('previous_version'),
    createdVersionAt: integer('created_version_at', { mode: 'timestamp_ms' }),
    deploymentId: text('deployment_id'),
    deployedAt: integer('deployed_at', { mode: 'timestamp_ms' }),
    returned: integer('returned', { mode: 'boolean' }).notNull().default(false),
    reason: text('reason').$type<NexusRunReason>(),
  },
  (table) => [
    uniqueIndex('nexus_runs_planned').on(table.scheduleId, table.plannedAt),
    index('nexus_runs_due').on(table.attemptAt),
  ],
);

/** What people have done, with the name they had, which stays when the user is deleted. */
export const nexusSteps = sqliteTable(
  'nexus_steps',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: nexusStepKinds }).notNull(),
    version: text('version'),
    deploymentId: text('deployment_id'),
    runId: text('run_id').references(() => nexusRuns.id, { onDelete: 'set null' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    username: text('username').notNull(),
    createdAt: createdAt(),
    /** When to look again at how it is going, until it ends. */
    followAt: integer('follow_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('nexus_steps_follow').on(table.followAt),
    index('nexus_steps_version').on(table.version),
    index('nexus_steps_date').on(table.createdAt),
  ],
);

/** A single row: the last version of Nexus that somebody left waiting for its CI. */
export const nexusAwaited = sqliteTable('nexus_awaited', {
  id: integer('id').primaryKey(),
  version: text('version').notNull(),
  commit: text('commit_sha').notNull(),
  deploy: integer('deploy', { mode: 'boolean' }).notNull(),
  status: text('status', { enum: awaitedStatuses }).notNull(),
  reason: text('reason').$type<RunReason>(),
  deploymentId: text('deployment_id'),
  userId: ownerId(),
  username: text('username').notNull(),
  device: text('device').notNull(),
  place: text('place'),
  createdAt: createdAt(),
  attemptAt: integer('attempt_at', { mode: 'timestamp_ms' }),
});

/** A single row, and none until somebody changes them. */
export const nexusRules = sqliteTable('nexus_rules', {
  id: integer('id').primaryKey(),
  avoidWeekends: integer('avoid_weekends', { mode: 'boolean' }).notNull(),
  avoidHours: integer('avoid_hours', { mode: 'boolean' }).notNull(),
  closesAt: text('closes_at').notNull(),
  opensAt: text('opens_at').notNull(),
});

export const rules = sqliteTable(
  'rules',
  {
    userId: ownerId(),
    id: text('id').notNull(),
    kind: text('kind', { enum: ruleKinds }).notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    everywhere: integer('everywhere', { mode: 'boolean' }).notNull(),
    closesAt: text('closes_at'),
    opensAt: text('opens_at'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

export const ruleComponents = sqliteTable(
  'rule_components',
  {
    userId: text('user_id').notNull(),
    ruleId: text('rule_id').notNull(),
    componentId: text('component_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.ruleId, table.componentId] }),
    foreignKey({
      columns: [table.userId, table.ruleId],
      foreignColumns: [rules.userId, rules.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
  ],
);

export const alertPreferences = sqliteTable('alert_preferences', {
  userId: ownerId().primaryKey(),
  proFailure: integer('pro_failure', { mode: 'boolean' }).notNull(),
  preFailure: integer('pre_failure', { mode: 'boolean' }).notNull(),
  approvalPending: integer('approval_pending', { mode: 'boolean' }).notNull(),
  success: integer('success', { mode: 'boolean' }).notNull(),
  connections: integer('connections', { mode: 'boolean' }).notNull().default(true),
});

export const adminAlerts = sqliteTable(
  'admin_alerts',
  {
    userId: ownerId(),
    channel: text('channel', { enum: alertChannels }).notNull(),
    alerts: text('alerts', { mode: 'json' }).$type<AdminPreferences>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.channel] })],
);

export const alerts = sqliteTable(
  'alerts',
  {
    userId: ownerId(),
    channel: text('channel', { enum: alertChannels }).notNull().default('mail'),
    key: text('key').notNull(),
    content: text('content', { mode: 'json' }).$type<AlertContent>(),
    attempts: integer('attempts').notNull(),
    attemptAt: integer('attempt_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.channel, table.key] }),
    index('alerts_due').on(table.attemptAt),
  ],
);

export const pushDevices = sqliteTable(
  'push_devices',
  {
    userId: ownerId(),
    id: text('id').notNull(),
    sessionId: text('session_id').notNull(),
    name: text('name').notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index('push_devices_session').on(table.sessionId),
  ],
);

export const pushPreferences = sqliteTable('push_preferences', {
  userId: ownerId().primaryKey(),
  alerts: text('alerts', { mode: 'json' }).$type<Preferences>().notNull(),
});

export const pushKeys = sqliteTable('push_keys', {
  id: text('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  encryptedKey: text('encrypted_key').notNull(),
});

export const telegramAccounts = sqliteTable(
  'telegram_accounts',
  {
    userId: ownerId().primaryKey(),
    chatId: text('chat_id').notNull(),
    name: text('name').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    alerts: text('alerts', { mode: 'json' }).$type<Preferences>().notNull(),
    lastAlertAt: integer('last_alert_at', { mode: 'timestamp_ms' }),
    lostAccessAt: integer('lost_access_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
  },
  (table) => [index('telegram_accounts_chat').on(table.chatId)],
);

export const telegramLinks = sqliteTable('telegram_links', {
  userId: ownerId().primaryKey(),
  codeHash: text('code_hash').notNull().unique(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});

export const telegramSettings = sqliteTable('telegram_settings', {
  id: text('id').primaryKey(),
  texts: text('texts', { mode: 'json' }).$type<StoredTexts>(),
  replies: text('replies', { mode: 'json' }).$type<Reply[]>(),
  limits: text('limits', { mode: 'json' }).$type<Limits>(),
  phrases: text('phrases', { mode: 'json' }).$type<StoredPhrases>(),
  /** Once someone has chosen or removed the photo, Nexus stops suggesting one. */
  photoChosen: integer('photo_chosen', { mode: 'boolean' }).notNull().default(false),
});

/** Whoever has written to the bot. What they wrote is not kept. */
export const telegramPeople = sqliteTable(
  'telegram_people',
  {
    chatId: text('chat_id').primaryKey(),
    name: text('name').notNull(),
    username: text('username'),
    status: text('status', { enum: telegramStatuses }).notNull().default('open'),
    /** Nothing here while muted means until someone lifts it. */
    mutedUntil: integer('muted_until', { mode: 'timestamp_ms' }),
    warnings: integer('warnings').notNull().default(0),
    mutes: integer('mutes').notNull().default(0),
    moderatedAt: integer('moderated_at', { mode: 'timestamp_ms' }),
    day: text('day').notNull(),
    messagesToday: integer('messages_today').notNull().default(0),
    minuteStartedAt: integer('minute_started_at', { mode: 'timestamp_ms' }).notNull(),
    messagesInMinute: integer('messages_in_minute').notNull().default(0),
    /** Telegram sends an update again when it misses the answer. */
    lastUpdateId: integer('last_update_id'),
    firstMessageAt: integer('first_message_at', { mode: 'timestamp_ms' }).notNull(),
    lastMessageAt: integer('last_message_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('telegram_people_last_message').on(table.lastMessageAt)],
);

export const telegramModeration = sqliteTable(
  'telegram_moderation',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => telegramPeople.chatId, { onDelete: 'cascade' }),
    summary: text('summary').notNull(),
    /** Nobody when the bot did it by itself. */
    moderator: text('moderator'),
    createdAt: createdAt(),
  },
  (table) => [index('telegram_moderation_chat').on(table.chatId, table.createdAt)],
);

const madeBy = () => text('user_id').references(() => users.id, { onDelete: 'set null' });

export const sentMails = sqliteTable(
  'sent_mails',
  {
    id: text('id').primaryKey(),
    userId: madeBy(),
    recipient: text('recipient').notNull(),
    kind: text('kind', { enum: mailKinds }).notNull(),
    subject: text('subject').notNull(),
    sender: text('sender'),
    provider: text('provider', { enum: mailProviders }),
    status: text('status', { enum: mailStatuses }).notNull(),
    reason: text('reason', { enum: mailReasons }),
    attempts: text('attempts', { mode: 'json' })
      .$type<{ at: string; reason: MailReason | null }[]>()
      .notNull(),
    alertKey: text('alert_key'),
    alert: text('alert', { mode: 'json' }).$type<AlertContent>(),
    preview: text('preview', { mode: 'json' }).$type<Preview>(),
    createdAt: createdAt(),
  },
  (table) => [
    index('sent_mails_date').on(table.createdAt),
    uniqueIndex('sent_mails_alert').on(table.userId, table.alertKey),
  ],
);

export const activity = sqliteTable(
  'activity',
  {
    id: text('id').primaryKey(),
    userId: madeBy(),
    action: text('action').notNull(),
    area: text('area', { enum: activityAreas }).notNull(),
    summary: text('summary').notNull(),
    status: text('status', { enum: activityStatuses }).notNull(),
    device: text('device'),
    place: text('place'),
    change: text('change', { mode: 'json' }).$type<{
      before: string | null;
      after: string | null;
    }>(),
    operationId: text('operation_id'),
    createdAt: createdAt(),
  },
  (table) => [
    index('activity_date').on(table.createdAt),
    index('activity_operation').on(table.operationId),
  ],
);
