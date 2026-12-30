import { memo } from 'react';
import {
  Cloud,
  CloudFog,
  CloudRain,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sun,
  SunMedium,
  Sunrise,
  Sunset,
} from 'lucide-react';
import type { CameraPreset } from '../scene/TrafficScene3D';
import {
  DENSITY_PRESETS,
  JUNCTION_IDS,
  JUNCTION_LABELS,
  TIME_OF_DAY_ORDER,
  TIME_OF_DAY_PROFILES,
  TRAFFIC_DENSITY_ORDER,
  WEATHER_ORDER,
  WEATHER_PROFILES,
} from '../simulation/constants';
import type {
  JunctionId,
  JunctionState,
  TimeOfDay,
  TrafficDensityPreset,
  WeatherCondition,
} from '../simulation/types';

interface ControlBarProps {
  running: boolean;
  speedMultiplier: number;
  trafficDensity: TrafficDensityPreset;
  timeOfDay: TimeOfDay;
  weather: WeatherCondition;
  totalVehicles: number;
  targetVehicles: number;
  effectiveSpawnRate: number;
  effectiveSpeedMult: number;
  junctions: Record<JunctionId, JunctionState>;
  cameraPreset: CameraPreset;
  hasAmbulance: boolean;
  hasFireEngine: boolean;
  onToggleRun: () => void;
  onReset: () => void;
  onAddVehicles: () => void;
  onSetDensity: (density: TrafficDensityPreset) => void;
  onSetTimeOfDay: (timeOfDay: TimeOfDay) => void;
  onSetWeather: (weather: WeatherCondition) => void;
  onSetSpeed: (speed: number) => void;
  onSetCameraPreset: (preset: CameraPreset) => void;
}

const SPEEDS = [0.5, 1, 2, 3];
const PRESETS: Array<{ id: CameraPreset; label: string; title: string }> = [
  { id: 'OVERVIEW', label: 'Overview', title: 'Full 8-junction overview' },
  ...JUNCTION_IDS.map((id) => ({ id: id as CameraPreset, label: id, title: JUNCTION_LABELS[id] })),
];

const TIME_ICONS: Record<TimeOfDay, typeof Sun> = {
  MORNING: Sunrise,
  AFTERNOON: Sun,
  EVENING: Sunset,
  NIGHT: Moon,
};

const WEATHER_ICONS: Record<WeatherCondition, typeof Sun> = {
  CLEAR: SunMedium,
  CLOUDY: Cloud,
  RAIN: CloudRain,
  FOG: CloudFog,
};

function getDensityButtonClass(active: boolean, density: TrafficDensityPreset): string {
  if (!active) return 'text-slate-600 hover:text-[#0f172a]';
  if (density === 'EXTREME') return 'bg-[#dc2626] text-white shadow-xs';
  if (density === 'HIGH') return 'bg-[#d97706] text-white shadow-xs';
  if (density === 'LOW') return 'bg-[#15803d] text-white shadow-xs';
  return 'bg-white text-[#0f172a] shadow-xs';
}

function getJunctionToneClass(level: JunctionState['congestionLevel']): string {
  if (level === 'CRITICAL') return 'text-[#b91c1c]';
  if (level === 'HIGH') return 'text-[#b45309]';
  if (level === 'MODERATE') return 'text-[#0f172a]';
  return 'text-[#15803d]';
}

interface ControlBarControlsProps {
  running: boolean;
  speedMultiplier: number;
  trafficDensity: TrafficDensityPreset;
  timeOfDay: TimeOfDay;
  weather: WeatherCondition;
  cameraPreset: CameraPreset;
  hasAmbulance: boolean;
  hasFireEngine: boolean;
  onToggleRun: () => void;
  onReset: () => void;
  onAddVehicles: () => void;
  onSetDensity: (density: TrafficDensityPreset) => void;
  onSetTimeOfDay: (timeOfDay: TimeOfDay) => void;
  onSetWeather: (weather: WeatherCondition) => void;
  onSetSpeed: (speed: number) => void;
  onSetCameraPreset: (preset: CameraPreset) => void;
}

