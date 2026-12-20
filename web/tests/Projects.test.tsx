import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/api/types';
import { DEMO_PROJECT, FIELD_PROJECT, json, mockApi, renderApp } from './helpers';

describe('Settings & Projects', () => {
  it('shows clean empty state when no FIELD projects exist (hiding DEMO rows)', async () => {
    mockApi({ 'GET /api/v1/projects': () => json([DEMO_PROJECT]) });
    renderApp('/settings');
    expect(await screen.findByText('No projects available')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /DEMO/i })).toBeNull();
  });

  it('validates project name before sending a POST request', async () => {
    const api = mockApi();
    renderApp('/settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Create project' }));
    expect(screen.getByText('Enter a project name.')).toBeInTheDocument();
    const postCalls = api.fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(postCalls).toHaveLength(0);
  });

  it('creates a FIELD project without showing a DEMO mode selector', async () => {
    let sentBody: Record<string, unknown> | null = null;
    const created: Project = {
      id: 'field000000000000000000000000002',
      name: 'Thanjavur Pilot',
      mode: 'FIELD',
      created_at: '2026-12-19T08:00:00+00:00',
    };
    mockApi({
      'POST /api/v1/projects': (init) => {
        sentBody = JSON.parse(String(init?.body ?? '{}'));
        return json(created, 201);
      },
    });
    renderApp('/settings');
    expect(await screen.findByLabelText('Project name')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /DEMO/i })).toBeNull();
    await userEvent.type(screen.getByLabelText('Project name'), 'Thanjavur Pilot');
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByText(/Thanjavur Pilot.*created/i)).toBeInTheDocument();
    expect(sentBody).toEqual({ name: 'Thanjavur Pilot', mode: 'FIELD' });
  });

  it('allows switching between FIELD projects', async () => {
    const second: Project = {
      id: 'field000000000000000000000000003',
      name: 'Thanjavur Road',
      mode: 'FIELD',
      created_at: '2026-12-19T09:00:00+00:00',
    };
    mockApi({ 'GET /api/v1/projects': () => json([FIELD_PROJECT, DEMO_PROJECT, second]) });
    renderApp('/settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Select: Thanjavur Road' }));
    expect(window.localStorage.getItem('ruralsight.activeProjectId')).toBe(second.id);
    expect(screen.queryByText('Rural India Demo')).toBeNull();
  });

  it('reports server error when offline while preserving typed name', async () => {
    mockApi({ 'POST /api/v1/projects': () => Promise.reject(new TypeError('offline')) });
    renderApp('/settings');
    const nameInput = await screen.findByLabelText('Project name');
    await userEvent.type(nameInput, 'Unsaved Road');
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByText(/Unable to reach the server/i)).toBeInTheDocument();
    expect(nameInput).toHaveValue('Unsaved Road');
  });
});
