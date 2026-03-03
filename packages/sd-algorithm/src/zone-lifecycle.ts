import type { Candle, SDZone, SDZoneState } from '@rc/types';

/**
 * Update zone states based on subsequent price action.
 *
 * For each zone, candles from `startIndex` onward are checked:
 * - If price enters the zone (between proximal and distal lines), the zone
 *   is "tested" and testCount is incremented.
 * - If price **closes** beyond the distal line, the zone is "broken".
 *
 * The returned array contains new zone objects with updated state and testCount.
 * Already-broken zones are returned unchanged.
 */
export function updateZoneStates(
  zones: SDZone[],
  candles: readonly Candle[],
  startIndex: number,
): SDZone[] {
  return zones.map((zone) => {
    if (zone.state === 'broken') return zone;

    let state: SDZoneState = zone.state;
    let testCount = zone.testCount;

    // Determine the high/low boundaries of the zone regardless of direction.
    const zoneHigh = Math.max(zone.proximalLine, zone.distalLine);
    const zoneLow = Math.min(zone.proximalLine, zone.distalLine);

    for (let i = Math.max(startIndex, zone.baseEndIndex + 1); i < candles.length; i++) {
      const c = candles[i]!;

      // Check if the zone is broken.
      if (zone.direction === 'demand') {
        // Demand zone is broken when price closes below the distal line (low of zone).
        if (c.close < zone.distalLine) {
          state = 'broken';
          break;
        }
        // Demand zone is tested when price dips into the zone.
        if (c.low <= zoneHigh && c.low >= zoneLow) {
          if (state === 'fresh') {
            state = 'tested';
          }
          testCount++;
        }
      } else {
        // Supply zone is broken when price closes above the distal line (high of zone).
        if (c.close > zone.distalLine) {
          state = 'broken';
          break;
        }
        // Supply zone is tested when price pushes into the zone.
        if (c.high >= zoneLow && c.high <= zoneHigh) {
          if (state === 'fresh') {
            state = 'tested';
          }
          testCount++;
        }
      }
    }

    if (state === zone.state && testCount === zone.testCount) {
      return zone;
    }

    return {
      ...zone,
      state,
      testCount,
    };
  });
}
