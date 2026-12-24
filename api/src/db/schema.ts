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
import type { ReleaseNotes } from '../domain/release-notes';
import type { Stage } from '../domain/stages';

export const userRoles = ['user', 'superadmin'] as const;
export const userStatuses = ['invited', 'active', 'disabled'] as const;
export const providers = ['github', 'vercel', 'render', 'npm'] as const;
export const integrationProviders = ['github', 'vercel'] as const;
export const targets = ['server', 'vercel', 'render', 'npm', 'mobile'] as const;
export const secondFactors = ['app', 'email'] as const;
export const firstFactors = ['password', 'emailCode'] as const;
export const sessionStages = ['secondFactor', 'setup', 'newPassword', 'active'] as const;
export const codePurposes = ['access', 'secondFactor', 'recovery'] as const;
export const mailProviders = ['resend', 'smtp'] as const;
export const environmentNames = ['pre', 'pro'] as const;
export const branchComparisons = ['identical', 'ahead', 'behind', 'diverged'] as const;
export const deploymentStatuses = ['running', 'succeeded', 'failed', 'cancelled'] as const;
export const workflowRefs = ['ref', 'tag'] as const;
export const operationKinds = ['deploy', 'rollback'] as const;
export const operationMethods = ['workflow', 'promote', 'build', 'instant'] as const;
export const operationTriggers = ['manual', 'schedule'] as const;
export const operationStatuses = [
  'waiting',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'rejected',
] as const;

const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull();

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  email: text('email').notNull().unique(),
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
});

export const integrations = sqliteTable('integrations', {
  provider: text('provider', { enum: integrationProviders }).primaryKey(),
  encryptedConfiguration: text('encrypted_configuration').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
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
    checkFailure: text('check_failure'),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId, table.name] }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
  ],
);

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
