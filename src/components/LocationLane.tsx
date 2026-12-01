import { ChevronDown, MapPin } from 'lucide-react';
import type { SwitchInfo } from '../hooks/useDashboardData';
import type { WeatherPoint } from '../types/weather';
import { DEFAULT_HOUR_WIDTH } from '../services/timelineLayout';
import { useTimelineLayout } from '../hooks/useTimelineLayout';
import { useDashboardLayout } from '../hooks/useDashboardLayout';
import './Dashboard.css';

interface CityGroup {
  cityName: string;
  startIndex: number;
  items: WeatherPoint[];
}

interface LocationLaneProps {
  data: WeatherPoint[];
  switchInfo: SwitchInfo;
  onCityClick: (cityName: string) => void;
  canQuickSwitch?: boolean;
  quickSwitchOpen?: boolean;
  onQuickSwitchClick?: ((anchorEl: HTMLElement) => void) | undefined;
  interactive?: boolean;
  hourWidth?: number;
}

export default function LocationLane({
  data,
  switchInfo,
  onCityClick,
  canQuickSwitch = false,
  quickSwitchOpen = false,
  onQuickSwitchClick,
  interactive = true,
  hourWidth = DEFAULT_HOUR_WIDTH,
}: LocationLaneProps) {
  const dashboardLayout = useDashboardLayout();
  const layout = useTimelineLayout(data.length, hourWidth);
  const cityGroups: CityGroup[] = [];
  let currentGroup: CityGroup | null = null;
  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    if (!item) continue;

    if (i === 0 || item.cityName !== data[i - 1]?.cityName) {
      currentGroup = { cityName: item.cityName, startIndex: i, items: [] };
      cityGroups.push(currentGroup);
    }
    currentGroup?.items.push(item);
  }

  return (
    <div
      className="lane location-lane"
      style={{
        height: `${dashboardLayout.locationHeight}px`,
        borderBottom: 'none',
        backgroundColor: 'var(--legend-bg)',
      }}
    >
      <div className="lane-data" style={{ position: 'relative', width: `${layout.totalWidth}px` }}>
        {cityGroups.map((group) => {
          const slot = switchInfo && switchInfo[group.cityName];
          const isSwitchable = interactive && !!slot;
          const isQuickTrigger =
            interactive && !isSwitchable && canQuickSwitch && !!onQuickSwitchClick;

          return (
            <div
              key={`loc-${group.startIndex}`}
              style={{
                position: 'absolute',
                left: `${layout.getColumnLeft(group.startIndex)}px`,
                width: `${layout.getRangeWidth(
                  group.startIndex,
                  group.startIndex + group.items.length,
                )}px`,
                height: '100%',
                display: 'block',
              }}
            >
              <div style={{ position: 'sticky', left: 0, width: 'max-content', zIndex: 100 }}>
                {isQuickTrigger ? (
                  <button
                    type="button"
                    onClick={(event) => onQuickSwitchClick(event.currentTarget)}
                    className="location-name location-name--trigger"
                    aria-haspopup="dialog"
                    aria-expanded={quickSwitchOpen}
                    aria-label={`切换城市：${group.cityName}`}
                    style={{
                      padding: '2px 8px',
                      backgroundColor: 'var(--legend-bg)',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      whiteSpace: 'nowrap',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '3px',
                      cursor: 'pointer',
                      userSelect: 'none',
                      color: 'var(--text-main)',
                    }}
                  >
                    <MapPin size={12} color="var(--color-temp-line)" />
                    {group.cityName}
                    <ChevronDown size={12} className="location-quick-chevron" aria-hidden="true" />
                  </button>
                ) : (
                  <div
                    onClick={isSwitchable ? () => onCityClick(group.cityName) : undefined}
                    className="location-name"
                    style={{
                      padding: '2px 8px',
                      backgroundColor: 'var(--legend-bg)',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      whiteSpace: 'nowrap',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '3px',
                      cursor: isSwitchable ? 'pointer' : 'default',
                      userSelect: 'none',
                      color: 'var(--text-main)',
                    }}
                  >
                    <MapPin size={12} color="var(--color-temp-line)" />
                    {group.cityName}
                    {isSwitchable && (
                      <span
                        className="location-switch-count"
                        style={{ fontSize: '9px', color: 'var(--text-subtle)', marginLeft: '4px' }}
                      >
                        {slot.activeIndex + 1}/{slot.entries.length}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
