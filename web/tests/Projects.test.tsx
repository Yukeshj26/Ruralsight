import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/api/types';
import { DEMO_PROJECT, json, mockApi, renderApp } from './helpers';

const header = () => screen.getByRole('banner');

describe('Projects', () => {
  it('auto-selects DEMO project on first visit when none is stored and shows DEMO badge', async () => {
    mockApi();
    renderApp('/projects');
    expect(await within(header()).findByText('Rural India Demo')).toBeInTheDocument();
    expect(within(header()).getByText('DEMO')).toBeInTheDocument();
  });

  it('recovers from a stale stored selection', async () => {
    window.localStorage.setItem('ruralsight.activeProjectId', 'deleted-project');
    mockApi();
    renderApp('/projects');
    expect(await screen.findByText(/previously selected project is no longer available/i)).toBeInTheDocument();
  });

  it('shows an empty state when there are no projects', async () => {
    mockApi({ 'GET /api/v1/projects': () => json([]) });
    renderApp('/projects');
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
  });

  it('validates the form before sending anything', async () => {
    const api = mockApi();
    renderApp('/projects');
    await userEvent.click(await screen.findByRole('button', { name: 'Create project' }));
    expect(screen.getByText('Enter a project name.')).toBeInTheDocument();
    expect(screen.getByText('Choose a mode.')).toBeInTheDocument();
    const postCalls = api.fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(postCalls).toHaveLength(0);
  });

  it('creates a FIELD project, selects it and displays FIELD badge', async () => {
    const created: Project = {
      id: 'field000000000000000000000000002',
      name: 'Salem Pilot',
      mode: 'FIELD',
      created_at: '2026-12-19T08:00:00+00:00',
    };
    mockApi({ 'POST /api/v1/projects': () => json(created, 201) });
    renderApp('/projects');
    await userEvent.type(await screen.findByLabelText('Project name'), 'Salem Pilot');
    await userEvent.click(screen.getByRole('radio', { name: /FIELD/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByText(/Salem Pilot.*created and selected/i)).toBeInTheDocument();
    expect(within(header()).getByText('FIELD')).toBeInTheDocument();
  });

  it('shows server validation errors (422) next to the field', async () => {
    mockApi({
      'POST /api/v1/projects': () =>
        json({ error: { code: 'validation_error', message: 'Invalid', details: [{ field: 'name', message: 'Control characters rejected' }] } }, 422),
    });
    renderApp('/projects');
    await userEvent.type(await screen.findByLabelText('Project name'), 'Bad Name');
    await userEvent.click(screen.getByRole('radio', { name: /DEMO/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByText('Control characters rejected')).toBeInTheDocument();
  });

  it('reports unreachable error when creating offline, preserving input', async () => {
    mockApi({ 'POST /api/v1/projects': () => Promise.reject(new TypeError('offline')) });
    renderApp('/projects');
    const nameInput = await screen.findByLabelText('Project name');
    await userEvent.type(nameInput, 'Unsaved Road');
    await userEvent.click(screen.getByRole('radio', { name: /FIELD/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByText(/local server is not reachable/i)).toBeInTheDocument();
    expect(nameInput).toHaveValue('Unsaved Road');
  });

  it('allows switching between DEMO and FIELD projects', async () => {
    const field: Project = {
      id: 'field000000000000000000000000003',
      name: 'Thanjavur Road',
      mode: 'FIELD',
      created_at: '2026-12-19T09:00:00+00:00',
    };
    mockApi({ 'GET /api/v1/projects': () => json([DEMO_PROJECT, field]) });
    renderApp('/projects');
    await userEvent.click(await screen.findByRole('button', { name: 'Select: Thanjavur Road' }));
    expect(within(header()).getByText('FIELD')).toBeInTheDocument();
    expect(window.localStorage.getItem('ruralsight.activeProjectId')).toBe(field.id);
  });
});
