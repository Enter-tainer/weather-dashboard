// Format: ?location=location[~display]&days=7  (dynamic rolling forecast)
//     or  ?route=location~display:date;location~display:date  (fixed itinerary)
// location = cityName | lat,lon
// ~ and display are optional
// ; separates entries
import { reverseGeocode } from './geocoding';
import type { DateSlot, RouteEntry, SwitchableRoute } from '../types/weather';
import { parseLocationSpec, stringifyLocationSpec, type LocationSpec } from './locationSpec';
import {
  getActiveReaderLocation,
  parseReaderLocation,
  saveReaderLocation,
  stringifyReaderLocation,
  type ReaderLocationConfig,
} from './readerLocation';
import { getCurrentSearch, updateSearchParams, type UrlHistoryMode } from './urlState';

export const DEFAULT_SINGLE_CITY_DAYS = 7;
export const DEFAULT_READER_DAYS = 3;
export const MIN_FORECAST_DAYS = 1;
export const MAX_FORECAST_DAYS = 16;
export const FORECAST_DAY_OPTIONS = [3, 5, 7, 10, 14] as const;
export const READER_DAY_OPTIONS = [3, 5, 7] as const;

export interface ActiveForecastConfig {
  mode: 'single' | 'route';
  location: LocationSpec | null;
  days: number;
  hasExplicitRoute: boolean;
  isReaderLayout: boolean;
}

export function parseForecastDays(value: string | null, defaultDays: number): number {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || !/^\d+$/.test(trimmed)) return defaultDays;
  const parsed = Number.parseInt(trimmed, 10);
  return Math.min(MAX_FORECAST_DAYS, Math.max(MIN_FORECAST_DAYS, parsed));
}

function parseEntry(part: string): RouteEntry {
  const [locationSpec = '', date = ''] = part.split(':');
  return { ...parseLocationSpec(locationSpec), date };
}

function coordinateFallbackName(lat: number, lon: number): string {
  return `${lat}°, ${lon}°`;
}

async function resolveCoordinateNames(entries: RouteEntry[]): Promise<RouteEntry[]> {
  return Promise.all(
    entries.map(async (entry) => {
      if (entry.lat == null || entry.lon == null || entry.originalName) return entry;

      const originalName = await reverseGeocode(
        entry.lat,
        entry.lon,
        coordinateFallbackName(entry.lat, entry.lon),
      );
      return { ...entry, originalName };
    }),
  );
}

export async function parseRoute(): Promise<RouteEntry[]> {
  const params = new URLSearchParams(getCurrentSearch());
  const routeStr = params.get('route');

  if (params.get('layout')?.toLowerCase() === 'reader') {
    const days = parseForecastDays(params.get('days'), DEFAULT_READER_DAYS);
    let readerLocation = getActiveReaderLocation();
    if (!readerLocation && routeStr) {
      const [firstPart = ''] = routeStr.split(';');
      const [locationSpec = ''] = firstPart.split(':');
      readerLocation = parseReaderLocation(locationSpec);
    }

    if (readerLocation) {
      saveReaderLocation(readerLocation);
      return resolveCoordinateNames(generateReaderDays(readerLocation, days));
    }

    try {
      const coords = await getUserCoords();
      const cityName = await reverseGeocode(coords.latitude, coords.longitude);
      const detectedLocation = {
        location: `${coords.latitude},${coords.longitude}`,
        displayName: cityName,
      };
      saveReaderLocation(detectedLocation);
      return generateReaderDays(detectedLocation, days);
    } catch (error: unknown) {
      console.warn('Reader location is not configured and geolocation failed:', error);
      return [];
    }
  }

  const days = parseForecastDays(params.get('days'), DEFAULT_SINGLE_CITY_DAYS);
  const locationStr = params.get('location')?.trim();
  if (locationStr) {
    return resolveCoordinateNames(generateDaysForLocation(parseLocationSpec(locationStr), days));
  }

  if (routeStr) {
    return resolveCoordinateNames(routeStr.split(';').map(parseEntry));
  }

  try {
    const coords = await getUserCoords();
    const cityName = await reverseGeocode(coords.latitude, coords.longitude);
    return generateDaysForLocation(
      { lat: coords.latitude, lon: coords.longitude, originalName: cityName },
      days,
    );
  } catch (e: unknown) {
    console.warn('Geolocation failed, falling back to Beijing:', e);
    return generateDaysForLocation({ city: 'Beijing', originalName: '北京' }, days);
  }
}

// Parse route entries and group by date.
// Returns { dateSlots: [{date, entries: [{city?, lat?, lon?, originalName}, ...], activeIndex}] }
// where dateSlots with multiple entries support switching.
export async function parseSwitchableRoute(): Promise<SwitchableRoute | null> {
  const params = new URLSearchParams(getCurrentSearch());
  if (params.get('layout')?.toLowerCase() === 'reader') return null;
  if (params.get('location')?.trim()) return null;
  const routeStr = params.get('route');
  if (!routeStr) return null;

  const entries = await resolveCoordinateNames(routeStr.split(';').map(parseEntry));

  // Group by date
  const dateMap = new Map<string, RouteEntry[]>();
  for (const entry of entries) {
    if (!dateMap.has(entry.date)) dateMap.set(entry.date, []);
    dateMap.get(entry.date)?.push(entry);
  }

  // Check whether a date has multiple entries
  let hasSwitchable = false;
  for (const group of dateMap.values()) {
    if (group.length > 1) {
      hasSwitchable = true;
      break;
    }
  }
  if (!hasSwitchable) return null;

  const dateSlots: DateSlot[] = [];
  for (const [date, group] of dateMap) {
    dateSlots.push({ date, entries: group, activeIndex: 0 });
  }
  return { dateSlots };
}

