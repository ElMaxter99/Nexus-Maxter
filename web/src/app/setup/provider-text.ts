import { ApiProblem } from '../core/api';
import { problemText } from '../core/text';

export function providerText(error: unknown, provider = 'GitHub') {
  if (!(error instanceof ApiProblem) || error.code !== 'providerRejected') {
    return problemText(error);
  }
  switch (error.details.reason) {
    case 'permissions':
      return `Falta permiso en ${provider}`;
    case 'quota':
      return `${provider} no admite más peticiones por ahora`;
    case 'credentials':
      return `${provider} rechaza la conexión`;
    default:
      return `${provider} no responde`;
  }
}

export const lacksPermission = (error: unknown) =>
  error instanceof ApiProblem &&
  error.code === 'providerRejected' &&
  error.details.reason === 'permissions';

export const isDisconnected = (error: unknown) =>
  error instanceof ApiProblem &&
  (error.code === 'notFound' || error.code === 'integrationNotConfigured');
