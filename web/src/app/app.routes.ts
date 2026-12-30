import { inject } from '@angular/core';
import { Router, type Routes, type UrlSegment } from '@angular/router';
import { isProvider } from './connections/providers';
import { goHome, inStage, signedInFirst, signedOut, withoutPrefix } from './core/guards';
import { toProjectHistory } from './projects/to-project-history';

const knownProvider = (_: unknown, [, provider]: UrlSegment[]) => isProvider(provider?.path ?? '');

export const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [goHome], children: [] },
  {
    path: 'login',
    title: 'Entrar',
    canActivate: [signedOut],
    loadComponent: () => import('./access/login').then((file) => file.Login),
  },
  {
    path: 'accounts/add',
    title: 'Añadir cuenta',
    canActivate: [inStage('active')],
    data: { adding: true },
    loadComponent: () => import('./access/login').then((file) => file.Login),
  },
  {
    path: 'login/code',
    title: 'Entrar con un código',
    canActivate: [signedOut],
    data: { purpose: 'access' },
    loadComponent: () => import('./access/request-code').then((file) => file.RequestCode),
  },
  {
    path: 'code',
    title: 'Código',
    canActivate: [signedOut],
    data: { purpose: 'access' },
    loadComponent: () => import('./access/redeem-code').then((file) => file.RedeemCode),
  },
  {
    path: 'recover',
    title: 'Recuperar contraseña',
    canActivate: [signedOut],
    data: { purpose: 'recovery' },
    loadComponent: () => import('./access/request-code').then((file) => file.RequestCode),
  },
  {
    path: 'recover/code',
    title: 'Recuperar contraseña',
    canActivate: [signedOut],
    data: { purpose: 'recovery' },
    loadComponent: () => import('./access/redeem-code').then((file) => file.RedeemCode),
  },
  {
    path: 'second-factor',
    title: 'Segundo factor',
    canActivate: [inStage('secondFactor')],
    loadComponent: () => import('./access/second-factor').then((file) => file.SecondFactor),
  },
  {
    path: 'new-password',
    title: 'Contraseña nueva',
    canActivate: [inStage('newPassword')],
    loadComponent: () => import('./access/new-password').then((file) => file.NewPassword),
  },
  {
    path: 'change-password',
    title: 'Contraseña nueva',
    canActivate: [inStage('changePassword')],
    loadComponent: () => import('./access/new-password').then((file) => file.NewPassword),
  },
  {
    path: 'setup',
    canActivate: [inStage('setup')],
    children: [
      {
        path: 'password',
        title: 'Define tu contraseña',
        loadComponent: () => import('./access/setup-password').then((file) => file.SetupPassword),
      },
      {
        path: 'second-factor',
        canActivate: [inStage('setup', 'user')],
        title: 'Segundo factor',
        loadComponent: () => import('./access/setup-factor').then((file) => file.SetupFactor),
      },
      {
        path: 'app',
        title: 'App de autenticación',
        loadComponent: () => import('./access/setup-app').then((file) => file.SetupApp),
      },
    ],
  },
  {
    path: 'connections',
    pathMatch: 'full',
    title: 'Conexiones',
    canActivate: [inStage('active', 'user')],
    loadComponent: () =>
      import('./connections/first-connections').then((file) => file.FirstConnections),
  },
  {
    path: '',
    loadComponent: () => import('./shell/shell').then((file) => file.Shell),
    children: [
      {
        path: 'switching',
        loadComponent: () => import('./shell/switching').then((file) => file.Switching),
      },
      {
        path: 'other-account',
        title: 'Otra cuenta',
        canActivate: [inStage('active')],
        loadComponent: () => import('./accounts/other-account').then((file) => file.OtherAccount),
      },
      {
        path: 'approve',
        title: 'Entrar en un ordenador',
        canActivate: [signedInFirst],
        loadComponent: () => import('./phone/approve-page').then((file) => file.ApprovePage),
      },
      {
        path: 'link/:id',
        title: 'Conectar servidor',
        canActivate: [signedInFirst],
        loadComponent: () => import('./servers/choose-page').then((file) => file.ChoosePage),
      },
      {
        path: 'account',
        canActivate: [inStage('active')],
        children: [
          { path: '', pathMatch: 'full', redirectTo: '/settings/account' },
          {
            path: 'password',
            title: 'Cambiar contraseña',
            loadComponent: () =>
              import('./account/change-password').then((file) => file.ChangePassword),
          },
          {
            path: 'passkeys',
            title: 'Passkeys',
            loadComponent: () => import('./account/passkeys').then((file) => file.PasskeysPage),
          },
          {
            path: 'recovery',
            title: 'Código de recuperación',
            loadComponent: () => import('./vault/recovery-page').then((file) => file.RecoveryPage),
          },
          {
            path: 'recovery/check',
            title: 'Comprobar el código',
            loadComponent: () =>
              import('./vault/recovery-check').then((file) => file.RecoveryCheck),
          },
          {
            path: 'recovery/change',
            title: 'Cambiar código',
            loadComponent: () => import('./vault/code-change').then((file) => file.CodeChange),
          },
          {
            path: 'scan',
            title: 'Escanear QR',
            loadComponent: () => import('./phone/scan-page').then((file) => file.ScanPage),
          },
          {
            path: 'app',
            title: 'App de autenticación',
            loadComponent: () => import('./account/change-app').then((file) => file.ChangeApp),
          },
          { path: 'version', pathMatch: 'full', redirectTo: '/nexus' },
          { path: 'version/new', redirectTo: '/nexus/new' },
          { path: 'version/deployments/:id', redirectTo: '/nexus/deployments/:id' },
        ],
      },
      {
        path: 'settings/alerts/telegram/connect',
        title: 'Conectar Telegram',
        canActivate: [inStage('active', 'superadmin')],
        loadComponent: () =>
          import('./telegram/connect-telegram').then((file) => file.ConnectTelegram),
      },
      {
        path: 'superadmin',
        children: [
          {
            path: '**',
            canActivate: [inStage('active', 'superadmin'), withoutPrefix('/superadmin')],
            children: [],
          },
        ],
      },
      {
        path: 'settings',
        canActivate: [inStage('active')],
        loadComponent: () => import('./settings/settings').then((file) => file.Settings),
        children: [
          {
            path: '',
            title: 'Ajustes',
            loadComponent: () =>
              import('./settings/settings-home').then((file) => file.SettingsHome),
          },
          {
            path: 'account',
            title: 'Cuenta',
            loadComponent: () =>
              import('./settings/account-group').then((file) => file.AccountGroup),
          },
          {
            path: 'security',
            title: 'Seguridad',
            loadComponent: () =>
              import('./settings/security-group').then((file) => file.SecurityGroup),
          },
          {
            path: 'alerts',
            title: 'Avisos',
            loadComponent: () => import('./settings/alerts-group').then((file) => file.AlertsGroup),
          },
          {
            path: 'alerts/app',
            title: 'Avisos en la app',
            loadComponent: () => import('./settings/app-devices').then((file) => file.AppDevices),
          },
          {
            path: 'alerts/telegram',
            title: 'Telegram',
            canActivate: [inStage('active', 'superadmin')],
            loadComponent: () =>
              import('./settings/telegram-channel').then((file) => file.TelegramChannel),
          },
          {
            path: 'app',
            title: 'App',
            loadComponent: () => import('./settings/app-group').then((file) => file.AppGroup),
          },
          {
            path: 'connections',
            title: 'Conexiones',
            canActivate: [inStage('active', 'user')],
            loadComponent: () =>
              import('./settings/connections-group').then((file) => file.ConnectionsGroup),
          },
        ],
      },
      {
        path: 'projects/:projectId/components/new',
        title: 'Añadir componente',
        canActivate: [inStage('active', 'user')],
        loadComponent: () => import('./setup/add-component').then((file) => file.AddComponent),
      },
      {
        path: 'components/:id/workflows',
        title: 'Actualizar workflows',
        canActivate: [inStage('active', 'user')],
        loadComponent: () =>
          import('./setup/update-workflows').then((file) => file.UpdateWorkflows),
      },
      {
        path: 'schedules',
        canActivate: [inStage('active', 'user')],
        children: [
          {
            path: '',
            title: 'Programados',
            loadComponent: () => import('./schedules/schedules').then((file) => file.Schedules),
          },
          { path: 'history', pathMatch: 'full', redirectTo: '/schedules' },
          {
            path: 'history/:id',
            title: 'Ejecución',
            loadComponent: () => import('./schedules/run-page').then((file) => file.RunPage),
          },
          {
            path: 'rules',
            title: 'Reglas',
            loadComponent: () => import('./schedules/rules').then((file) => file.Rules),
          },
          {
            path: 'new',
            title: 'Programar',
            loadComponent: () =>
              import('./schedules/schedule-form').then((file) => file.ScheduleForm),
          },
          {
            path: ':id',
            title: 'Programado',
            loadComponent: () =>
              import('./schedules/schedule-details').then((file) => file.ScheduleDetails),
          },
          {
            path: ':id/edit',
            title: 'Programar',
            loadComponent: () =>
              import('./schedules/schedule-form').then((file) => file.ScheduleForm),
          },
        ],
      },
      {
        path: 'components/:id',
        canActivate: [inStage('active', 'user')],
        children: [
          {
            path: '',
            pathMatch: 'full',
            title: 'Componente',
            loadComponent: () => import('./projects/component').then((file) => file.ComponentPage),
          },
          {
            path: 'settings',
            title: 'Ajustes del componente',
            loadComponent: () =>
              import('./projects/component-settings').then((file) => file.ComponentSettings),
          },
          {
            path: 'merge',
            title: 'Mezclar rama en PRE',
            loadComponent: () => import('./merges/merge-page').then((file) => file.MergePage),
          },
          {
            path: 'settings/versions',
            title: 'Versiones',
            loadComponent: () =>
              import('./versions/version-settings').then((file) => file.VersionSettingsPage),
          },
          {
            path: 'configuration',
            title: 'Configuración',
            loadComponent: () =>
              import('./configuration/configuration-page').then((file) => file.ConfigurationPage),
          },
          {
            path: 'configuration/import',
            title: 'Importar .env',
            loadComponent: () =>
              import('./configuration/import-page').then((file) => file.ImportPage),
          },
          {
            path: 'configuration/connect',
            title: 'Conectar servidor',
            loadComponent: () => import('./servers/connect-page').then((file) => file.ConnectPage),
          },
          {
            path: 'configuration/:environment/server',
            title: 'Servidor',
            loadComponent: () => import('./servers/server-page').then((file) => file.ServerPage),
          },
          {
            path: 'configuration/recovery',
            title: 'Recuperar secretos',
            loadComponent: () => import('./vault/code-change').then((file) => file.CodeChange),
          },
          {
            path: 'configuration/:environment/review',
            title: 'Revisar cambios',
            loadComponent: () =>
              import('./configuration/review-page').then((file) => file.ReviewPage),
          },
          {
            path: 'configuration/:environment/versions',
            title: 'Versiones',
            loadComponent: () =>
              import('./configuration/versions-page').then((file) => file.VersionsPage),
          },
          {
            path: 'versions/new',
            title: 'Crear versión',
            loadComponent: () => import('./versions/new-version').then((file) => file.NewVersion),
          },
          {
            path: 'versions/:versionId',
            title: 'Crear versión',
            loadComponent: () =>
              import('./versions/version-progress').then((file) => file.VersionProgress),
          },
          {
            path: 'deploy',
            title: 'Desplegar',
            loadComponent: () => import('./deploy/deploy-page').then((file) => file.DeployPage),
          },
          {
            path: 'history',
            pathMatch: 'full',
            canActivate: [toProjectHistory],
            children: [],
          },
          {
            path: 'history/:version',
            title: 'Versión',
            loadComponent: () => import('./projects/version-page').then((file) => file.VersionPage),
          },
          {
            path: 'history/:environment/:number',
            canActivate: [toProjectHistory],
            children: [],
          },
        ],
      },
      {
        path: 'operations/:id',
        title: 'Despliegue',
        canActivate: [inStage('active', 'user')],
        loadComponent: () => import('./deploy/operation-page').then((file) => file.OperationPage),
      },
      {
        path: 'users',
        canActivate: [inStage('active', 'superadmin')],
        children: [
          {
            path: '',
            title: 'Usuarios',
            loadComponent: () => import('./admin/users').then((file) => file.Users),
          },
          {
            path: 'new',
            title: 'Nuevo usuario',
            loadComponent: () => import('./admin/new-user').then((file) => file.NewUser),
          },
          {
            path: ':id',
            title: 'Usuario',
            loadComponent: () => import('./admin/user').then((file) => file.UserPage),
          },
        ],
      },
      { path: 'mail', redirectTo: '/integrations/mail' },
      {
        path: 'nexus',
        canActivate: [inStage('active', 'superadmin')],
        children: [
          {
            path: '',
            title: 'Nexus',
            loadComponent: () => import('./nexus/version-page').then((file) => file.VersionPage),
          },
          {
            path: 'new',
            title: 'Crear versión',
            loadComponent: () => import('./nexus/create-page').then((file) => file.CreatePage),
          },
          {
            path: 'versions/:version',
            title: 'Versión',
            loadComponent: () =>
              import('./nexus/version-details').then((file) => file.NexusVersionPage),
          },
          {
            path: 'rules',
            title: 'Reglas',
            loadComponent: () => import('./nexus/rules-page').then((file) => file.NexusRulesPage),
          },
          { path: 'versions', redirectTo: 'history' },
          {
            path: 'history',
            title: 'Historial',
            loadComponent: () => import('./nexus/history').then((file) => file.NexusHistoryPage),
          },
          {
            path: 'history/:id',
            title: 'Ejecución',
            loadComponent: () => import('./nexus/run-page').then((file) => file.NexusRunPage),
          },
          {
            path: 'schedules/new',
            title: 'Programar',
            loadComponent: () =>
              import('./nexus/schedule-form').then((file) => file.NexusScheduleForm),
          },
          {
            path: 'schedules/:id/edit',
            title: 'Programar',
            loadComponent: () =>
              import('./nexus/schedule-form').then((file) => file.NexusScheduleForm),
          },
          {
            path: 'schedules/:id',
            title: 'Programado',
            loadComponent: () =>
              import('./nexus/schedule-page').then((file) => file.NexusSchedulePage),
          },
          {
            path: 'deployments/:id',
            title: 'Nexus',
            loadComponent: () =>
              import('./nexus/deployment-page').then((file) => file.DeploymentPage),
          },
        ],
      },
      {
        path: 'audit',
        title: 'Auditoría',
        canActivate: [inStage('active', 'superadmin')],
        children: [
          {
            path: '',
            loadComponent: () => import('./audit/mails').then((file) => file.AuditMails),
          },
          {
            path: 'mails/:id',
            loadComponent: () => import('./audit/mail').then((file) => file.AuditMail),
          },
          {
            path: 'activity',
            loadComponent: () => import('./audit/activity').then((file) => file.AuditActivity),
          },
          {
            path: 'activity/:id',
            loadComponent: () => import('./audit/action').then((file) => file.AuditAction),
          },
        ],
      },
      {
        path: 'integrations',
        canActivate: [inStage('active', 'superadmin')],
        children: [
          {
            path: '',
            title: 'Integraciones',
            loadComponent: () => import('./admin/integrations').then((file) => file.Integrations),
          },
          {
            path: 'mail',
            title: 'Correo',
            loadComponent: () => import('./admin/mail').then((file) => file.Mail),
          },
          {
            path: 'telegram',
            children: [
              {
                path: '',
                title: 'Telegram',
                loadComponent: () => import('./bot/bot-page').then((file) => file.BotPage),
              },
              {
                path: 'token',
                title: 'Integración',
                loadComponent: () =>
                  import('./admin/telegram-bot').then((file) => file.TelegramBot),
              },
              {
                path: 'profile',
                title: 'Perfil del bot',
                loadComponent: () => import('./bot/profile-page').then((file) => file.ProfilePage),
              },
              {
                path: 'messages',
                title: 'Mensajes',
                loadComponent: () =>
                  import('./bot/messages-page').then((file) => file.MessagesPage),
              },
              {
                path: 'messages/:name',
                title: 'Mensaje',
                loadComponent: () => import('./bot/message-page').then((file) => file.MessagePage),
              },
              {
                path: 'phrases/:kind',
                title: 'Muletillas',
                loadComponent: () => import('./bot/phrases-page').then((file) => file.PhrasesPage),
              },
              {
                path: 'replies/new',
                title: 'Añadir respuesta',
                loadComponent: () => import('./bot/reply-page').then((file) => file.ReplyPage),
              },
              {
                path: 'replies/:command',
                title: 'Respuesta',
                loadComponent: () => import('./bot/reply-page').then((file) => file.ReplyPage),
              },
              {
                path: 'people',
                title: 'Personas',
                loadComponent: () => import('./bot/people-page').then((file) => file.PeoplePage),
              },
              {
                path: 'people/:id',
                title: 'Persona',
                loadComponent: () => import('./bot/person-page').then((file) => file.PersonPage),
              },
              {
                path: 'limits',
                title: 'Límites',
                loadComponent: () => import('./bot/limits-page').then((file) => file.LimitsPage),
              },
            ],
          },
          ...['github', 'vercel'].map((provider) => ({
            path: provider,
            title: 'Integración',
            data: { provider },
            loadComponent: () => import('./admin/integration').then((file) => file.Integration),
          })),
        ],
      },
      {
        path: '',
        canActivate: [inStage('active', 'user')],
        children: [
          {
            path: 'connections/telegram',
            title: 'Telegram',
            loadComponent: () =>
              import('./telegram/telegram-page').then((file) => file.TelegramPage),
          },
          {
            path: 'connections/telegram/connect',
            title: 'Conectar Telegram',
            loadComponent: () =>
              import('./telegram/connect-telegram').then((file) => file.ConnectTelegram),
          },
          {
            path: 'connections/npm',
            title: 'Conexión',
            loadComponent: () =>
              import('./connections/npm-connection').then((file) => file.NpmConnection),
          },
          {
            path: 'connections/npm/add',
            title: 'Añadir cuenta',
            loadComponent: () =>
              import('./connections/add-npm-account').then((file) => file.AddNpmAccount),
          },
          {
            path: 'connections/npm/:account/key',
            title: 'Clave de npm',
            loadComponent: () => import('./connections/npm-key').then((file) => file.NpmKey),
          },
          {
            path: 'connections/:provider',
            title: 'Conexión',
            canMatch: [knownProvider],
            loadComponent: () =>
              import('./connections/connection').then((file) => file.ConnectionPage),
          },
          {
            path: 'connections/vercel/token',
            title: 'Cambiar token',
            data: { provider: 'vercel', replacing: true },
            loadComponent: () => import('./connections/connect').then((file) => file.Connect),
          },
          {
            path: 'connections/:provider/connect',
            title: 'Conectar',
            canMatch: [knownProvider],
            loadComponent: () => import('./connections/connect').then((file) => file.Connect),
          },
          {
            path: 'connect/:provider',
            title: 'Conectar',
            canMatch: [knownProvider],
            loadComponent: () => import('./connections/connecting').then((file) => file.Connecting),
          },
          {
            path: 'projects',
            title: 'Proyectos',
            loadComponent: () => import('./projects/projects').then((file) => file.Projects),
          },
          {
            path: 'projects/new',
            title: 'Nuevo proyecto',
            loadComponent: () => import('./projects/new-project').then((file) => file.NewProject),
          },
          {
            path: 'projects/:projectId',
            title: 'Proyecto',
            loadComponent: () => import('./projects/project').then((file) => file.ProjectPage),
          },
          {
            path: 'projects/:projectId/history',
            title: 'Historial',
            loadComponent: () => import('./projects/history').then((file) => file.HistoryPage),
          },
          {
            path: 'projects/:projectId/settings',
            title: 'Ajustes del proyecto',
            loadComponent: () =>
              import('./projects/project-settings').then((file) => file.ProjectSettings),
          },
          {
            path: 'projects/:projectId/libraries/new',
            redirectTo: ({ params }) =>
              inject(Router).createUrlTree(
                ['/projects', params['projectId'], 'components', 'new'],
                {
                  queryParams: { type: 'npm' },
                },
              ),
          },
          {
            path: 'libraries',
            title: 'Librerías',
            loadComponent: () => import('./libraries/libraries').then((file) => file.Libraries),
          },
          {
            path: 'libraries/:libraryId',
            title: 'Librería',
            loadComponent: () => import('./libraries/library').then((file) => file.Library),
          },
          {
            path: 'libraries/:libraryId/publish',
            title: 'Publicar',
            loadComponent: () =>
              import('./libraries/publish-page').then((file) => file.PublishPage),
          },
          {
            path: 'libraries/:libraryId/publications/:id',
            title: 'Publicar',
            loadComponent: () =>
              import('./libraries/publication-page').then((file) => file.PublicationPage),
          },
          {
            path: 'libraries/:libraryId/publisher',
            title: 'Publicador',
            loadComponent: () =>
              import('./libraries/publisher-page').then((file) => file.PublisherPage),
          },
          {
            path: 'libraries/:libraryId/settings',
            title: 'Ajustes de la librería',
            loadComponent: () =>
              import('./libraries/library-settings').then((file) => file.LibrarySettings),
          },
        ],
      },
    ],
  },
  {
    path: '**',
    title: 'Página no encontrada',
    loadComponent: () => import('./shell/not-found').then((file) => file.NotFound),
  },
];
