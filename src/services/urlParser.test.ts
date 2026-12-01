import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reverseGeocode } from './geocoding';
import {
  applyAutoLocationUrl,
  applyRouteEntriesUrl,
  applySingleCityUrl,
  buildRouteForSelections,
  generate7Days,
  generateDaysForLocation,
  generateReaderDays,
  getActiveForecastConfig,
  parseForecastDays,
  parseRoute,
  parseSwitchableRoute,
  stringifyRoute,
} from './urlParser';

vi.mock('./geocoding', () => ({
  reverseGeocode: vi.fn(),
}));

const mockReverseGeocode = vi.mocked(reverseGeocode);

function setUrl(search: string): void {
  window.history.replaceState({}, '', `/${search}`);
}

function setGeolocation(value: Geolocation | undefined): void {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value,
  });
}

describe('urlParser', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-23T12:00:00Z'));
    vi.clearAllMocks();
    window.localStorage.clear();
    setUrl('');
    setGeolocation(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    setGeolocation(undefined);
  });

  it('parses city entries, aliases, and coordinate entries with reverse-geocoded names', async () => {
    mockReverseGeocode.mockResolvedValue('Tokyo');
    setUrl('?route=Beijing~北京:2026-05-23;35.68,139.69:2026-05-24');

    await expect(parseRoute()).resolves.toEqual([
      {
        city: 'Beijing',
        originalName: '北京',
        date: '2026-05-23',
      },
      {
        lat: 35.68,
        lon: 139.69,
        originalName: 'Tokyo',
        date: '2026-05-24',
      },
    ]);

    expect(mockReverseGeocode).toHaveBeenCalledWith(35.68, 139.69, '35.68°, 139.69°');
  });

  it('parses dynamic ?location= and ?days= without locking dates in the URL', async () => {
    setUrl('?location=30.29,120.16~杭州&days=10');

    const entries = await parseRoute();

    expect(entries).toHaveLength(10);
    expect(entries[0]).toEqual({
      lat: 30.29,
      lon: 120.16,
      originalName: '杭州',
      date: '2026-05-23',
    });
    expect(entries[9]?.date).toBe('2026-06-01');
    await expect(parseSwitchableRoute()).resolves.toBeNull();
  });

  it('defaults ?location= to 7 days and prefers ?location= over ?route=', async () => {
    setUrl('?location=Shanghai~上海&route=Beijing:2025-01-01');

    const entries = await parseRoute();

    expect(entries).toHaveLength(7);
    expect(entries[0]).toEqual({
      city: 'Shanghai',
      originalName: '上海',
      date: '2026-05-23',
    });
    expect(entries[6]?.date).toBe('2026-05-29');
    await expect(parseSwitchableRoute()).resolves.toBeNull();
  });

  it('clamps ?days= values and respects ?days= in reader mode', async () => {
    expect(parseForecastDays(null, 7)).toBe(7);
    expect(parseForecastDays('abc', 7)).toBe(7);
    expect(parseForecastDays('0', 7)).toBe(1);
    expect(parseForecastDays('99', 7)).toBe(16);

    setUrl('?layout=reader&location=Shanghai~上海&days=5');
    const readerEntries = await parseRoute();
    expect(readerEntries).toHaveLength(5);
    expect(readerEntries[4]?.date).toBe('2026-05-27');
  });

  it('groups same-date route entries into switchable date slots', async () => {
    setUrl('?route=Beijing~北京:2026-05-23;Shanghai~上海:2026-05-23;London:2026-05-24');

    await expect(parseSwitchableRoute()).resolves.toEqual({
      dateSlots: [
        {
          date: '2026-05-23',
          activeIndex: 0,
          entries: [
            { city: 'Beijing', originalName: '北京', date: '2026-05-23' },
            { city: 'Shanghai', originalName: '上海', date: '2026-05-23' },
          ],
        },
        {
          date: '2026-05-24',
          activeIndex: 0,
          entries: [{ city: 'London', originalName: 'London', date: '2026-05-24' }],
        },
      ],
    });
  });

  it('returns null for non-switchable routes', async () => {
    setUrl('?route=Beijing:2026-05-23;Shanghai:2026-05-24');

    await expect(parseSwitchableRoute()).resolves.toBeNull();
  });

  it('uses browser geolocation when no route or location param is present', async () => {
    mockReverseGeocode.mockResolvedValue('Local City');
    setGeolocation({
      getCurrentPosition: (success) => {
        success({
          coords: {
            latitude: 31.23,
            longitude: 121.47,
          } as GeolocationCoordinates,
        } as GeolocationPosition);
      },
    } as Geolocation);

    const entries = await parseRoute();

    expect(entries).toHaveLength(7);
    expect(entries[0]).toEqual({
      lat: 31.23,
      lon: 121.47,
      originalName: 'Local City',
      date: '2026-05-23',
    });
    expect(entries[6]?.date).toBe('2026-05-29');
    expect(mockReverseGeocode).toHaveBeenCalledWith(31.23, 121.47);
  });

  it('falls back to Beijing when geolocation is unavailable', async () => {
    const entries = await parseRoute();

    expect(entries).toHaveLength(7);
    expect(entries[0]).toEqual({
      city: 'Beijing',
      originalName: '北京',
      date: '2026-05-23',
    });
    expect(entries[6]?.date).toBe('2026-05-29');
  });

  it('uses a reader location without requiring fixed dates', async () => {
    setUrl('?layout=reader&location=31.23%2C121.47%7E%E5%AE%B6');

    const entries = await parseRoute();

    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      lat: 31.23,
      lon: 121.47,
      originalName: '家',
      date: '2026-05-23',
    });
    expect(entries[2]?.date).toBe('2026-05-25');
    await expect(parseSwitchableRoute()).resolves.toBeNull();
  });

  it('migrates the first dated route location into reader mode', async () => {
    setUrl('?layout=reader&route=Shanghai~%E4%B8%8A%E6%B5%B7:2025-01-01');

    const entries = await parseRoute();

    expect(entries[0]).toEqual({
      city: 'Shanghai',
      originalName: '上海',
      date: '2026-05-23',
    });
    expect(entries).toHaveLength(3);
  });

  it('reports active forecast config and updates URL params cleanly', () => {
    setUrl('?route=Beijing:2026-05-23;London:2026-05-24&theme=dark');
    expect(getActiveForecastConfig()).toEqual({
      mode: 'route',
      location: null,
      days: 7,
      hasExplicitRoute: true,
      isReaderLayout: false,
    });

    applySingleCityUrl({ lat: 30.29, lon: 120.16, originalName: '杭州' }, 10);
    let params = new URLSearchParams(window.location.search);
    expect(params.get('location')).toBe('30.29,120.16~杭州');
    expect(params.get('days')).toBe('10');
    expect(params.get('route')).toBeNull();
    expect(params.get('theme')).toBe('dark');
    expect(getActiveForecastConfig()).toEqual({
      mode: 'single',
      location: { lat: 30.29, lon: 120.16, originalName: '杭州' },
      days: 10,
      hasExplicitRoute: false,
      isReaderLayout: false,
    });

    applySingleCityUrl({ city: 'Tokyo', originalName: '东京' }, 7);
    params = new URLSearchParams(window.location.search);
    expect(params.get('location')).toBe('Tokyo~东京');
    expect(params.get('days')).toBeNull();

    applyAutoLocationUrl(5);
    params = new URLSearchParams(window.location.search);
    expect(params.get('location')).toBeNull();
    expect(params.get('days')).toBe('5');

    applyRouteEntriesUrl([
      { city: 'London', date: '2026-05-25' },
      { city: 'Beijing', date: '2026-05-23' },
    ]);
    params = new URLSearchParams(window.location.search);
    expect(params.get('route')).toBe('Beijing:2026-05-23;London:2026-05-25');
    expect(params.get('location')).toBeNull();
    expect(params.get('days')).toBeNull();
  });

  it('builds selected entries and stringifies routes consistently', () => {
    const entries = buildRouteForSelections([
      {
        date: '2026-05-23',
        activeIndex: 1,
        entries: [
          { city: 'Beijing', originalName: '北京', date: '2026-05-23' },
          { lat: 35.68, lon: 139.69, originalName: '东京', date: '2026-05-23' },
        ],
      },
    ]);

    expect(entries).toEqual([
      { lat: 35.68, lon: 139.69, originalName: '东京', date: '2026-05-23' },
    ]);
    expect(stringifyRoute(entries)).toBe('35.68,139.69~东京:2026-05-23');
    expect(generate7Days('Paris', null, 'Paris')[0]).toEqual({
      city: 'Paris',
      originalName: 'Paris',
      date: '2026-05-23',
    });
    expect(generateDaysForLocation({ city: 'Paris', originalName: 'Paris' }, 4)).toHaveLength(4);
    expect(generateReaderDays({ location: 'Paris' }, 2)).toHaveLength(2);
  });
});
