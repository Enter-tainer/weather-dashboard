import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadRecentLocations,
  MAX_RECENT_LOCATIONS,
  RECENT_LOCATIONS_STORAGE_KEY,
  recentLocationFromCandidate,
  recentLocationFromSpec,
  recordRecentLocation,
  removeRecentLocation,
} from './recentLocations';

describe('recentLocations', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('records, deduplicates, and caps recent locations', () => {
    for (let i = 0; i < MAX_RECENT_LOCATIONS + 3; i += 1) {
      recordRecentLocation({ spec: `City${i}`, name: `City ${i}` });
    }

    const loaded = loadRecentLocations();
    expect(loaded).toHaveLength(MAX_RECENT_LOCATIONS);
    expect(loaded[0]).toEqual({ spec: 'City10', name: 'City 10' });

    recordRecentLocation({ spec: 'City5', name: 'City 5' });
    const reordered = loadRecentLocations();
    expect(reordered).toHaveLength(MAX_RECENT_LOCATIONS);
    expect(reordered[0]).toEqual({ spec: 'City5', name: 'City 5' });
  });

  it('removes a recent location by spec', () => {
    recordRecentLocation({ spec: '30.29,120.16~杭州', name: '杭州', subtitle: '浙江' });
    recordRecentLocation({ spec: 'Tokyo~东京', name: '东京' });

    const remaining = removeRecentLocation('30.29,120.16~杭州');
    expect(remaining).toEqual([{ spec: 'Tokyo~东京', name: '东京' }]);
    expect(loadRecentLocations()).toEqual([{ spec: 'Tokyo~东京', name: '东京' }]);
  });

  it('handles malformed storage data safely', () => {
    window.localStorage.setItem(RECENT_LOCATIONS_STORAGE_KEY, '{not-json');
    expect(loadRecentLocations()).toEqual([]);

    window.localStorage.setItem(
      RECENT_LOCATIONS_STORAGE_KEY,
      JSON.stringify([null, { spec: '' }, { spec: 'Paris', name: '巴黎' }]),
    );
    expect(loadRecentLocations()).toEqual([{ spec: 'Paris', name: '巴黎' }]);
  });

  it('builds recent entries from geocoding candidates and location specs', () => {
    expect(
      recentLocationFromCandidate({
        name: '杭州',
        latitude: 30.29365,
        longitude: 120.16142,
        country: '中国',
        admin1: '浙江省',
      }),
    ).toEqual({
      spec: '30.29365,120.16142~杭州',
      name: '杭州',
      subtitle: '浙江省',
    });

    expect(recentLocationFromSpec({ city: 'Shanghai', originalName: '上海' })).toEqual({
      spec: 'Shanghai~上海',
      name: '上海',
    });
  });
});