const ControlBarControls = memo(function ControlBarControls({
  running,
  speedMultiplier,
  trafficDensity,
  timeOfDay,
  weather,
  cameraPreset,
  hasAmbulance,
  hasFireEngine,
  onToggleRun,
  onReset,
  onAddVehicles,
  onSetDensity,
  onSetTimeOfDay,
  onSetWeather,
  onSetSpeed,
  onSetCameraPreset,
}: ControlBarControlsProps) {
  return (
    <>
      {/* Row 1: Playback, Speed & Camera Focus Presets */}
      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleRun}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0f172a] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {running ? 'Pause' : 'Start'}
          </button>

          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            type="button"
            onClick={onAddVehicles}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Vehicles
          </button>

          {/* Speed selector */}
          <div
            className="inline-flex items-center gap-0.5 p-1 bg-slate-100 rounded-lg ml-1"
            role="group"
            aria-label="Simulation speed"
          >
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSetSpeed(s)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                  speedMultiplier === s
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-slate-600 hover:text-[#0f172a]'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>

        {/* Camera focus presets */}
        <div
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg"
          role="group"
          aria-label="Camera views"
        >
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.title}
              onClick={() => onSetCameraPreset(p.id)}
              className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cameraPreset === p.id
                  ? 'bg-white text-[#0f172a] shadow-xs'
                  : 'text-slate-600 hover:text-[#0f172a]'
              }`}
            >
              {p.label}
            </button>
          ))}
          {hasAmbulance && (
            <button
              type="button"
              onClick={() => onSetCameraPreset('AMBULANCE')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cameraPreset === 'AMBULANCE'
                  ? 'bg-[#dc2626] text-white'
                  : 'text-[#b91c1c] hover:bg-red-50'
              }`}
            >
              Ambulance
            </button>
          )}
          {hasFireEngine && (
            <button
              type="button"
              onClick={() => onSetCameraPreset('FIRE_ENGINE')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cameraPreset === 'FIRE_ENGINE'
                  ? 'bg-[#ea580c] text-white'
                  : 'text-[#c2410c] hover:bg-orange-50'
              }`}
            >
              Fire Engine
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Manual Independent Traffic Density, Time of Day & Weather Controls */}
      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 bg-slate-50/70">
        {/* Traffic Density Control */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">
            Traffic Density
          </span>
          <div
            className="inline-flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg"
            role="group"
            aria-label="Traffic density selector"
          >
            {TRAFFIC_DENSITY_ORDER.map((d) => {
              const active = trafficDensity === d;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={active}
                  title={`${DENSITY_PRESETS[d].label}: ${DENSITY_PRESETS[d].description}`}
                  onClick={() => onSetDensity(d)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${getDensityButtonClass(
                    active,
                    d
                  )}`}
                >
                  {DENSITY_PRESETS[d].shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Time of Day Control */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">
            Time of Day
          </span>
          <div
            className="inline-flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg"
            role="group"
            aria-label="Time of day selector"
          >
            {TIME_OF_DAY_ORDER.map((t) => {
              const active = timeOfDay === t;
              const Icon = TIME_ICONS[t];
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSetTimeOfDay(t)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? t === 'NIGHT'
                        ? 'bg-[#0f172a] text-white shadow-xs'
                        : t === 'EVENING'
                          ? 'bg-[#c2410c] text-white shadow-xs'
                          : 'bg-white text-[#0f172a] shadow-xs'
                      : 'text-slate-600 hover:text-[#0f172a]'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {TIME_OF_DAY_PROFILES[t].label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Weather Control */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">
            Weather
          </span>
          <div
            className="inline-flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg"
            role="group"
            aria-label="Weather condition selector"
          >
            {WEATHER_ORDER.map((w) => {
              const active = weather === w;
              const Icon = WEATHER_ICONS[w];
              return (
                <button
                  key={w}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSetWeather(w)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? w === 'RAIN'
                        ? 'bg-[#1d4ed8] text-white shadow-xs'
                        : w === 'FOG'
                          ? 'bg-slate-700 text-white shadow-xs'
                          : 'bg-white text-[#0f172a] shadow-xs'
                      : 'text-slate-600 hover:text-[#0f172a]'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {WEATHER_PROFILES[w].label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
});

export const ControlBar = memo(function ControlBar({
  running,
  speedMultiplier,
  trafficDensity,
  timeOfDay,
  weather,
  totalVehicles,
  targetVehicles,
  effectiveSpawnRate,
  effectiveSpeedMult,
  junctions,
  cameraPreset,
  hasAmbulance,
  hasFireEngine,
  onToggleRun,
  onReset,
  onAddVehicles,
  onSetDensity,
  onSetTimeOfDay,
  onSetWeather,
  onSetSpeed,
  onSetCameraPreset,
}: ControlBarProps) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
      <ControlBarControls
        running={running}
        speedMultiplier={speedMultiplier}
        trafficDensity={trafficDensity}
        timeOfDay={timeOfDay}
        weather={weather}
        cameraPreset={cameraPreset}
        hasAmbulance={hasAmbulance}
        hasFireEngine={hasFireEngine}
        onToggleRun={onToggleRun}
        onReset={onReset}
        onAddVehicles={onAddVehicles}
        onSetDensity={onSetDensity}
        onSetTimeOfDay={onSetTimeOfDay}
        onSetWeather={onSetWeather}
        onSetSpeed={onSetSpeed}
        onSetCameraPreset={onSetCameraPreset}
      />

      {/* Row 3: Live Environment Readout & 8-Junction Traffic Levels (100% real simulation state) */}
      <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] text-slate-600 tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            Weather:{' '}
            <strong className="text-[#0f172a]">
              {WEATHER_PROFILES[weather].label} ({WEATHER_PROFILES[weather].visibilityPct}% vis)
            </strong>
          </span>
          <span className="text-slate-300" aria-hidden="true">|</span>
          <span>
            Time: <strong className="text-[#0f172a]">{TIME_OF_DAY_PROFILES[timeOfDay].label}</strong>
          </span>
          <span className="text-slate-300" aria-hidden="true">|</span>
          <span>
            Density:{' '}
            <strong className="text-[#0f172a]">{DENSITY_PRESETS[trafficDensity].label}</strong>
          </span>
          <span className="text-slate-300" aria-hidden="true">|</span>
          <span>
            Active:{' '}
            <strong className="text-[#0f172a]">
              {totalVehicles} / {targetVehicles}
            </strong>{' '}
            vehicles
          </span>
          <span className="text-slate-300" aria-hidden="true">|</span>
          <span>
            Flow: <strong className="text-[#0f172a]">{effectiveSpawnRate.toFixed(1)}/s</strong> · Speed{' '}
            <strong className="text-[#0f172a]">{Math.round(effectiveSpeedMult * 100)}%</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1" aria-label="Live traffic level across all eight junctions">
          {JUNCTION_IDS.map((id) => {
            const j = junctions[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSetCameraPreset(id)}
                className="inline-flex items-center gap-1 hover:underline cursor-pointer whitespace-nowrap"
                title={`${JUNCTION_LABELS[id]}: ${j.totalVehicles} vehicles, ${j.congestionPct}% congestion`}
              >
                <span className="font-semibold text-slate-500">{id}</span>
                <span className={`font-semibold ${getJunctionToneClass(j.congestionLevel)}`}>
                  {j.congestionPct}%
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
