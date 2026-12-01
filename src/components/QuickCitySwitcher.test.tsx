import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchCities } from '../services/geocoding';
import type * as Geocoding from '../services/geocoding';
import { loadRecentLocations, recordRecentLocation } from '../services/recentLocations';
import QuickCitySwitcher from './QuickCitySwitcher';

vi.mock('../services/geocoding', async () => {
  const actual = await vi.importActual<typeof Geocoding>('../services/geocoding');
  return { ...actual, searchCities: vi.fn().mockResolvedValue([]) };
});

const mockSearchCities = vi.mocked(searchCities);

describe('QuickCitySwitcher', () => {
  let anchorEl: HTMLButtonElement;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
    mockSearchCities.mockResolvedValue([]);

    document.body.innerHTML = '';
    anchorEl = document.createElement('button');
    anchorEl.textContent = '北京';
    anchorEl.getBoundingClientRect = () =>
      ({
        top: 10,
        bottom: 34,
        left: 60,
        right: 140,
        width: 80,
        height: 24,
        x: 60,
        y: 10,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.appendChild(anchorEl);
  });

  it('searches and switches to a selected city immediately', async () => {
    mockSearchCities.mockResolvedValue([
      {
        name: '杭州',
        latitude: 30.29,
        longitude: 120.16,
        country: '中国',
        admin1: '浙江省',
      },
    ]);
    const onClose = vi.fn();

    render(
      <QuickCitySwitcher
        anchorEl={anchorEl}
        currentCityName="北京"
        currentLocationSpec={null}
        fallbackLocationSpec={{ city: 'Beijing', originalName: '北京' }}
        days={7}
        mode="single"
        readerLayout={false}
        onClose={onClose}
        onOpenMultiCityEditor={vi.fn()}
      />,
    );

    const input = screen.getByRole('combobox', { name: '快速切换城市' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '杭州' } });

    const option = await screen.findByRole('option');
    fireEvent.click(option);

    const params = new URLSearchParams(window.location.search);
    expect(params.get('location')).toBe('30.29,120.16~杭州');
    expect(params.get('days')).toBeNull();
    expect(loadRecentLocations()[0]?.name).toBe('杭州');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('unlocks a fixed route into dynamic single-city mode when changing forecast days', () => {
    window.history.replaceState({}, '', '/?route=Beijing~%E5%8C%97%E4%BA%AC:2026-05-23');
    const onClose = vi.fn();

    render(
      <QuickCitySwitcher
        anchorEl={anchorEl}
        currentCityName="北京"
        currentLocationSpec={null}
        fallbackLocationSpec={{ lat: 39.9, lon: 116.4, originalName: '北京' }}
        days={7}
        mode="route"
        readerLayout={false}
        onClose={onClose}
        onOpenMultiCityEditor={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '14天' }));

    const params = new URLSearchParams(window.location.search);
    expect(params.get('location')).toBe('39.9,116.4~北京');
    expect(params.get('days')).toBe('14');
    expect(params.get('route')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports recent city switching, removal, auto-location, and multi-city editor launch', () => {
    recordRecentLocation({ spec: 'Tokyo~东京', name: '东京', subtitle: '日本' });
    recordRecentLocation({ spec: 'Shanghai~上海', name: '上海', subtitle: '上海' });
    const onClose = vi.fn();
    const onOpenMultiCityEditor = vi.fn();

    render(
      <QuickCitySwitcher
        anchorEl={anchorEl}
        currentCityName="北京"
        currentLocationSpec={{ city: 'Beijing', originalName: '北京' }}
        fallbackLocationSpec={null}
        days={5}
        mode="single"
        readerLayout={false}
        onClose={onClose}
        onOpenMultiCityEditor={onOpenMultiCityEditor}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '移除 东京' }));
    expect(screen.queryByRole('button', { name: '东京' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '上海' }));
    expect(new URLSearchParams(window.location.search).get('location')).toBe('Shanghai~上海');
    expect(new URLSearchParams(window.location.search).get('days')).toBe('5');

    fireEvent.click(screen.getByRole('button', { name: /当前定位/ }));
    expect(new URLSearchParams(window.location.search).get('location')).toBeNull();
    expect(new URLSearchParams(window.location.search).get('days')).toBe('5');

    fireEvent.click(screen.getByRole('button', { name: '多段行程…' }));
    expect(onOpenMultiCityEditor).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape and outside mousedown', () => {
    const onClose = vi.fn();
    render(
      <QuickCitySwitcher
        anchorEl={anchorEl}
        currentCityName="北京"
        currentLocationSpec={null}
        fallbackLocationSpec={null}
        days={7}
        mode="single"
        readerLayout={false}
        onClose={onClose}
        onOpenMultiCityEditor={vi.fn()}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.mouseDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
