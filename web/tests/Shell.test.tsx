import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DEMO_PROJECT, FIELD_PROJECT, json, mockApi, renderApp } from './helpers';

describe('Shell & Home', () => {
  it('renders clean 5-item navigation and action-oriented Home without technical status clutter', async () => {
    mockApi({
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/corridors`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/findings`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/video/jobs`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/plans`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });
    renderApp('/');
    expect(await screen.findByText('What would you like to do?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start Inspection' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Analyze Road Video' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View Road Map' })).toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    for (const label of ['Home', 'Map', 'Inspect', 'Analysis', 'Reports']) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByText(/Local server ready/i)).toBeNull();
    expect(screen.queryByText(/Synthetic example/i)).toBeNull();
  });

  it('hides DEMO projects from normal production UI and shows clean empty state when no FIELD project exists', async () => {
    mockApi({ 'GET /api/v1/projects': () => json([DEMO_PROJECT]) });
    renderApp('/');
    expect(await screen.findByText('No projects available')).toBeInTheDocument();
    expect(screen.queryByText('Rural India Demo')).toBeNull();
  });

  it('switches language to Tamil and persists it across reload', async () => {
    mockApi({
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/corridors`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });
    const first = renderApp('/settings');
    await userEvent.click(await screen.findByRole('button', { name: 'தமிழ்' }));
    expect(document.documentElement.lang).toBe('ta');
    expect(window.localStorage.getItem('ruralsight.language')).toBe('ta');
    first.unmount();

    renderApp('/settings');
    expect(await screen.findByRole('button', { name: 'தமிழ்' })).toHaveAttribute('aria-pressed', 'true');
    const nav = screen.getByRole('navigation', { name: 'முதன்மை வழிசெலுத்தல்' });
    expect(within(nav).getByRole('link', { name: 'முகப்பு' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });

  it('shows a not-found page for unknown routes', async () => {
    mockApi();
    renderApp('/does-not-exist-anywhere');
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });
});
