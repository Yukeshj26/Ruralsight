import type { Project, ProjectMode } from '../../api/types';

export type { Project, ProjectMode };

export interface ProjectCreateInput {
  name: string;
  mode: ProjectMode;
}

export const PROJECT_NAME_MAX = 100;
export const PROJECT_MODES: readonly ProjectMode[] = ['DEMO', 'FIELD'];
