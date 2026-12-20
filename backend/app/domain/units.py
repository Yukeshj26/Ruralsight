"""Unit conventions. Internally: metres, seconds, metres/second, UTC.

Conversions for display (km/h, km) happen only at the edges.
"""

METRES_PER_KM = 1000.0
SECONDS_PER_HOUR = 3600.0


def kmh_to_ms(kmh: float) -> float:
    return kmh * METRES_PER_KM / SECONDS_PER_HOUR


def ms_to_kmh(ms: float) -> float:
    return ms * SECONDS_PER_HOUR / METRES_PER_KM
