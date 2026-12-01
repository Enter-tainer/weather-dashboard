import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import { CloudRain, Eye, EyeOff, MapPin, Plus, Settings, Trash2, X } from 'lucide-react';
import {
  applyAutoLocationUrl,
  applyRouteEntriesUrl,
  applySingleCityUrl,
  DEFAULT_READER_DAYS,
  DEFAULT_SINGLE_CITY_DAYS,
  FORECAST_DAY_OPTIONS,
  getActiveForecastConfig,
  parseRoute,
  READER_DAY_OPTIONS,
} from '../services/urlParser';
import { reverseGeocode, type GeoCandidate } from '../services/geocoding';
import {
  parseLocationSpec,
  stringifyLocationSpec,
  type LocationSpec,
} from '../services/locationSpec';
import {
  loadRecentLocations,
  locationSpecFromCandidate,
  recentLocationFromCandidate,
  recentLocationFromSpec,
  recordRecentLocation,
  removeRecentLocation,
  type RecentLocation,
} from '../services/recentLocations';
import CityCombobox from './CityCombobox';
import {
  clearQWeatherCredentials,
  loadQWeatherCredentials,
  saveQWeatherCredentials,
} from '../services/qweatherCredentials';
import type { RouteEntry } from '../types/weather';
import type { ReaderLocationConfig } from '../services/readerLocation';
import './RouteEditor.css';

const COORD_RE = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;
const DEFAULT_CITY = 'Beijing';

interface EditorRouteEntry extends RouteEntry {
  _id: string;
}

export type RouteEditorTab = 'single' | 'route';

export interface RouteEditorHandle {
  open: (tab?: RouteEditorTab) => void;
}

interface RouteEditorProps {
  ref?: Ref<RouteEditorHandle>;
  einkMode?: boolean;
  onEinkModeChange?: (enabled: boolean) => void;
  readerLayout?: boolean;
  onReaderLayoutChange?: (enabled: boolean) => void;
  readerLocation?: ReaderLocationConfig | null;
  readerDays?: number | undefined;
  onReaderLocationApply?: (config: ReaderLocationConfig, days?: number) => void;
  immersiveMode?: boolean;
  onImmersiveModeChange?: (enabled: boolean) => void;
  currentCityName?: string | undefined;
}

function createEntryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return Math.random().toString(36).slice(2);
}

function withEditorId(entry: RouteEntry): EditorRouteEntry {
  return { ...entry, _id: createEntryId() };
}

function sortEntriesByDate<T extends RouteEntry>(entries: T[]): T[] {
  return [...entries].sort((a, b) => a.date.localeCompare(b.date));
}

function getEntryLocation(entry: Partial<RouteEntry>): string {
  return entry.city || entry.originalName || DEFAULT_CITY;
}

function groupEntriesByDate(entries: EditorRouteEntry[]): Array<[string, EditorRouteEntry[]]> {
  const groups = new Map<string, EditorRouteEntry[]>();

  for (const entry of entries) {
    if (!groups.has(entry.date)) groups.set(entry.date, []);
    groups.get(entry.date)?.push(entry);
  }

  return [...groups.entries()].sort(([dateA], [dateB]) => dateA.localeCompare(dateB));
}

function formatLocationInput(spec: LocationSpec | null): string {
  if (!spec) return '';
  if (spec.originalName) return spec.originalName;
  if (spec.city) return spec.city;
  if (spec.lat != null && spec.lon != null) return `${spec.lat},${spec.lon}`;
  return '';
}

function buildSingleLocationSpec(
  input: string,
  alias: string,
  pinned: LocationSpec | null,
): LocationSpec | null {
  const trimmedInput = input.trim();
  if (!trimmedInput && !pinned) return null;

  const base = pinned ?? parseLocationSpec(trimmedInput);
  const customAlias = alias.trim();
  if (customAlias) {
    return { ...base, originalName: customAlias };
  }
  return base;
}

