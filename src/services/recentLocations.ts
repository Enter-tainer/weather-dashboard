import { formatCitySubtitle, type GeoCandidate } from './geocoding';
import { parseLocationSpec, stringifyLocationSpec, type LocationSpec } from './locationSpec';

export interface RecentLocation {
  spec: string;
  name: string;
  subtitle?: string | undefined;
}

export const RECENT_LOCATIONS_STORAGE_KEY = 'weather-dashboard-recent-locations';
export const MAX_RECENT_LOCATIONS = 8;

function normalizeRecentLocation(item: unknown): RecentLocation | null {
  if (!item || typeof item !== 'object') return null;
  const candidate = item as Record<string, unknown>;
  const rawSpec = typeof candidate.spec === 'string' ? candidate.spec.trim() : '';
  if (!rawSpec) return null;

  const parsed = parseLocationSpec(rawSpec);
  const canonicalSpec = stringifyLocationSpec(parsed);
  if (!canonicalSpec) return null;

  const rawName = typeof candidate.name === 'string' ? candidate.name.trim() : '';
  const name =
    rawName ||
    parsed.originalName ||
    parsed.city ||
    (parsed.lat != null && parsed.lon != null ? `${parsed.lat},${parsed.lon}` : canonicalSpec);
  const rawSubtitle = typeof candidate.subtitle === 'string' ? candidate.subtitle.trim() : '';

  return {
    spec: canonicalSpec,
    name,
    ...(rawSubtitle ? { subtitle: rawSubtitle } : {}),
  };
}

function saveRecentLocations(items: RecentLocation[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_LOCATIONS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function loadRecentLocations(): RecentLocation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_LOCATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deduped: RecentLocation[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const normalized = normalizeRecentLocation(item);
      if (!normalized || seen.has(normalized.spec)) continue;
      seen.add(normalized.spec);
      deduped.push(normalized);
      if (deduped.length >= MAX_RECENT_LOCATIONS) break;
    }
    return deduped;
  } catch {
    return [];
  }
}

export function recordRecentLocation(entry: RecentLocation): RecentLocation[] {
  const normalized = normalizeRecentLocation(entry);
  if (!normalized) return loadRecentLocations();

  const existing = loadRecentLocations().filter((item) => item.spec !== normalized.spec);
  const next = [normalized, ...existing].slice(0, MAX_RECENT_LOCATIONS);
  saveRecentLocations(next);
  return next;
}

export function removeRecentLocation(spec: string): RecentLocation[] {
  const canonicalSpec = stringifyLocationSpec(parseLocationSpec(spec));
  const next = loadRecentLocations().filter(
    (item) => item.spec !== spec && item.spec !== canonicalSpec,
  );
  saveRecentLocations(next);
  return next;
}

export function locationSpecFromCandidate(candidate: GeoCandidate): LocationSpec {
  return {
    lat: candidate.latitude,
    lon: candidate.longitude,
    originalName: candidate.name,
  };
}

export function recentLocationFromCandidate(candidate: GeoCandidate): RecentLocation {
  const spec = locationSpecFromCandidate(candidate);
  const subtitle = formatCitySubtitle(candidate);
  return {
    spec: stringifyLocationSpec(spec),
    name: candidate.name,
    ...(subtitle ? { subtitle } : {}),
  };
}

export function recentLocationFromSpec(
  spec: LocationSpec,
  subtitle?: string,
): RecentLocation | null {
  const serialized = stringifyLocationSpec(spec);
  if (!serialized) return null;
  const name =
    spec.originalName?.trim() ||
    spec.city?.trim() ||
    (spec.lat != null && spec.lon != null ? `${spec.lat},${spec.lon}` : serialized);
  const trimmedSubtitle = subtitle?.trim();
  return {
    spec: serialized,
    name,
    ...(trimmedSubtitle ? { subtitle: trimmedSubtitle } : {}),
  };
}
