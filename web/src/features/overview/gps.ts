// Multi-sample smartphone GPS acquisition with accuracy-band review & stale-fix filtering (Module 07).

export type GpsQualityBand = 'excellent' | 'good' | 'review' | 'poor' | 'unreliable';

export interface GpsFixSample {
  lat: number;
  lon: number;
  accuracy_m: number;
  timestamp: number;
  iso: string;
  age_s: number;
  stale: boolean;
  band: GpsQualityBand;
}

export const GPS_MAX_AGE_MS = 30_000;

export function classifyGpsAccuracy(accuracyM: number): { band: GpsQualityBand; label: string } {
  if (accuracyM <= 5) return { band: 'excellent', label: 'Excellent (0–5 m)' };
  if (accuracyM <= 10) return { band: 'good', label: 'Good (5–10 m)' };
  if (accuracyM <= 20) return { band: 'review', label: 'Review (10–20 m)' };
  if (accuracyM <= 50) return { band: 'poor', label: 'Poor (20–50 m)' };
  return { band: 'unreliable', label: 'Unreliable (>50 m)' };
}

/** Pick the best recent non-stale sample (smallest accuracy radius), falling back to newest sample. */
export function selectBestRecentFix(samples: GpsFixSample[], nowMs: number = Date.now()): GpsFixSample | null {
  if (samples.length === 0) return null;
  const fresh = samples.filter((s) => nowMs - s.timestamp <= GPS_MAX_AGE_MS);
  const pool = fresh.length > 0 ? fresh : samples;
  return pool.reduce((best, cur) => {
    if (cur.accuracy_m < best.accuracy_m) return cur;
    if (cur.accuracy_m === best.accuracy_m && cur.timestamp > best.timestamp) return cur;
    return best;
  });
}

export interface GpsWatchOptions {
  targetAccuracyM?: number;
  maxWaitMs?: number;
  maxSamples?: number;
  onProgress?: (best: GpsFixSample, count: number) => void;
}

/** Start temporary watchPosition sampling, selecting the best reliable recent fix and cleaning up watch. */
export function acquireBestGpsFix(
  options: GpsWatchOptions = {},
): { promise: Promise<GpsFixSample>; cancel: () => void } {
  const targetAcc = options.targetAccuracyM ?? 10;
  const maxWaitMs = options.maxWaitMs ?? 12_000;
  const maxSamples = options.maxSamples ?? 8;
  let watchId: number | null = null;
  let timerId: number | null = null;
  let settled = false;
  const collected: GpsFixSample[] = [];

  const cleanup = () => {
    if (watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  let rejectRef: ((err: GeolocationPositionError | Error) => void) | null = null;

  const promise = new Promise<GpsFixSample>((resolve, reject) => {
    rejectRef = reject;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Browser Geolocation API is not supported on this device.'));
      return;
    }
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const best = selectBestRecentFix(collected);
      if (best) resolve(best);
      else reject(new Error('GPS timed out with no usable location fix.'));
    };

    timerId = window.setTimeout(finish, maxWaitMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (settled) return;
        const ts = pos.timestamp || Date.now();
        const ageS = Math.max(0, Math.round((Date.now() - ts) / 1000));
        const { band } = classifyGpsAccuracy(pos.coords.accuracy);
        const sample: GpsFixSample = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy_m: pos.coords.accuracy,
          timestamp: ts,
          iso: new Date(ts).toISOString(),
          age_s: ageS,
          stale: Date.now() - ts > GPS_MAX_AGE_MS,
          band,
        };
        collected.push(sample);
        const best = selectBestRecentFix(collected);
        if (best) options.onProgress?.(best, collected.length);
        if (!sample.stale && (sample.accuracy_m <= targetAcc || collected.length >= maxSamples)) {
          finish();
        }
      },
      (err) => {
        if (settled) return;
        if (collected.length > 0) {
          finish();
          return;
        }
        settled = true;
        cleanup();
        reject(err);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: maxWaitMs },
    );
  });

  const cancel = () => {
    if (settled) return;
    settled = true;
    cleanup();
    rejectRef?.(new Error('GPS capture cancelled.'));
  };

  return { promise, cancel };
}
