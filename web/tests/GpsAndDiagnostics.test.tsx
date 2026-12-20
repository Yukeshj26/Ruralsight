import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { classifyGpsAccuracy, selectBestRecentFix, type GpsFixSample } from '../src/features/overview/gps';
import { json, mockApi, renderApp } from './helpers';

describe('Module 07 GPS review bands & stale fix selection', () => {
  it('classifies GPS accuracy bands accurately', () => {
    expect(classifyGpsAccuracy(3.2).band).toBe('excellent');
    expect(classifyGpsAccuracy(8.5).band).toBe('good');
    expect(classifyGpsAccuracy(15).band).toBe('review');
    expect(classifyGpsAccuracy(35).band).toBe('poor');
    expect(classifyGpsAccuracy(120).band).toBe('unreliable');
  });

  it('prefers accurate recent GPS fix over stale cell-tower fix', () => {
    const now = Date.now();
    const staleInaccurate: GpsFixSample = {
      lat: 11.0, lon: 78.0, accuracy_m: 500, timestamp: now - 120_000, iso: '', age_s: 120, stale: true, band: 'unreliable',
    };
    const freshRough: GpsFixSample = {
      lat: 11.1, lon: 78.1, accuracy_m: 25, timestamp: now - 2_000, iso: '', age_s: 2, stale: false, band: 'poor',
    };
    const freshGood: GpsFixSample = {
      lat: 11.1005, lon: 78.1004, accuracy_m: 4.5, timestamp: now - 1_000, iso: '', age_s: 1, stale: false, band: 'excellent',
    };
    const best = selectBestRecentFix([staleInaccurate, freshRough, freshGood], now);
    expect(best?.accuracy_m).toBe(4.5);
    expect(best?.lat).toBe(11.1005);
  });
});

describe('Module 02 Diagnostics screen', () => {
  it('renders unified AI readiness and recovery steps without exposing local paths', async () => {
    mockApi({
      'GET /api/v1/diagnostics': () =>
        json({
          app_version: '2.0.0',
          app_revision: '2.0.0',
          core_python_version: '3.14.3',
          host_mode: 'loopback',
          require_auth: false,
          port: 8010,
          detector: {
            detector_ready: true,
            detector_status: 'ready',
            core_opencv_installed: false,
            vision_environment_available: true,
            vision_python_version: '3.12.10',
            vision_opencv_available: true,
            opencv_conflict_warning: null,
            pytorch_available: true,
            torchvision_available: true,
            yolo_available: true,
            bytetrack_available: true,
            video_decoder_available: true,
            model_file_present: true,
            model_checksum_valid: true,
            model_load_successful: true,
            inference_test_passed: true,
            active_model: 'yolo11n.pt',
            failure_reason: null,
            last_self_test: {
              checked_at: '2026-12-20T14:57:43Z',
              model_name: 'yolo11n.pt',
              model_version: 'YOLO11n-5599de6',
              device: 'cpu',
              inference_ms: 534.5,
              vehicle_detections: [{ class: 'bus', confidence: 0.9402 }],
              source_image: 'bus.jpg',
            },
          },
          recovery_steps: [],
          checked_at: '2026-12-20T15:00:00Z',
        }),
    });

    renderApp('/diagnostics');
    expect(await screen.findByText(/AI & Computer Vision Readiness/i)).toBeInTheDocument();
    expect(await screen.findByText(/Python 3\.12\.10/i)).toBeInTheDocument();
    expect(screen.getByText(/bus \(94\.0%\)/i)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('Udemy');
  });
});
