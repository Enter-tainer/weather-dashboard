import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { MapPin, X } from 'lucide-react';
import CityCombobox from './CityCombobox';
import type { GeoCandidate } from '../services/geocoding';
import { parseLocationSpec, type LocationSpec } from '../services/locationSpec';
import {
  loadRecentLocations,
  locationSpecFromCandidate,
  recentLocationFromCandidate,
  recentLocationFromSpec,
  recordRecentLocation,
  removeRecentLocation,
  type RecentLocation,
} from '../services/recentLocations';
import {
  applyAutoLocationUrl,
  applySingleCityUrl,
  FORECAST_DAY_OPTIONS,
  READER_DAY_OPTIONS,
} from '../services/urlParser';
import './QuickCitySwitcher.css';

interface QuickCitySwitcherProps {
  anchorEl: HTMLElement;
  currentCityName: string;
  currentLocationSpec: LocationSpec | null;
  fallbackLocationSpec: LocationSpec | null;
  days: number;
  mode: 'single' | 'route';
  readerLayout: boolean;
  onClose: () => void;
  onOpenMultiCityEditor: () => void;
}

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
}

const POPOVER_MAX_WIDTH = 320;
const POPOVER_ESTIMATED_HEIGHT = 340;

function computePosition(anchorEl: HTMLElement): PopoverPosition {
  const rect = anchorEl.getBoundingClientRect();
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
  const width = Math.min(POPOVER_MAX_WIDTH, Math.max(240, viewportWidth - 16));
  const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
  const maxTop = Math.max(8, viewportHeight - POPOVER_ESTIMATED_HEIGHT);
  const top = Math.max(8, Math.min(rect.bottom + 6, maxTop));
  return { top, left, width };
}

export default function QuickCitySwitcher({
  anchorEl,
  currentCityName,
  currentLocationSpec,
  fallbackLocationSpec,
  days,
  mode,
  readerLayout,
  onClose,
  onOpenMultiCityEditor,
}: QuickCitySwitcherProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [recentLocations, setRecentLocations] = useState<RecentLocation[]>(() =>
    loadRecentLocations(),
  );
  const [position, setPosition] = useState<PopoverPosition>(() => computePosition(anchorEl));

  useLayoutEffect(() => {
    const updatePosition = () => {
      setPosition(computePosition(anchorEl));
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [anchorEl]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target) || anchorEl.contains(target)) return;
      onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [anchorEl, onClose]);

  const applySpec = useCallback(
    (spec: LocationSpec, nextDays: number, subtitle?: string) => {
      const recent = recentLocationFromSpec(spec, subtitle);
      if (recent) {
        setRecentLocations(recordRecentLocation(recent));
      }
      applySingleCityUrl(spec, nextDays, { readerLayout });
      onClose();
    },
    [onClose, readerLayout],
  );

  const handleCandidateSelect = useCallback(
    (candidate: GeoCandidate) => {
      const spec = locationSpecFromCandidate(candidate);
      const recent = recentLocationFromCandidate(candidate);
      applySpec(spec, days, recent.subtitle);
    },
    [applySpec, days],
  );

  const handleFormSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = query.trim();
      if (!trimmed) return;
      applySpec(parseLocationSpec(trimmed), days);
    },
    [applySpec, days, query],
  );

  const handleDaysSelect = useCallback(
    (nextDays: number) => {
      if (currentLocationSpec) {
        applySingleCityUrl(currentLocationSpec, nextDays, { readerLayout });
        onClose();
        return;
      }

      if (mode === 'route' && fallbackLocationSpec) {
        applySingleCityUrl(fallbackLocationSpec, nextDays);
        onClose();
        return;
      }

      applyAutoLocationUrl(nextDays);
      onClose();
    },
    [currentLocationSpec, fallbackLocationSpec, mode, onClose, readerLayout],
  );

  const handleUseCurrentLocation = useCallback(() => {
    applyAutoLocationUrl(days);
    onClose();
  }, [days, onClose]);

  const handleRemoveRecent = useCallback((spec: string) => {
    setRecentLocations(removeRecentLocation(spec));
  }, []);

  const dayOptions = readerLayout ? READER_DAY_OPTIONS : FORECAST_DAY_OPTIONS;

  return createPortal(
    <div
      ref={popoverRef}
      className="quick-city-popover"
      role="dialog"
      aria-label="切换城市"
      style={{
        top: `${position.top}px`,
        left: `${position.left}px`,
        width: `${position.width}px`,
      }}
    >
      <div className="quick-city-popover-header">
        <span className="quick-city-popover-title">
          切换城市{currentCityName ? ` · 当前：${currentCityName}` : ''}
        </span>
        <button
          type="button"
          className="quick-city-close"
          aria-label="关闭城市切换"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>

      <form className="quick-city-search-row" onSubmit={handleFormSubmit}>
        <CityCombobox
          label="快速切换城市"
          placeholder="搜索城市，如 杭州 / Tokyo"
          value={query}
          onValueChange={setQuery}
          onSelect={handleCandidateSelect}
        />
        <button type="submit" className="quick-city-submit" disabled={!query.trim()}>
          切换
        </button>
      </form>

      <div className="quick-city-days" role="group" aria-label="预报天数">
        {dayOptions.map((optionDays) => (
          <button
            key={optionDays}
            type="button"
            className={`days-pill${days === optionDays ? ' is-active' : ''}`}
            aria-pressed={days === optionDays}
            onClick={() => handleDaysSelect(optionDays)}
          >
            {optionDays}天
          </button>
        ))}
      </div>

      {recentLocations.length > 0 && (
        <div className="quick-city-recent">
          <span className="quick-city-recent-label">最近查看</span>
          <div className="recent-cities-list">
            {recentLocations.map((item) => (
              <div key={item.spec} className="recent-city-chip">
                <button
                  type="button"
                  className="recent-city-btn"
                  onClick={() => applySpec(parseLocationSpec(item.spec), days, item.subtitle)}
                  title={item.subtitle ? `${item.name} · ${item.subtitle}` : item.name}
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

      {!readerLayout && (
        <div className="quick-city-footer">
          <button
            type="button"
            className="quick-city-action-btn"
            onClick={handleUseCurrentLocation}
          >
            <MapPin size={13} aria-hidden="true" /> 当前定位
          </button>
          <button
            type="button"
            className="quick-city-action-btn"
            onClick={() => {
              onClose();
              onOpenMultiCityEditor();
            }}
          >
            多段行程…
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
