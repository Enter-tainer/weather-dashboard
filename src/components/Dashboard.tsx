import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Camera, Download, X } from 'lucide-react';
import RouteEditor, { type RouteEditorHandle } from './RouteEditor';
import QuickCitySwitcher from './QuickCitySwitcher';
import CompactToggle from './CompactToggle';
import TimeCompactToggle from './TimeCompactToggle';
import ThemeToggle from './ThemeToggle';
import DashboardLegend from './DashboardLegend';
import DashboardLanes from './DashboardLanes';
import MobileToolMenu from './MobileToolMenu';
import { useCompactMode } from '../hooks/useCompactMode';
import { useTimeCompactMode } from '../hooks/useTimeCompactMode';
import { getDataUrlKey, useDashboardData } from '../hooks/useDashboardData';
import { useMinutelyPrecipitation } from '../hooks/useMinutelyPrecipitation';
import { useThemeMode } from '../hooks/useThemeMode';
import { exportDashboardCapture } from '../services/dashboardCaptureExport';
import {
  captureSelectionFromCurrentDay,
  includeRequiredCaptureRange,
  normalizeCaptureSelection,
  type CaptureSelection,
} from '../services/timelineCapture';
import { createTimelineLayout } from '../services/timelineLayout';
import {
  getExpandedMinutelyWidth,
  getMinutelySelectionExpandedSpan,
} from '../services/minutelyExpansion';
import { calculateDashboardScales } from '../services/weatherMetrics';
import { aggregateTimelineByHours } from '../services/timeAggregation';
import type { WeatherTimeline } from '../types/weather';
import { useIsEink } from '../hooks/useRenderProfile';
import { useImmersiveMode } from '../hooks/useImmersiveMode';
import { setDisplayMode } from '../hooks/useDisplayMode';
import { useDashboardLayout } from '../hooks/useDashboardLayout';
import { setLayoutMode } from '../hooks/useLayoutMode';
import { subscribeToUrlChanges } from '../hooks/useSearchParam';
import { useRollingTimeline } from '../hooks/useRollingTimeline';
import { getIndicatorPosition } from '../services/currentTimePosition';
import { getWeatherPointTimeMs } from '../services/timelineTime';
import { parseLocationSpec, type LocationSpec } from '../services/locationSpec';
import {
  applySingleCityUrl,
  DEFAULT_READER_DAYS,
  getActiveForecastConfig,
} from '../services/urlParser';
import { getCurrentSearch, updateSearchParams } from '../services/urlState';
import {
  getReaderLocationFromUrl,
  loadSavedReaderLocation,
  normalizeReaderLocation,
  saveReaderLocation,
  stringifyReaderLocation,
  type ReaderLocationConfig,
} from '../services/readerLocation';

import './Dashboard.css';

interface DashboardProps {
  testData?: WeatherTimeline | undefined;
}

