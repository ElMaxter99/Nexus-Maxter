import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { Api } from '../core/api';
import type { ComponentDetails } from './project-details';

/** The history of a component is the one of its project, with nothing else in it. */
export const toProjectHistory: CanActivateFn = async ({ params, queryParams }) => {
  const router = inject(Router);
  const api = inject(Api);
  const id = params['id'];
  try {
    const { projectId } = await api.get<ComponentDetails>(`/components/${id}`);
    const { environment: _, ...filters } = queryParams;
    return router.createUrlTree(['/projects', projectId, 'history'], {
      queryParams: { ...filters, component: id },
    });
  } catch {
    return router.createUrlTree(['/components', id]);
  }
};
