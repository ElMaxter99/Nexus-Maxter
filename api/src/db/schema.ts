import {
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';

export const userRoles = ['user', 'superadmin'] as const;
export const userStatuses = ['invited', 'active', 'disabled'] as const;
export const providers = ['github', 'vercel', 'render'] as const;
export const targets = ['server', 'vercel', 'render', 'npm', 'mobile'] as const;
export const environmentNames = ['pre', 'pro'] as const;

const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull();

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  email: text('email').notNull().unique(),
  role: text('role', { enum: userRoles }).notNull(),
  status: text('status', { enum: userStatuses }).notNull(),
  createdAt: createdAt(),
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
    branch: text('branch').notNull(),
    url: text('url'),
    deployedCommit: text('deployed_commit'),
    deployedVersion: text('deployed_version'),
    checkedAt: integer('checked_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.componentId, table.name] }),
    foreignKey({
      columns: [table.userId, table.componentId],
      foreignColumns: [components.userId, components.id],
    }).onDelete('cascade'),
  ],
);