export default function RouteEditor({
  ref,
  einkMode = false,
  onEinkModeChange,
  readerLayout = false,
  onReaderLayoutChange,
  readerLocation = null,
  readerDays = DEFAULT_READER_DAYS,
  onReaderLocationApply,
  immersiveMode = false,
  onImmersiveModeChange,
  currentCityName,
}: RouteEditorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<RouteEditorTab>('single');
  const requestedTabRef = useRef<RouteEditorTab | null>(null);

  const [entries, setEntries] = useState<EditorRouteEntry[]>([]);
  const [singleCityInput, setSingleCityInput] = useState('');
  const [singleAliasInput, setSingleAliasInput] = useState('');
  const [singlePinnedLocation, setSinglePinnedLocation] = useState<LocationSpec | null>(null);
  const [singlePinnedSubtitle, setSinglePinnedSubtitle] = useState<string | undefined>(undefined);
  const [singleDays, setSingleDays] = useState<number>(DEFAULT_SINGLE_CITY_DAYS);
  const [recentLocations, setRecentLocations] = useState<RecentLocation[]>([]);

  const [qweatherApiKey, setQweatherApiKey] = useState('');
  const [qweatherApiHost, setQweatherApiHost] = useState('');
  const [rememberQWeather, setRememberQWeather] = useState(false);
  const [showQWeatherKey, setShowQWeatherKey] = useState(false);
  const [readerLocationInput, setReaderLocationInput] = useState('');
  const [readerDisplayName, setReaderDisplayName] = useState('');
  const [readerDaysInput, setReaderDaysInput] = useState<number>(DEFAULT_READER_DAYS);
  const [qweatherStatus, setQweatherStatus] = useState<
    { kind: 'idle' | 'success' | 'error'; message: string } | undefined
  >();

  useImperativeHandle(
    ref,
    () => ({
      open: (tab?: RouteEditorTab) => {
        requestedTabRef.current = tab ?? null;
        setIsOpen(true);
      },
    }),
    [],
  );

  // Load existing configuration when opening the modal
  useEffect(() => {
    if (!isOpen) return undefined;

    const config = getActiveForecastConfig();
    const nextTab = requestedTabRef.current ?? (config.mode === 'route' ? 'route' : 'single');
    requestedTabRef.current = null;
    setActiveTab(nextTab);

    setSinglePinnedLocation(config.location);
    setSinglePinnedSubtitle(undefined);
    setSingleCityInput(formatLocationInput(config.location));
    setSingleAliasInput(
      config.location?.originalName && config.location.originalName !== config.location.city
        ? config.location.originalName
        : '',
    );
    setSingleDays(config.isReaderLayout ? DEFAULT_SINGLE_CITY_DAYS : config.days);
    setRecentLocations(loadRecentLocations());

    const credentials = loadQWeatherCredentials();
    setQweatherApiKey(credentials?.apiKey ?? '');
    setQweatherApiHost(credentials?.apiHost ?? '');
    setRememberQWeather(credentials?.persistent ?? false);
    setShowQWeatherKey(false);
    setReaderLocationInput(readerLocation?.location ?? '');
    setReaderDisplayName(readerLocation?.displayName ?? '');
    setReaderDaysInput(readerDays);
    setQweatherStatus(
      credentials
        ? { kind: 'success', message: '已配置，可点击当前两小时的降水图标测试' }
        : { kind: 'idle', message: '尚未配置' },
    );

    let cancelled = false;

    parseRoute()
      .then((data) => {
        if (!cancelled) setEntries(data.map(withEditorId));
      })
      .catch((error: unknown) => {
        console.error(error);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, readerDays, readerLocation]);

  const applyReaderLocation = useCallback(() => {
    const trimmed = readerLocationInput.trim();
    if (!trimmed) return;
    const config: ReaderLocationConfig = {
      location: trimmed,
      ...(readerDisplayName.trim() ? { displayName: readerDisplayName.trim() } : {}),
    };
    const spec = parseLocationSpec(
      config.displayName ? `${config.location}~${config.displayName}` : config.location,
    );
    const recent = recentLocationFromSpec(spec);
    if (recent) recordRecentLocation(recent);
    onReaderLocationApply?.(config, readerDaysInput);
    setIsOpen(false);
  }, [onReaderLocationApply, readerDaysInput, readerDisplayName, readerLocationInput]);

  const saveQWeather = useCallback(() => {
    try {
      saveQWeatherCredentials(
        { apiKey: qweatherApiKey, apiHost: qweatherApiHost },
        rememberQWeather,
      );
      setQweatherStatus({
        kind: 'success',
        message: rememberQWeather ? '已保存在此浏览器' : '已保存到本次浏览器会话',
      });
    } catch (error) {
      setQweatherStatus({
        kind: 'error',
        message: error instanceof Error ? error.message : '无法保存和风天气凭证',
      });
    }
  }, [qweatherApiHost, qweatherApiKey, rememberQWeather]);

  const clearQWeather = useCallback(() => {
    clearQWeatherCredentials();
    setQweatherApiKey('');
    setQweatherApiHost('');
    setRememberQWeather(false);
    setQweatherStatus({ kind: 'idle', message: '已清除浏览器中的和风天气凭证' });
  }, []);

  const applySingleLocation = useCallback((spec: LocationSpec, days: number, subtitle?: string) => {
    if (!stringifyLocationSpec(spec)) return;
    const recent = recentLocationFromSpec(spec, subtitle);
    if (recent) {
      setRecentLocations(recordRecentLocation(recent));
    }
    applySingleCityUrl(spec, days);
    setIsOpen(false);
  }, []);

  const applySingleMode = useCallback(() => {
    const spec = buildSingleLocationSpec(singleCityInput, singleAliasInput, singlePinnedLocation);
    if (!spec) return;
    applySingleLocation(spec, singleDays, singlePinnedSubtitle);
  }, [
    applySingleLocation,
    singleAliasInput,
    singleCityInput,
    singleDays,
    singlePinnedLocation,
    singlePinnedSubtitle,
  ]);

  const applyAutoLocation = useCallback(() => {
    applyAutoLocationUrl(singleDays);
    setIsOpen(false);
  }, [singleDays]);

  const applyRouteMode = useCallback(() => {
    if (entries.length === 0) return;
    applyRouteEntriesUrl(entries);
    setIsOpen(false);
  }, [entries]);

  const handleSelectRecent = useCallback(
    (item: RecentLocation) => {
      const spec = parseLocationSpec(item.spec);
      applySingleLocation(spec, singleDays, item.subtitle);
    },
    [applySingleLocation, singleDays],
  );

  const handleRemoveRecent = useCallback((spec: string) => {
    setRecentLocations(removeRecentLocation(spec));
  }, []);

  const updateEntry = useCallback((id: string, updates: Partial<RouteEntry>) => {
    setEntries((current) => current.map((e) => (e._id === id ? { ...e, ...updates } : e)));
  }, []);

  // Typing/pasting coordinates fires onChange on every intermediate string, and each
  // one used to trigger a reverse lookup — "31.0772,10" once resolved to a village in
  // Algeria and overwrote the display name. Debounce so only the settled value counts.
  const reverseTimers = useRef(new Map<string, number>());

  const updateLocation = useCallback(
    (id: string, value: string) => {
      const val = value.trim();
      const pending = reverseTimers.current.get(id);
      if (pending != null) {
        window.clearTimeout(pending);
        reverseTimers.current.delete(id);
      }

      if (COORD_RE.test(val)) {
        const [lat, lon] = val.split(',').map(Number);
        if (lat == null || lon == null) return;
        const fallbackName = `${lat}°, ${lon}°`;
        updateEntry(id, { lat, lon, city: undefined, originalName: '' });

        const timer = window.setTimeout(() => {
          reverseTimers.current.delete(id);
          reverseGeocode(lat, lon, fallbackName)
            .then((name) => {
              setEntries((current) =>
                current.map((entry) => {
                  if (
                    entry._id !== id ||
                    entry.lat !== lat ||
                    entry.lon !== lon ||
                    entry.originalName
                  ) {
                    return entry;
                  }
                  return { ...entry, originalName: name };
                }),
              );
            })
            .catch((error: unknown) => {
              console.warn('Reverse geocoding failed:', error);
            });
        }, 700);
        reverseTimers.current.set(id, timer);
      } else {
        updateEntry(id, { city: value, lat: undefined, lon: undefined });
      }
    },
    [updateEntry],
  );

  const removeEntry = useCallback((id: string) => {
    setEntries((current) => current.filter((e) => e._id !== id));
  }, []);

  // Picking a suggestion pins the exact coordinates and keeps the readable name,
  // so nothing has to be re-geocoded (and possibly re-guessed) at render time.
  const selectEntryCity = useCallback(
    (id: string, candidate: GeoCandidate) => {
      updateEntry(id, {
        lat: candidate.latitude,
        lon: candidate.longitude,
        city: undefined,
        originalName: candidate.name,
      });
    },
    [updateEntry],
  );

  const updateDateGroup = useCallback((oldDate: string, newDate: string) => {
    setEntries((current) => current.map((e) => (e.date === oldDate ? { ...e, date: newDate } : e)));
  }, []);

  const addEntryForDate = useCallback((date: string) => {
    setEntries((current) => {
      const group = current.filter((e) => e.date === date);
      const lastCity =
        group.length > 0 ? getEntryLocation(group[group.length - 1] ?? {}) : DEFAULT_CITY;

      return [...current, withEditorId({ city: lastCity, originalName: lastCity, date })];
    });
  }, []);

  const addNewDate = useCallback(() => {
    setEntries((current) => {
      let nextDate = new Date().toLocaleDateString('en-CA');
      const sorted = sortEntriesByDate(current);
      const lastEntry = sorted.at(-1);

      if (lastEntry) {
        const lastDate = new Date(lastEntry.date);
        lastDate.setDate(lastDate.getDate() + 1);
        nextDate = lastDate.toLocaleDateString('en-CA');
      }

      const lastCity = lastEntry ? getEntryLocation(lastEntry) : DEFAULT_CITY;
      return [...current, withEditorId({ city: lastCity, originalName: lastCity, date: nextDate })];
    });
  }, []);

  const dateGroups = useMemo(() => groupEntriesByDate(entries), [entries]);

  const handlePrimarySubmit = readerLayout
    ? applyReaderLocation
    : activeTab === 'single'
      ? applySingleMode
      : applyRouteMode;

  const isPrimaryDisabled = readerLayout
    ? !readerLocationInput.trim()
    : activeTab === 'single'
      ? !singleCityInput.trim() && !singlePinnedLocation
      : entries.length === 0;

  const primaryButtonLabel = readerLayout
    ? '应用常驻地点'
    : activeTab === 'single'
      ? '应用'
      : '应用行程';

  return (
    <>
      <button
        type="button"
        className="route-editor-btn"
        onClick={() => {
          requestedTabRef.current = null;
          setIsOpen(true);
        }}
        title="Settings & Route Editor"
        aria-label="设置城市与路线"
      >
        <Settings size={20} />
      </button>

      {isOpen && (
        <div className="route-editor-overlay">
          <div
            className="route-editor-modal"
            role="dialog"
            aria-modal="true"
            aria-label={readerLayout ? '设置常驻天气屏' : '设置城市与路线'}
          >
            <div className="route-editor-header">
              <h3>{readerLayout ? '设置常驻天气屏' : '设置城市与路线'}</h3>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭设置"
                onClick={() => setIsOpen(false)}
              >
                <X size={20} />
              </button>
            </div>

            {!readerLayout && (
              <div className="route-editor-section">
                <div className="route-mode-tabs" role="tablist" aria-label="预报模式">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'single'}
                    className={`route-mode-tab${activeTab === 'single' ? ' is-active' : ''}`}
                    onClick={() => setActiveTab('single')}
                  >
                    单城市（动态预报）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'route'}
                    className={`route-mode-tab${activeTab === 'route' ? ' is-active' : ''}`}
                    onClick={() => setActiveTab('route')}
                  >
                    多段行程（固定日期）
                  </button>
                </div>

                {activeTab === 'single' && (
                  <div
                    className="single-city-panel"
                    role="tabpanel"
                    aria-label="单城市（动态预报）"
                  >
                    <p className="single-city-hint">
                      每次打开自动展示今天起最新预报，URL 或书签不会随时间过期
                      {currentCityName ? `（当前显示：${currentCityName}）` : ''}。
                    </p>
                    <div className="single-city-fields">
                      <CityCombobox
                        label="城市"
                        placeholder="输入城市名或 纬度,经度，如 杭州 / Tokyo"
                        value={singleCityInput}
                        onValueChange={(value) => {
                          setSingleCityInput(value);
                          setSinglePinnedLocation(null);
                          setSinglePinnedSubtitle(undefined);
                        }}
                        onSelect={(candidate) => {
                          const spec = locationSpecFromCandidate(candidate);
                          const recent = recentLocationFromCandidate(candidate);
                          setSinglePinnedLocation(spec);
                          setSinglePinnedSubtitle(recent.subtitle);
                          setSingleCityInput(candidate.name);
                          setSingleAliasInput('');
                        }}
                      />
                      <input
                        type="text"
                        className="single-alias-input"
                        aria-label="显示别名（可选）"
                        placeholder="显示别名（可选）"
                        value={singleAliasInput}
                        onChange={(event) => setSingleAliasInput(event.target.value)}
                      />
                    </div>

                    <div className="days-row">
                      <span className="days-row-label">预报天数</span>
                      <div className="days-pills" role="group" aria-label="预报天数">
                        {FORECAST_DAY_OPTIONS.map((days) => (
                          <button
                            key={days}
                            type="button"
                            className={`days-pill${singleDays === days ? ' is-active' : ''}`}
                            aria-pressed={singleDays === days}
                            onClick={() => setSingleDays(days)}
                          >
                            {days}天
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="secondary-btn auto-locate-btn"
                        onClick={applyAutoLocation}
                      >
                        <MapPin size={14} aria-hidden="true" /> 使用当前定位
                      </button>
                    </div>

                    {recentLocations.length > 0 && (
                      <div className="recent-cities-section">
                        <span className="recent-cities-label">最近查看</span>
                        <div className="recent-cities-list">
                          {recentLocations.map((item) => (
                            <div key={item.spec} className="recent-city-chip">
                              <button
                                type="button"
                                className="recent-city-btn"
                                onClick={() => handleSelectRecent(item)}
                                title={
                                  item.subtitle ? `${item.name} · ${item.subtitle}` : item.name
                                }
                              >
                                {item.name}
                              </button>
                              <button
                                type="button"
                                className="recent-city-remove"
                                aria-label={`移除 ${item.name}`}
                                onClick={() => handleRemoveRecent(item.spec)}
                              >
                                <X size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'route' && (
                  <div
                    className="multi-route-panel"
                    role="tabpanel"
                    aria-label="多段行程（固定日期）"
                  >
                    <div className="entries-list">
                      {dateGroups.map(([date, group]) => (
                        <div key={date} className="date-group">
                          <div className="date-header">
                            <input
                              type="date"
                              value={date}
                              onChange={(e) => updateDateGroup(date, e.target.value)}
                              className="date-input-bold"
                            />
                          </div>
                          {group.map((entry) => (
                            <div key={entry._id} className="entry-row">
                              <div className="entry-inputs">
                                <CityCombobox
                                  label={`第 ${group.indexOf(entry) + 1} 个地点`}
                                  className="location-input"
                                  placeholder="城市 或 纬度,经度"
                                  value={
                                    entry.lat != null && entry.lon != null
                                      ? `${entry.lat},${entry.lon}`
                                      : entry.city || ''
                                  }
                                  onValueChange={(value) => updateLocation(entry._id, value)}
                                  onSelect={(candidate) => selectEntryCity(entry._id, candidate)}
                                />
                                <input
                                  type="text"
                                  className="alias-input"
                                  placeholder="显示别名(可选)"
                                  value={entry.originalName || ''}
                                  onChange={(e) =>
                                    updateEntry(entry._id, { originalName: e.target.value })
                                  }
                                />
                              </div>
                              <button
                                type="button"
                                className="icon-btn remove-btn"
                                title="移除此项"
                                aria-label="移除此项"
                                onClick={() => removeEntry(entry._id)}
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            className="add-small-btn"
                            onClick={() => addEntryForDate(date)}
                          >
                            <Plus size={14} /> 添加同日对比城市
                          </button>
                        </div>
                      ))}
                    </div>
                    <button type="button" className="add-btn" onClick={addNewDate}>
                      <Plus size={16} /> 添加新的一天
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="route-editor-section display-settings">
              <h4>显示设置</h4>
              <label className="display-setting-row">
                <input
                  type="checkbox"
                  checked={einkMode}
                  onChange={(event) => onEinkModeChange?.(event.target.checked)}
                />
                <span>
                  墨水屏模式
                  <small>使用纯黑白显示；同步 URL 参数 display=eink</small>
                </span>
              </label>
              <label className="display-setting-row">
                <input
                  type="checkbox"
                  checked={readerLayout}
                  onChange={(event) => onReaderLayoutChange?.(event.target.checked)}
                />
                <span>
                  阅读布局
                  <small>常驻天气屏：自动日期、回收已过小时；同步 layout=reader</small>
                </span>
              </label>
              {readerLayout && (
                <div className="reader-location-settings">
                  <div className="reader-location-field">
                    <span>常驻地点</span>
                    <CityCombobox
                      label="常驻地点"
                      placeholder="城市名或纬度,经度，如 Shanghai"
                      value={readerLocationInput}
                      onValueChange={(value) => setReaderLocationInput(value)}
                      onSelect={(candidate) => {
                        setReaderLocationInput(`${candidate.latitude},${candidate.longitude}`);
                        setReaderDisplayName(candidate.name);
                      }}
                    />
                    <small>格式与 location 参数一致，支持城市搜索或 纬度,经度</small>
                  </div>
                  <label>
                    <span>显示名称（可选）</span>
                    <input
                      type="text"
                      value={readerDisplayName}
                      placeholder="例如 家"
                      onChange={(event) => setReaderDisplayName(event.target.value)}
                    />
                  </label>
                  <div className="days-row">
                    <span className="days-row-label">展示天数</span>
                    <div className="days-pills" role="group" aria-label="展示天数">
                      {READER_DAY_OPTIONS.map((days) => (
                        <button
                          key={days}
                          type="button"
                          className={`days-pill${readerDaysInput === days ? ' is-active' : ''}`}
                          aria-pressed={readerDaysInput === days}
                          onClick={() => setReaderDaysInput(days)}
                        >
                          {days}天
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              <label className="display-setting-row">
                <input
                  type="checkbox"
                  checked={immersiveMode}
                  onChange={(event) => onImmersiveModeChange?.(event.target.checked)}
                />
                <span>
                  沉浸显示
                  <small>隐藏浮动工具；也可使用 URL 参数 immersive=true</small>
                </span>
              </label>
            </div>

            <div className="route-editor-section qweather-settings">
              <h4>
                <CloudRain size={14} aria-hidden="true" /> 和风天气分钟降水 (BYOK)
              </h4>
              <p className="qweather-settings-description">
                凭证只保存在你的浏览器，并由浏览器直接发送给和风天气。本项目不会接收或转发它。
              </p>
              <label className="qweather-field">
                <span>专属 API Host</span>
                <input
                  type="text"
                  value={qweatherApiHost}
                  placeholder="abcxyz.qweatherapi.com"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(event) => {
                    setQweatherApiHost(event.target.value);
                    setQweatherStatus(undefined);
                  }}
                />
              </label>
              <label className="qweather-field">
                <span>API Key</span>
                <span className="qweather-key-input">
                  <input
                    type={showQWeatherKey ? 'text' : 'password'}
                    value={qweatherApiKey}
                    placeholder="输入你自己的 API Key"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => {
                      setQweatherApiKey(event.target.value);
                      setQweatherStatus(undefined);
                    }}
                  />
                  <button
                    type="button"
                    className="qweather-key-toggle"
                    onClick={() => setShowQWeatherKey((shown) => !shown)}
                    aria-label={showQWeatherKey ? '隐藏 API Key' : '显示 API Key'}
                  >
                    {showQWeatherKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </span>
              </label>
              <label className="qweather-remember">
                <input
                  type="checkbox"
                  checked={rememberQWeather}
                  onChange={(event) => setRememberQWeather(event.target.checked)}
                />
                <span>
                  记住在此浏览器
                  <small>使用 localStorage；共享设备或不受信任页面建议关闭</small>
                </span>
              </label>
              <div className="qweather-actions">
                <button type="button" className="secondary-btn" onClick={clearQWeather}>
                  清除凭证
                </button>
                <button type="button" className="primary-btn" onClick={saveQWeather}>
                  保存凭证
                </button>
              </div>
              {qweatherStatus && (
                <div
                  className={`qweather-status is-${qweatherStatus.kind}`}
                  role={qweatherStatus.kind === 'error' ? 'alert' : 'status'}
                >
                  {qweatherStatus.message}
                </div>
              )}
            </div>

            <div className="route-editor-footer">
              <button type="button" className="secondary-btn" onClick={() => setIsOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={handlePrimarySubmit}
                disabled={isPrimaryDisabled}
              >
                {primaryButtonLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
