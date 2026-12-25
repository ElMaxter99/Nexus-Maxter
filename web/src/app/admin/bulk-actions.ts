import type { Api } from '../core/api';
import { plural } from '../core/text';
import { sessionsText, type UserSummary } from './user-details';

export type BulkAction = {
  question: (who: string) => string;
  title: (who: string) => string;
  confirm: string;
  running: string;
  done: string;
  danger?: boolean;
  suits: (user: UserSummary) => boolean;
  detail: (user: UserSummary) => string;
  /** How much it has done, to add it up in the final message. */
  run: (api: Api, user: UserSummary) => Promise<number>;
  outcome: (total: number) => string;
};

const pathOf = ({ id }: UserSummary) => `/admin/users/${id}`;

export const bulkActions = {
  mail: {
    question: (who) => `¿Enviar a ${who} un código para cambiar la contraseña?`,
    title: (who) => `Enviar correo a ${who}`,
    confirm: 'Enviar',
    running: 'Enviando',
    done: 'Enviado',
    suits: ({ status, email }) => status !== 'disabled' && email !== null,
    detail: ({ email }) => email ?? '',
    run: async (api, user) => {
      await api.post(`${pathOf(user)}/password/mail`, { closeSessions: false });
      return 1;
    },
    outcome: (total) => plural(total, 'correo enviado', 'correos enviados'),
  },
  closeSessions: {
    question: (who) => `¿Cerrar las sesiones de ${who}?`,
    title: (who) => `Cerrar las sesiones de ${who}`,
    confirm: 'Cerrar sesiones',
    running: 'Cerrando',
    done: 'Cerradas',
    suits: ({ sessions }) => sessions > 0,
    detail: ({ sessions }) => sessionsText(sessions),
    run: async (api, user) =>
      (await api.post<{ closed: number }>(`${pathOf(user)}/sessions/close`, {})).closed,
    outcome: (total) => plural(total, 'sesión cerrada', 'sesiones cerradas'),
  },
  suspend: {
    question: (who) => `¿Suspender a ${who}?`,
    title: (who) => `Suspender ${who}`,
    confirm: 'Suspender',
    running: 'Suspendiendo',
    done: 'Suspendido',
    danger: true,
    suits: ({ status }) => status !== 'disabled',
    detail: ({ sessions }) => sessionsText(sessions),
    run: async (api, user) => {
      await api.post(`${pathOf(user)}/disable`);
      return 1;
    },
    outcome: (total) => plural(total, 'cuenta suspendida', 'cuentas suspendidas'),
  },
} satisfies Record<string, BulkAction>;

export type BulkActionName = keyof typeof bulkActions;