export default function Dashboard({ testData }: DashboardProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const routeEditorRef = useRef<RouteEditorHandle | null>(null);
  const autoScrolledKeyRef = useRef<string | null>(null);
  const [quickSwitchAnchor, setQuickSwitchAnchor] = useState<HTMLElement | null>(null);
  const [captureMode, setCaptureMode] = useState(false);
  const [captureSelection, setCaptureSelection] = useState<CaptureSelection | null>(null);
  const [captureStatus, setCaptureStatus] = useState<'idle' | 'exporting' | 'error'>('idle');
  const currentSearch = useSyncExternalStore(subscribeToUrlChanges, getCurrentSearch, () => '');
  const forecastConfig = useMemo(() => getActiveForecastConfig(currentSearch), [currentSearch]);
  const dataUrlKey = useMemo(() => getDataUrlKey(currentSearch), [currentSearch]);
  const { compactMode, toggleCompactMode } = useCompactMode();
  const { timeStepHours, toggleTimeCompactMode } = useTimeCompactMode();
  const { mode, effectiveTheme, cycleThemeMode } = useThemeMode();
  const isEink = useIsEink();
  const dashboardLayout = useDashboardLayout();
  const { immersiveMode, setImmersiveMode } = useImmersiveMode();
  const setEinkMode = useCallback((enabled: boolean) => {
    setDisplayMode(enabled ? 'eink' : 'color');
  }, []);
  const toggleCompactLayout = useCallback(() => {
    if (!compactMode && dashboardLayout.mode === 'reader') setLayoutMode('standard');
    toggleCompactMode();
  }, [compactMode, dashboardLayout.mode, toggleCompactMode]);
  const {
    data,
    loadingDone,
    switching,
    switchInfo,
    handleCityClick,
    lastUpdatedAt,
    refreshing,
    refreshError,
    refresh,
  } = useDashboardData(testData);
  const readerLocation = useMemo<ReaderLocationConfig | null>(() => {
    const configured = getReaderLocationFromUrl() ?? loadSavedReaderLocation();
    if (configured) return configured;
    const first = data?.[0];
    if (!first) return null;
    return first.latitude != null && first.longitude != null
      ? {
          location: `${first.latitude},${first.longitude}`,
          displayName: first.cityName,
        }
      : { location: first.cityName, displayName: first.cityName };
  }, [data]);
  const applyReaderLocation = useCallback(
    (config: ReaderLocationConfig, days = DEFAULT_READER_DAYS) => {
      const normalized = normalizeReaderLocation(config);
      if (!normalized) return;
      saveReaderLocation(normalized);
      const spec = parseLocationSpec(stringifyReaderLocation(normalized));
      applySingleCityUrl(spec, days, { readerLayout: true });
    },
    [],
  );
  const setReaderLayout = useCallback(
    (enabled: boolean) => {
      if (enabled) {
        if (readerLocation) applyReaderLocation(readerLocation, DEFAULT_READER_DAYS);
        else setLayoutMode('reader');
        return;
      }
      updateSearchParams(
        (params) => {
          params.delete('layout');
          if (params.get('days') === String(DEFAULT_READER_DAYS)) {
            params.delete('days');
          }
        },
        { history: 'push' },
      );
    },
    [applyReaderLocation, readerLocation],
  );
  const readerWeatherScreen = dashboardLayout.mode === 'reader';
  const rollingData = useRollingTimeline(data, readerWeatherScreen && !testData);

  const autoRefreshEnabled =
    !testData && (isEink || readerWeatherScreen || forecastConfig.mode === 'single');
  useEffect(() => {
    if (!autoRefreshEnabled) return undefined;

    const refreshIntervalMs = 30 * 60 * 1000;
    const maybeRefresh = () => {
      if (document.hidden || refreshing || switching) return;
      const isStale = lastUpdatedAt == null || Date.now() - lastUpdatedAt >= refreshIntervalMs;
      const dayRolledOver =
        lastUpdatedAt != null &&
        new Date(lastUpdatedAt).toLocaleDateString('en-CA') !==
          new Date().toLocaleDateString('en-CA');
      if (isStale || dayRolledOver) refresh();
    };
    const timer = window.setInterval(maybeRefresh, refreshIntervalMs);
    window.addEventListener('focus', maybeRefresh);
    window.addEventListener('pageshow', maybeRefresh);
    document.addEventListener('visibilitychange', maybeRefresh);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', maybeRefresh);
      window.removeEventListener('pageshow', maybeRefresh);
      document.removeEventListener('visibilitychange', maybeRefresh);
    };
  }, [autoRefreshEnabled, lastUpdatedAt, refresh, refreshing, switching]);
  const displayData = useMemo(() => {
    if (!rollingData || rollingData.length === 0) return rollingData;
    return aggregateTimelineByHours(rollingData, timeStepHours);
  }, [rollingData, timeStepHours]);
  const rollingAnchorMs = displayData?.[0] ? getWeatherPointTimeMs(displayData[0]) : null;
  const readerLocationRequired =
    readerWeatherScreen && !readerLocation && loadingDone && !displayData?.length;
  useEffect(() => {
    if (!readerWeatherScreen || rollingAnchorMs == null) return;
    scrollerRef.current?.scrollTo({ left: 0, behavior: 'auto' });
  }, [readerWeatherScreen, rollingAnchorMs]);
  const scales = useMemo(() => calculateDashboardScales(displayData), [displayData]);
  const minutely = useMinutelyPrecipitation(displayData ?? [], timeStepHours === 1 && !compactMode);
  const minutelyExpandedSpan = getMinutelySelectionExpandedSpan(
    minutely.selection,
    displayData?.length ?? 0,
  );
  const displayTimelineLayout = useMemo(
    () =>
      displayData && displayData.length > 0
        ? createTimelineLayout(
            displayData.length,
            dashboardLayout.hourWidth,
            minutely.selection?.index ?? null,
            getExpandedMinutelyWidth(minutelyExpandedSpan),
            minutelyExpandedSpan,
          )
        : null,
    [dashboardLayout.hourWidth, displayData, minutely.selection?.index, minutelyExpandedSpan],
  );
  const autoScrollKey = `${dataUrlKey}|${timeStepHours}`;
  useEffect(() => {
    if (
      readerWeatherScreen ||
      testData ||
      forecastConfig.mode !== 'single' ||
      !displayData ||
      displayData.length === 0 ||
      !displayTimelineLayout
    ) {
      return;
    }
    if (autoScrolledKeyRef.current === autoScrollKey) return;

    const indicatorX = getIndicatorPosition(displayData, Date.now(), displayTimelineLayout);
    if (indicatorX == null) return;

    autoScrolledKeyRef.current = autoScrollKey;
    scrollerRef.current?.scrollTo({
      left: Math.max(0, indicatorX - dashboardLayout.hourWidth * 2),
      behavior: 'auto',
    });
  }, [
    autoScrollKey,
    dashboardLayout.hourWidth,
    displayData,
    displayTimelineLayout,
    forecastConfig.mode,
    readerWeatherScreen,
    testData,
  ]);

  const currentCityName = displayData?.[0]?.cityName ?? '';
  const fallbackLocationSpec = useMemo<LocationSpec | null>(() => {
    const first = displayData?.[0];
    if (!first) return null;
    return first.latitude != null && first.longitude != null
      ? {
          lat: first.latitude,
          lon: first.longitude,
          originalName: first.cityName,
        }
      : {
          city: first.cityName,
          originalName: first.cityName,
        };
  }, [displayData]);

  const hasData = Array.isArray(displayData) && displayData.length > 0;
  const normalizeCaptureForMinutely = useCallback(
    (selection: CaptureSelection): CaptureSelection => {
      const dataLength = displayData?.length ?? 0;
      const normalized = normalizeCaptureSelection(selection, dataLength);
      if (!minutely.selection) return normalized;

      return includeRequiredCaptureRange(
        normalized,
        {
          startIndex: minutely.selection.index,
          endIndex: minutely.selection.index + minutelyExpandedSpan,
        },
        dataLength,
      );
    },
    [displayData?.length, minutely.selection, minutelyExpandedSpan],
  );
  const activeCaptureSelection = useMemo(() => {
    if (!captureMode || !captureSelection || !displayData || displayData.length === 0) {
      return null;
    }
    return normalizeCaptureForMinutely(captureSelection);
  }, [captureMode, captureSelection, displayData, normalizeCaptureForMinutely]);

  const enterCaptureMode = useCallback(() => {
    if (!displayData || displayData.length === 0) return;

    const scroller = scrollerRef.current;
    const timelineLayout = createTimelineLayout(
      displayData.length,
      dashboardLayout.hourWidth,
      minutely.selection?.index ?? null,
      getExpandedMinutelyWidth(minutelyExpandedSpan),
      minutelyExpandedSpan,
    );
    const anchorIndex = scroller ? timelineLayout.getColumnIndexAt(scroller.scrollLeft) : 0;
    const selection = scroller
      ? captureSelectionFromCurrentDay(
          anchorIndex * dashboardLayout.hourWidth,
          displayData,
          dashboardLayout.hourWidth,
        )
      : normalizeCaptureSelection(
          {
            startIndex: 0,
            endIndex: Math.min(Math.ceil(24 / timeStepHours), displayData.length),
          },
          displayData.length,
        );

    setQuickSwitchAnchor(null);
    setCaptureSelection(normalizeCaptureForMinutely(selection));
    setCaptureMode(true);
    setCaptureStatus('idle');
  }, [
    displayData,
    dashboardLayout.hourWidth,
    minutely.selection?.index,
    minutelyExpandedSpan,
    normalizeCaptureForMinutely,
    timeStepHours,
  ]);

  const exitCaptureMode = useCallback(() => {
    setCaptureMode(false);
    setCaptureSelection(null);
    setCaptureStatus('idle');
  }, []);

  useEffect(() => {
    if (!captureMode) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        exitCaptureMode();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [captureMode, exitCaptureMode]);

  const updateCaptureSelection = useCallback(
    (selection: CaptureSelection) => {
      if (!displayData) return;
      setCaptureSelection(normalizeCaptureForMinutely(selection));
    },
    [displayData, normalizeCaptureForMinutely],
  );

  const openRouteEditor = useCallback(() => {
    setQuickSwitchAnchor(null);
    routeEditorRef.current?.open();
  }, []);

  const openMultiCityEditor = useCallback(() => {
    setQuickSwitchAnchor(null);
    routeEditorRef.current?.open('route');
  }, []);

  const toggleQuickSwitch = useCallback((anchorEl: HTMLElement) => {
    setQuickSwitchAnchor((current) => (current === anchorEl ? null : anchorEl));
  }, []);

  const closeQuickSwitch = useCallback(() => {
    setQuickSwitchAnchor(null);
  }, []);

  const exportCapture = useCallback(() => {
    if (!displayData || !activeCaptureSelection || captureStatus === 'exporting') return;

    setCaptureStatus('exporting');
    exportDashboardCapture({
      data: displayData,
      selection: activeCaptureSelection,
      compactMode,
      hoursPerColumn: timeStepHours,
      scales,
      switchInfo,
      minutelySelection: minutely.selection,
    })
      .then(() => {
        exitCaptureMode();
      })
      .catch((error: unknown) => {
        console.error('Failed to export weather capture:', error);
        setCaptureStatus('error');
      });
  }, [
    activeCaptureSelection,
    captureStatus,
    compactMode,
    displayData,
    exitCaptureMode,
    scales,
    switchInfo,
    timeStepHours,
    minutely.selection,
  ]);

  return (
    <div
      className="dashboard-wrapper"
      data-display-mode={isEink ? 'eink' : 'color'}
      data-layout-mode={dashboardLayout.mode}
      data-layout-orientation={dashboardLayout.orientation}
      data-immersive={immersiveMode ? 'true' : 'false'}
      data-last-updated={lastUpdatedAt ?? undefined}
      data-refreshing={refreshing || undefined}
    >
      {isEink && (refreshing || refreshError) && (
        <div className="dashboard-refresh-status" role="status">
          {refreshing ? '正在更新天气数据…' : refreshError}
        </div>
      )}
      {readerLocationRequired && (
        <button className="reader-location-required" type="button" onClick={openRouteEditor}>
          请设置常驻地点
        </button>
      )}
      {!captureMode && (
        <>
          <ThemeToggle mode={mode} effectiveTheme={effectiveTheme} onToggle={cycleThemeMode} />
          <CompactToggle compactMode={compactMode} onToggle={toggleCompactLayout} />
          <TimeCompactToggle timeStepHours={timeStepHours} onToggle={toggleTimeCompactMode} />
          <RouteEditor
            ref={routeEditorRef}
            einkMode={isEink}
            onEinkModeChange={setEinkMode}
            readerLayout={dashboardLayout.mode === 'reader'}
            onReaderLayoutChange={setReaderLayout}
            readerLocation={readerLocation}
            readerDays={forecastConfig.days}
            onReaderLocationApply={applyReaderLocation}
            immersiveMode={immersiveMode}
            onImmersiveModeChange={setImmersiveMode}
            currentCityName={currentCityName || undefined}
          />
          <button
            type="button"
            className="capture-mode-btn"
            onClick={enterCaptureMode}
            disabled={!hasData}
            title="截图"
            aria-label="进入截图模式"
          >
            <Camera size={20} />
          </button>
          <MobileToolMenu
            themeMode={mode}
            effectiveTheme={effectiveTheme}
            onThemeToggle={cycleThemeMode}
            compactMode={compactMode}
            onCompactToggle={toggleCompactLayout}
            timeStepHours={timeStepHours}
            onTimeCompactToggle={toggleTimeCompactMode}
            onOpenRouteEditor={openRouteEditor}
            onEnterCaptureMode={enterCaptureMode}
            captureDisabled={!hasData}
          />
        </>
      )}
      {captureMode && (
        <div className="capture-toolbar" aria-label="截图工具栏">
          <button
            type="button"
            className="capture-toolbar-btn"
            onClick={exitCaptureMode}
            aria-label="退出截图模式"
            title="取消"
          >
            <X size={16} />
          </button>
          <button
            type="button"
            className="capture-toolbar-btn is-primary"
            onClick={exportCapture}
            disabled={!activeCaptureSelection || captureStatus === 'exporting'}
            aria-label="导出截图 PNG"
            title={captureStatus === 'exporting' ? '导出中' : '导出 PNG'}
          >
            <Download size={16} />
          </button>
          {captureStatus === 'error' && <span className="capture-error">导出失败</span>}
        </div>
      )}
      <DashboardLegend compactMode={compactMode} scales={scales} />
      <DashboardLanes
        data={displayData}
        loadingDone={loadingDone}
        switching={switching}
        switchInfo={switchInfo}
        onCityClick={handleCityClick}
        canQuickSwitch={!immersiveMode && !captureMode}
        quickSwitchOpen={Boolean(quickSwitchAnchor)}
        onQuickSwitchClick={toggleQuickSwitch}
        compactMode={compactMode}
        hoursPerColumn={timeStepHours}
        scales={scales}
        scrollerRef={scrollerRef}
        captureMode={captureMode}
        captureSelection={activeCaptureSelection}
        onCaptureSelectionChange={updateCaptureSelection}
        minutelyAvailableIndices={minutely.availableIndices}
        minutelySelection={minutely.selection}
        onMinutelySelect={minutely.select}
      />
      {quickSwitchAnchor && !captureMode && !immersiveMode && (
        <QuickCitySwitcher
          anchorEl={quickSwitchAnchor}
          currentCityName={currentCityName}
          currentLocationSpec={forecastConfig.location}
          fallbackLocationSpec={fallbackLocationSpec}
          days={forecastConfig.days}
          mode={forecastConfig.mode}
          readerLayout={readerWeatherScreen}
          onClose={closeQuickSwitch}
          onOpenMultiCityEditor={openMultiCityEditor}
        />
      )}
    </div>
  );
}
