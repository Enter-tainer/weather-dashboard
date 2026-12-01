import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reverseGeocode, searchCities } from '../services/geocoding';
import { parseRoute } from '../services/urlParser';
import { loadRecentLocations, recordRecentLocation } from '../services/recentLocations';
import type * as Geocoding from '../services/geocoding';
import type * as UrlParser from '../services/urlParser';
import { clearQWeatherCredentials, loadQWeatherCredentials } from '../services/qweatherCredentials';
import RouteEditor from './RouteEditor';

vi.mock('../services/geocoding', async () => {
  const actual = await vi.importActual<typeof Geocoding>('../services/geocoding');
  return { ...actual, reverseGeocode: vi.fn(), searchCities: vi.fn().mockResolvedValue([]) };
});

vi.mock('../services/urlParser', async () => {
  const actual = await vi.importActual<typeof UrlParser>('../services/urlParser');

  return {
    ...actual,
    parseRoute: vi.fn(),
  };
});

const mockParseRoute = vi.mocked(parseRoute);
const mockReverseGeocode = vi.mocked(reverseGeocode);
const mockSearchCities = vi.mocked(searchCities);

describe('RouteEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
    clearQWeatherCredentials();
    mockParseRoute.mockResolvedValue([
      {
        city: 'Beijing',
        originalName: '北京',
        date: '2026-05-23',
      },
    ]);
    mockReverseGeocode.mockResolvedValue('Tokyo');
    mockSearchCities.mockResolvedValue([]);
  });

  it('saves and clears a user-provided QWeather credential', async () => {
    render(<RouteEditor />);

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));
    await screen.findByText('和风天气分钟降水 (BYOK)');

    fireEvent.change(screen.getByLabelText('专属 API Host'), {
      target: { value: 'https://user.qweatherapi.com/' },
    });
    fireEvent.change(screen.getByLabelText('API Key'), {
      target: { value: 'user-api-key' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /记住在此浏览器/ }));
    fireEvent.click(screen.getByRole('button', { name: '保存凭证' }));

    expect(await screen.findByText('已保存在此浏览器')).toBeInTheDocument();
    expect(loadQWeatherCredentials()).toEqual({
      apiKey: 'user-api-key',
      apiHost: 'user.qweatherapi.com',
      persistent: true,
    });

    fireEvent.click(screen.getByRole('button', { name: '清除凭证' }));
    expect(loadQWeatherCredentials()).toBeNull();
  });

  it('applies dynamic single-city forecast without reloading and records recent cities', async () => {
    mockSearchCities.mockResolvedValue([
      {
        name: '杭州',
        latitude: 30.29365,
        longitude: 120.16142,
        country: '中国',
        admin1: '浙江省',
      },
    ]);

    render(<RouteEditor />);

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));
    expect(await screen.findByRole('tab', { name: '单城市（动态预报）' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    const cityInput = screen.getByRole('combobox', { name: '城市' });
    fireEvent.focus(cityInput);
    fireEvent.change(cityInput, { target: { value: '杭州' } });

    const option = await screen.findByRole('option');
    fireEvent.click(option);

    fireEvent.click(screen.getByRole('button', { name: '10天' }));
    fireEvent.click(screen.getByRole('button', { name: '应用' }));

    const params = new URLSearchParams(window.location.search);
    expect(params.get('location')).toBe('30.29365,120.16142~杭州');
    expect(params.get('days')).toBe('10');
    expect(params.get('route')).toBeNull();
    expect(loadRecentLocations()[0]).toEqual({
      spec: '30.29365,120.16142~杭州',
      name: '杭州',
      subtitle: '浙江省',
    });
    expect(screen.queryByText('设置城市与路线')).not.toBeInTheDocument();
  });

  it('switches immediately when clicking a recent city chip', async () => {
    recordRecentLocation({ spec: 'Tokyo~东京', name: '东京', subtitle: '日本' });
    render(<RouteEditor />);

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));
    const recentBtn = await screen.findByRole('button', { name: '东京' });
    fireEvent.click(recentBtn);

    const params = new URLSearchParams(window.location.search);
    expect(params.get('location')).toBe('Tokyo~东京');
    expect(screen.queryByText('设置城市与路线')).not.toBeInTheDocument();
  });

  it('loads current route entries on the multi-city tab and closes through cancel', async () => {
    window.history.replaceState({}, '', '/?route=Beijing~%E5%8C%97%E4%BA%AC:2026-05-23');
    render(<RouteEditor />);

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));

    expect(await screen.findByText('设置城市与路线')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '多段行程（固定日期）' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByDisplayValue('Beijing')).toBeInTheDocument();
    expect(screen.getByDisplayValue('北京')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2026-05-23')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    expect(screen.queryByText('设置城市与路线')).not.toBeInTheDocument();
  });

  it('exposes the E-ink, reader and immersive display settings', async () => {
    const onEinkModeChange = vi.fn();
    const onReaderLayoutChange = vi.fn();
    const onImmersiveModeChange = vi.fn();
    render(
      <RouteEditor
        einkMode={false}
        onEinkModeChange={onEinkModeChange}
        readerLayout={false}
        onReaderLayoutChange={onReaderLayoutChange}
        immersiveMode={false}
        onImmersiveModeChange={onImmersiveModeChange}
      />,
    );

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));
    const einkToggle = await screen.findByRole('checkbox', { name: /墨水屏模式/ });
    const readerToggle = screen.getByRole('checkbox', { name: /阅读布局/ });
    const immersiveToggle = screen.getByRole('checkbox', { name: /沉浸显示/ });
    fireEvent.click(einkToggle);
    fireEvent.click(readerToggle);
    fireEvent.click(immersiveToggle);

    expect(onEinkModeChange).toHaveBeenCalledWith(true);
    expect(onReaderLayoutChange).toHaveBeenCalledWith(true);
    expect(onImmersiveModeChange).toHaveBeenCalledWith(true);
  });

  it('edits and applies a reader location with days using CityCombobox', async () => {
    const onReaderLocationApply = vi.fn();
    render(
      <RouteEditor
        readerLayout
        readerLocation={{ location: 'Shanghai', displayName: '上海' }}
        readerDays={3}
        onReaderLocationApply={onReaderLocationApply}
      />,
    );

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));
    const locationInput = await screen.findByLabelText(/常驻地点/);
    const displayNameInput = screen.getByLabelText(/显示名称（可选）/);
    fireEvent.change(locationInput, { target: { value: '31.23,121.47' } });
    fireEvent.change(displayNameInput, { target: { value: '家' } });
    fireEvent.click(screen.getByRole('button', { name: '5天' }));
    fireEvent.click(screen.getByRole('button', { name: '应用常驻地点' }));

    expect(onReaderLocationApply).toHaveBeenCalledWith(
      {
        location: '31.23,121.47',
        displayName: '家',
      },
      5,
    );
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('adds a same-date comparison city using the last city as default', async () => {
    render(<RouteEditor />);

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));
    fireEvent.click(await screen.findByRole('tab', { name: '多段行程（固定日期）' }));
    await screen.findByDisplayValue('Beijing');

    fireEvent.click(screen.getByRole('button', { name: /添加同日对比城市/ }));

    const locationInputs = screen.getAllByPlaceholderText(
      '城市 或 纬度,经度',
    ) as HTMLInputElement[];
    expect(locationInputs).toHaveLength(2);
    expect(locationInputs.map((input) => input.value)).toEqual(['Beijing', 'Beijing']);
  });

  it('reverse-geocodes coordinate input and fills the alias when it is still empty', async () => {
    render(<RouteEditor />);

    fireEvent.click(screen.getByTitle('Settings & Route Editor'));
    fireEvent.click(await screen.findByRole('tab', { name: '多段行程（固定日期）' }));
    const locationInput = await screen.findByDisplayValue('Beijing');
    const aliasInput = screen.getByDisplayValue('北京');

    fireEvent.change(aliasInput, { target: { value: '' } });
    fireEvent.change(locationInput, { target: { value: '35.68,139.69' } });

    await waitFor(() => {
      expect(mockReverseGeocode).toHaveBeenCalledWith(35.68, 139.69, '35.68°, 139.69°');
      expect(screen.getByDisplayValue('Tokyo')).toBeInTheDocument();
    });
  });
});
