import { tellAdmins } from '../alerts/admins';
import type { DeploymentAlert } from '../mail/messages';
import type { Services } from '../services';

type Known = 'component' | 'environment';
type Described = 'version' | 'at' | 'path';
type Without<Content, Key extends PropertyKey> = Content extends unknown
  ? Omit<Content, Key>
  : never;

export type NexusAlert = Without<DeploymentAlert, Known | Described> &
  Partial<Pick<DeploymentAlert, 'at' | 'path'>>;

export const tellAboutNexus = (
  services: Services,
  key: string,
  content: Without<DeploymentAlert, Known>,
) =>
  tellAdmins(services, {
    key: `nexus:${key}`,
    content: { component: 'Nexus', environment: 'pro', ...content },
  });
