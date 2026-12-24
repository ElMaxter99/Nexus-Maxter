import type { Routes } from '@angular/router';
import { goHome, inStage, signedOut } from './core/guards';

export const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [goHome], children: [] },
  {
    path: 'login',
    title: 'Entrar',
    canActivate: [signedOut],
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
    path: '',
    loadComponent: () => import('./shell/shell').then((file) => file.Shell),
    children: [
      {
        path: 'account',
        canActivate: [inStage('active')],
        children: [
          {
            path: '',
            title: 'Tu cuenta',
            loadComponent: () => import('./account/account').then((file) => file.Account),
          },
          {
            path: 'password',
            title: 'Cambiar contraseña',
            loadComponent: () =>
              import('./account/change-password').then((file) => file.ChangePassword),
          },
          {
            path: 'app',
            title: 'App de autenticación',
            loadComponent: () => import('./account/change-app').then((file) => file.ChangeApp),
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
            path: 'deploy',
            title: 'Desplegar',
            loadComponent: () => import('./deploy/deploy-page').then((file) => file.DeployPage),
          },
          {
            path: 'history',
            title: 'Historial',
            loadComponent: () => import('./deploy/history-page').then((file) => file.HistoryPage),
          },
          {
            path: 'history/:environment/:number',
            title: 'Versión',
            loadComponent: () => import('./deploy/version-page').then((file) => file.VersionPage),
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
      {
        path: 'mail',
        title: 'Correo',
        canActivate: [inStage('active', 'superadmin')],
        loadComponent: () => import('./admin/mail').then((file) => file.Mail),
      },
    ],
  },
  {
    path: '**',
    title: 'Página no encontrada',
    loadComponent: () => import('./shell/not-found').then((file) => file.NotFound),
  },
];