export function getActiveForecastConfig(search = getCurrentSearch()): ActiveForecastConfig {
  const params = new URLSearchParams(search);
  const isReaderLayout = params.get('layout')?.toLowerCase() === 'reader';
  const locationParam = params.get('location')?.trim();
  const routeParam = params.get('route')?.trim();
  const hasExplicitRoute = Boolean(routeParam);

  if (isReaderLayout) {
    const readerLocation = getActiveReaderLocation(search);
    return {
      mode: 'single',
      location: readerLocation ? parseLocationSpec(stringifyReaderLocation(readerLocation)) : null,
      days: parseForecastDays(params.get('days'), DEFAULT_READER_DAYS),
      hasExplicitRoute,
      isReaderLayout: true,
    };
  }

  const mode = !locationParam && hasExplicitRoute ? 'route' : 'single';
  return {
    mode,
    location: locationParam ? parseLocationSpec(locationParam) : null,
    days: parseForecastDays(params.get('days'), DEFAULT_SINGLE_CITY_DAYS),
    hasExplicitRoute,
    isReaderLayout: false,
  };
}

export function applySingleCityUrl(
  location: LocationSpec,
  days?: number,
  options?: { history?: UrlHistoryMode; readerLayout?: boolean },
): void {
  const locationValue = stringifyLocationSpec(location);
  if (!locationValue) return;

  const readerLayout = options?.readerLayout ?? false;
  const defaultDays = readerLayout ? DEFAULT_READER_DAYS : DEFAULT_SINGLE_CITY_DAYS;
  const normalizedDays = days != null ? parseForecastDays(String(days), defaultDays) : defaultDays;

  updateSearchParams(
    (params) => {
      params.set('location', locationValue);
      params.delete('route');
      params.delete('test');
      if (readerLayout) {
        params.set('layout', 'reader');
        params.delete('compact');
      }
      if (normalizedDays !== defaultDays) {
        params.set('days', String(normalizedDays));
      } else {
        params.delete('days');
      }
    },
    { history: options?.history ?? 'push' },
  );
}

export function applyAutoLocationUrl(days?: number, options?: { history?: UrlHistoryMode }): void {
  const normalizedDays =
    days != null
      ? parseForecastDays(String(days), DEFAULT_SINGLE_CITY_DAYS)
      : DEFAULT_SINGLE_CITY_DAYS;

  updateSearchParams(
    (params) => {
      params.delete('location');
      params.delete('route');
      params.delete('test');
      if (normalizedDays !== DEFAULT_SINGLE_CITY_DAYS) {
        params.set('days', String(normalizedDays));
      } else {
        params.delete('days');
      }
    },
    { history: options?.history ?? 'push' },
  );
}

export function applyRouteEntriesUrl(
  entries: RouteEntry[],
  options?: { history?: UrlHistoryMode },
): void {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const routeStr = stringifyRoute(sorted);
  updateSearchParams(
    (params) => {
      params.set('route', routeStr);
      params.delete('location');
      params.delete('days');
      params.delete('test');
      params.delete('layout');
    },
    { history: options?.history ?? 'push' },
  );
}

// Build route for specific active selections
export function buildRouteForSelections(dateSlots: DateSlot[]): RouteEntry[] {
  return dateSlots.map((slot) => {
    const entry = slot.entries[slot.activeIndex];
    if (!entry) return { date: slot.date };
    return { ...entry, date: slot.date };
  });
}

// Convert an array of entries back to a string route
export function stringifyRoute(entries: RouteEntry[]): string {
  if (!entries || entries.length === 0) return '';
  return entries
    .map((entry) => {
      return `${stringifyLocationSpec(entry)}:${entry.date}`;
    })
    .join(';');
}

export function generateDaysForLocation(
  location: LocationSpec,
  days = DEFAULT_SINGLE_CITY_DAYS,
): RouteEntry[] {
  const count = Math.min(MAX_FORECAST_DAYS, Math.max(MIN_FORECAST_DAYS, Math.floor(days)));
  return Array.from({ length: count }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    const date = d.toLocaleDateString('en-CA'); // YYYY-MM-DD
    return { ...location, date };
  });
}

export function generate7Days(
  city: string | null,
  _unused: null,
  originalName: string,
  lat?: number,
  lon?: number,
): RouteEntry[] {
  const location: LocationSpec =
    lat != null && lon != null
      ? { lat, lon, originalName }
      : { city: city ?? originalName, originalName };
  return generateDaysForLocation(location, DEFAULT_SINGLE_CITY_DAYS);
}

export function generateReaderDays(
  config: ReaderLocationConfig,
  days = DEFAULT_READER_DAYS,
): RouteEntry[] {
  const location = parseLocationSpec(stringifyReaderLocation(config));
  return generateDaysForLocation(location, days);
}

function getUserCoords(): Promise<GeolocationCoordinates> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation not supported'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos.coords),
      (err) => reject(new Error(err.message)),
      { timeout: 10000 },
    );
  });
}
