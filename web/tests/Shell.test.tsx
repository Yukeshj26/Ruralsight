import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, mockApi, renderApp } from './helpers';

describe('Shell', () => {
  it('shows the product name, loading state and then a ready status from /health', async () => {
    mockApi();
    renderApp();
    expect(screen.getAllByText('RURAL-SIGHT 2.0').length).toBeGreaterThan(0);
    expect(screen.getByText('Checking local server…')).toBeInTheDocument();
    expect(await screen.findByText('Local server ready')).toBeInTheDocument();
  });

  it('shows active workspace navigation links for all planning modules', async () => {
    mockApi();
    renderApp();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    for (const label of ['Overview', 'Projects', 'Junction view', 'Inspections', 'Speed', 'Budget', 'Outcomes', 'Reports']) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }
  });

  it('shows the synthetic DEMO banner and toggles the Evidence drawer', async () => {
    mockApi({
      [`GET /api/v1/projects/demo0000000000000000000000000001/evidence`]: () =>
        json({ data: [], units: {}, sample_count: 0, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
    });
    renderApp();
    expect(await screen.findByText(/Synthetic example/i)).toBeInTheDocument();
    const evBtn = screen.getByRole('button', { name: 'Evidence' });
    await userEvent.click(evBtn);
    expect(screen.getByRole('complementary', { name: 'Evidence & provenance' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: 'Evidence & provenance' })).toBeNull();
  });

  it('reports an unreachable local server and recovers on retry', async () => {
    const api = mockApi({
      'GET /api/v1/health': () => Promise.reject(new TypeError('Failed to fetch')),
    });
    renderApp();
    expect(await screen.findByText('Local server not reachable')).toBeInTheDocument();
    api.handlers['GET /api/v1/health'] = () =>
      json({ status: 'ok', database: 'ok', version: 'x', checked_at: '2026-12-19T06:30:00+00:00' });
    const status = screen.getByRole('status', { name: 'Local server status' });
    await userEvent.click(within(status).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Local server ready')).toBeInTheDocument();
  });

  it('distinguishes a database problem (503) from an unreachable server', async () => {
    mockApi({
      'GET /api/v1/health': () =>
        json({ status: 'unavailable', database: 'unavailable', version: 'x', checked_at: '', message: 'x' }, 503),
    });
    renderApp();
    expect(await screen.findByText('Database unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Local server not reachable')).toBeNull();
  });

  it('switches language to Tamil and persists it across a reload', async () => {
    mockApi();
    const first = renderApp();
    await userEvent.click(screen.getByRole('button', { name: 'தமிழ்' }));
    expect(document.documentElement.lang).toBe('ta');
    expect(window.localStorage.getItem('ruralsight.language')).toBe('ta');
    first.unmount();

    renderApp();
    expect(screen.getByRole('button', { name: 'தமிழ்' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: 'மேலோட்டம்' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument();
  });

  it('toggles the mobile menu with an accessible button and closes on Escape', async () => {
    mockApi();
    renderApp();
    const toggle = screen.getByRole('button', { name: 'Menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'app-sidebar');
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows a not-found page for truly unknown routes', async () => {
    mockApi();
    renderApp('/does-not-exist-anywhere');
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });
});
