import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import App from '../src/app/App';
import { routes } from '../src/app/router';
import type { Project } from '../src/api/types';

export const FIELD_PROJECT: Project = {
  id: 'field000000000000000000000000001',
  name: 'Salem Pilot',
  mode: 'FIELD',
  created_at: '2026-12-19T06:30:00+00:00',
};

export const DEMO_PROJECT: Project = {
  id: 'demo0000000000000000000000000001',
  name: 'Rural India Demo',
  mode: 'DEMO',
  created_at: '2026-12-19T06:30:00+00:00',
};

export const CAPABILITIES = {
  foundation: { available: true, status: 'foundation', version: '2.0.0-foundation' },
  modules: [
    'geography', 'visibility', 'audits', 'video', 'fleet', 'planning', 'evaluation', 'reports',
  ].map((key, i) => ({ key, label: key, stage: i + 1, available: true, reason: '' })),
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Handler = (init?: RequestInit) => Response | Promise<Response>;

/** Install a fetch mock keyed by "METHOD /path". Unknown routes reject like a dead server. */
export function mockApi(overrides: Record<string, Handler> = {}) {
  const projects: Project[] = [FIELD_PROJECT];
  const handlers: Record<string, Handler> = {
    'GET /api/v1/health': () =>
      json({ status: 'ok', database: 'ok', version: 'x', checked_at: '2026-12-19T06:30:00+00:00' }),
    'GET /api/v1/capabilities': () => json(CAPABILITIES),
    'GET /api/v1/projects': () => json(projects),
    ...overrides,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const key = `${init?.method ?? 'GET'} ${url}`;
    const handler = handlers[key];
    if (!handler) throw new TypeError(`Failed to fetch (${key})`);
    return handler(init);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, projects, handlers };
}

export function renderApp(path = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return { router, ...render(<App router={router} />) };
}
