import { apiGet, apiPost } from '../../api/client';
import type { Project, ProjectCreateInput } from './types';

export const listProjects = (): Promise<Project[]> => apiGet<Project[]>('/projects');

export const getProject = (id: string): Promise<Project> =>
  apiGet<Project>(`/projects/${encodeURIComponent(id)}`);

export const createProject = (input: ProjectCreateInput): Promise<Project> =>
  apiPost<Project>('/projects', input);
