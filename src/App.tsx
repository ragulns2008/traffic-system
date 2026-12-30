import { Suspense, lazy, memo, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Flame, Siren } from 'lucide-react';
import { ActiveTimelineBar } from './components/ActiveTimelineBar';
import { ControlBar } from './components/ControlBar';
import { ActivityFeedCard, AmbulanceStatusCard, DriverAlertsCard } from './components/EventsPanel';
import { JunctionCard } from './components/JunctionCard';
import { JunctionDetailPanel } from './components/JunctionDetailPanel';
import { NetworkOverviewSvg } from './components/NetworkOverviewSvg';
import { PerfMonitor } from './components/PerfMonitor';

const AnalyticsView = lazy(() =>
  import('./components/AnalyticsView').then((m) => ({ default: m.AnalyticsView }))
);
import { TrafficScene3D, type CameraPreset } from './scene/TrafficScene3D';
import type { PerfStats, QualityMode } from './scene/qualityManager';
import { startSimulationBridgeClient } from './services/bridgeClient';
import {
  DENSITY_PRESETS,
  HOSPITAL_NAMES,
  JUNCTION_IDS,
  JUNCTION_LABELS,
  TIME_OF_DAY_PROFILES,
  WEATHER_PROFILES,
} from './simulation/constants';
import {
  addRandomVehicles,
  buildSnapshot,
  createInitialSimulationState,
  setTimeOfDay,
  setTrafficDensity,
  setWeather,
  triggerAmbulanceEmergency,
  triggerFireEngineEmergency,
  triggerManualDriverAlert,
} from './simulation/engine';
import type {
  JunctionId,
  SimulationSnapshot,
  SimulationState,
  TimeOfDay,
  TrafficDensityPreset,
  WeatherCondition,
} from './simulation/types';

type ActiveTab = 'CONTROL' | 'ROAD_3D' | 'ANALYTICS' | 'EVENTS';

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface ViewportWithPerfProps {
  simRef: React.MutableRefObject<SimulationState>;
  onSnapshot: (snap: SimulationSnapshot) => void;
  selectedJunction: JunctionId;
  onSelectJunction: (id: JunctionId) => void;
  cameraPreset: CameraPreset;
  presetVersion: number;
  timeOfDay: TimeOfDay;
  weather: WeatherCondition;
  trafficDensity: TrafficDensityPreset;
  totalVehicles: number;
  visible: boolean;
}

const ViewportWithPerf = memo(function ViewportWithPerf({
  simRef,
  onSnapshot,
  selectedJunction,
  onSelectJunction,
  cameraPreset,
  presetVersion,
  timeOfDay,
  weather,
  trafficDensity,
  totalVehicles,
  visible,
}: ViewportWithPerfProps) {
  const [qualityMode, setQualityMode] = useState<QualityMode>('AUTO');
  const [perfStats, setPerfStats] = useState<PerfStats | null>(null);

  const handlePerfStats = useCallback((stats: PerfStats) => {
    startTransition(() => {
      setPerfStats(stats);
    });
  }, []);

  return (
    <>
      <TrafficScene3D
        simRef={simRef}
        onSnapshot={onSnapshot}
        selectedJunction={selectedJunction}
        onSelectJunction={onSelectJunction}
        cameraPreset={cameraPreset}
        presetVersion={presetVersion}
        qualityMode={qualityMode}
        onPerfStats={handlePerfStats}
        visible={visible}
      />
      {/* Minimal static corner caption */}
      <div className="absolute top-3 left-3 bg-white/92 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-[#0f172a] pointer-events-none">
        <span className="font-semibold">8-Junction Live Network</span>
        <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
        <span className="text-slate-700">{TIME_OF_DAY_PROFILES[timeOfDay].label}</span>
        <span className="mx-1 text-slate-400" aria-hidden="true">·</span>
        <span className="text-slate-700">{WEATHER_PROFILES[weather].label}</span>
        <span className="mx-1 text-slate-400" aria-hidden="true">·</span>
        <span className="text-slate-700">
          {DENSITY_PRESETS[trafficDensity].shortLabel} ({totalVehicles})
        </span>
      </div>
      <PerfMonitor
        stats={perfStats}
        qualityMode={qualityMode}
        onChangeQualityMode={setQualityMode}
      />
      <div className="absolute bottom-3 left-3 bg-white/92 border border-slate-200 rounded-lg px-3 py-1.5 text-[11px] text-slate-600 pointer-events-none">
        Drag to orbit · Scroll to zoom · Click junction to inspect
      </div>
    </>
  );
});

export default function App() {
  const simRef = useRef<SimulationState>(createInitialSimulationState());
  const [snapshot, setSnapshot] = useState<SimulationSnapshot>(() => buildSnapshot(simRef.current));
  const [activeTab, setActiveTab] = useState<ActiveTab>('CONTROL');
  const [selectedJunction, setSelectedJunction] = useState<JunctionId>('J1');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('OVERVIEW');
  const [presetVersion, setPresetVersion] = useState(0);

  const syncNow = useCallback(() => {
    setSnapshot(buildSnapshot(simRef.current));
  }, []);

  const handleDeferredSnapshot = useCallback((nextSnap: SimulationSnapshot) => {
    startTransition(() => {
      setSnapshot(nextSnap);
    });
  }, []);

  useEffect(() => {
    return startSimulationBridgeClient({
      simRef,
      onDispatchMutated: (focusAmbulance) => {
        if (focusAmbulance) {
          setCameraPreset('OVERVIEW');
          setPresetVersion((v) => v + 1);
        }
        startTransition(() => {
          setSnapshot(buildSnapshot(simRef.current));
        });
      },
    });
  }, []);

  const handleToggleRun = useCallback(() => {
    simRef.current.running = !simRef.current.running;
    syncNow();
  }, [syncNow]);

  const handleReset = useCallback(() => {
    simRef.current = createInitialSimulationState();
    setCameraPreset('OVERVIEW');
    setPresetVersion((v) => v + 1);
    setSelectedJunction('J1');
    syncNow();
  }, [syncNow]);

  const handleAddVehicles = useCallback(() => {
    addRandomVehicles(simRef.current, 8);
    syncNow();
  }, [syncNow]);

  const handleSetDensity = useCallback(
    (density: TrafficDensityPreset) => {
      setTrafficDensity(simRef.current, density);
      syncNow();
    },
    [syncNow]
  );

  const handleSetTimeOfDay = useCallback(
    (timeOfDay: TimeOfDay) => {
      setTimeOfDay(simRef.current, timeOfDay);
      syncNow();
    },
    [syncNow]
  );

  const handleSetWeather = useCallback(
    (weather: WeatherCondition) => {
      setWeather(simRef.current, weather);
      syncNow();
    },
    [syncNow]
  );

  const handleSetSpeed = useCallback(
    (speed: number) => {
      simRef.current.speedMultiplier = speed;
      syncNow();
    },
    [syncNow]
  );

  const handleTriggerAmbulance = useCallback(() => {
    const started = triggerAmbulanceEmergency(simRef.current);
    if (started) {
      setCameraPreset('OVERVIEW');
      setPresetVersion((v) => v + 1);
    }
    syncNow();
  }, [syncNow]);

  const handleTriggerFireEngine = useCallback(() => {
    const started = triggerFireEngineEmergency(simRef.current);
    if (started) {
      setCameraPreset('OVERVIEW');
      setPresetVersion((v) => v + 1);
    }
    syncNow();
  }, [syncNow]);

  const handleTriggerDriverAlert = useCallback(
    (jId: JunctionId) => {
      triggerManualDriverAlert(simRef.current, jId);
      syncNow();
    },
    [syncNow]
  );

  const handleSelectJunction = useCallback((id: JunctionId) => {
    setSelectedJunction(id);
  }, []);

  const handleFocusCamera = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    setPresetVersion((v) => v + 1);
    if (preset !== 'OVERVIEW' && preset !== 'AMBULANCE' && preset !== 'FIRE_ENGINE') {
      setSelectedJunction(preset);
    }
  }, []);

  const handleFollowAmbulance = useCallback(() => {
    handleFocusCamera('AMBULANCE');
  }, [handleFocusCamera]);

  const handleFollowFireEngine = useCallback(() => {
    handleFocusCamera('FIRE_ENGINE');
  }, [handleFocusCamera]);

  const handleSelectAndFocusJunction = useCallback(
    (jId: JunctionId) => {
      handleSelectJunction(jId);
      handleFocusCamera(jId);
    },
    [handleSelectJunction, handleFocusCamera]
  );

  const handleFocusSelectedJunction = useCallback(() => {
    handleFocusCamera(selectedJunction);
  }, [handleFocusCamera, selectedJunction]);

  const handleTriggerSelectedDriverAlert = useCallback(() => {
    handleTriggerDriverAlert(selectedJunction);
  }, [handleTriggerDriverAlert, selectedJunction]);

  const handleFollowAmbulanceFromEvents = useCallback(() => {
    setActiveTab('ROAD_3D');
    handleFocusCamera('AMBULANCE');
  }, [handleFocusCamera]);

  const handleFollowFireFromEvents = useCallback(() => {
    setActiveTab('ROAD_3D');
    handleFocusCamera('FIRE_ENGINE');
  }, [handleFocusCamera]);

  const handleFocusHospitalFromEvents = useCallback(
    (jId: JunctionId) => {
      setActiveTab('ROAD_3D');
      handleFocusCamera(jId);
    },
    [handleFocusCamera]
  );

  const activeGreenLanes = useMemo(() => {
    let total = 0;
    for (let i = 0; i < JUNCTION_IDS.length; i++) {
      const j = snapshot.junctions[JUNCTION_IDS[i]];
      if (j.lanes.N.signal === 'GREEN') total++;
      if (j.lanes.S.signal === 'GREEN') total++;
      if (j.lanes.E.signal === 'GREEN') total++;
      if (j.lanes.W.signal === 'GREEN') total++;
    }
    return total;
  }, [snapshot.junctions]);

  const currentJunction = snapshot.junctions[selectedJunction];
  const isRoadExpanded = activeTab === 'ROAD_3D';

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'CONTROL', label: 'Control Center' },
    { id: 'ROAD_3D', label: '3D Road View' },
    { id: 'ANALYTICS', label: 'Analytics' },
    { id: 'EVENTS', label: 'Event Logs' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f6f9] text-[#0f172a]">
      {/* Clean 3-zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-5 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('CONTROL')}
            className="font-[var(--font-display)] text-lg font-bold tracking-tight text-[#0f172a] whitespace-nowrap shrink-0 cursor-pointer"
          >
            SMARTFLOW AI
          </button>

          <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
                  activeTab === item.id
                    ? 'text-[#0f172a] border-[#0f172a]'
                    : 'text-slate-500 border-transparent hover:text-[#0f172a]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTriggerAmbulance}
              disabled={Boolean(snapshot.ambulance)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-default ${
                snapshot.ambulance
                  ? 'bg-[#dc2626] text-white'
                  : 'bg-[#0f172a] hover:bg-slate-800 text-white'
              }`}
            >
              <Siren className="w-3.5 h-3.5" />
              {snapshot.ambulance ? 'Ambulance Active' : 'Trigger Ambulance'}
            </button>
            <button
              type="button"
              onClick={handleTriggerFireEngine}
              disabled={Boolean(snapshot.fireEngine)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-default ${
                snapshot.fireEngine
                  ? 'bg-[#ea580c] text-white'
                  : 'bg-orange-600 hover:bg-orange-700 text-white'
              }`}
            >
              <Flame className="w-3.5 h-3.5" />
              {snapshot.fireEngine ? 'Fire Engine Active' : 'Trigger Fire Engine'}
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <nav className="flex md:hidden items-center gap-1 px-4 pb-2 overflow-x-auto" aria-label="Mobile navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === item.id
                  ? 'bg-[#0f172a] text-white'
                  : 'text-slate-600 bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Emergency Priority Active Banner */}
      {snapshot.ambulance && (
        <div
          className="bg-[#dc2626] text-white"
          role="alert"
        >
          <div className="max-w-[1440px] mx-auto px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-medium">
              <Siren className="w-4 h-4 shrink-0" />
              <span>
                Ambulance Priority Active · {snapshot.ambulance.vehicleId}
                {snapshot.ambulance.tripId ? ` (${snapshot.ambulance.tripId})` : ''} on {snapshot.ambulance.corridorName} ({snapshot.ambulance.route.map((id) => JUNCTION_LABELS[id]).join(' → ')})
              </span>
            </div>
            <div className="flex items-center gap-4 tabular-nums">
              <span>State: {snapshot.ambulance.state}</span>
              <span>Next: {snapshot.ambulance.nextJunction ? JUNCTION_LABELS[snapshot.ambulance.nextJunction] : 'Hospital Bay'}</span>
              <button
                type="button"
                onClick={handleFollowAmbulance}
                className="underline underline-offset-2 font-semibold hover:text-red-100 cursor-pointer"
              >
                Follow Vehicle
              </button>
            </div>
          </div>
        </div>
      )}
      {!snapshot.ambulance && snapshot.parkedAmbulance && snapshot.parkedAmbulance.parkedAtHospital && (
        <div
          className="bg-[#15803d] text-white"
          role="status"
        >
          <div className="max-w-[1440px] mx-auto px-5 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-medium">
              <Siren className="w-4 h-4 shrink-0" />
              <span>
                Ambulance {snapshot.parkedAmbulance.vehicleId}
                {snapshot.parkedAmbulance.tripId ? ` (${snapshot.parkedAmbulance.tripId})` : ''} parked inside{' '}
                {HOSPITAL_NAMES[snapshot.parkedAmbulance.parkedAtHospital] ??
                  JUNCTION_LABELS[snapshot.parkedAmbulance.parkedAtHospital]}{' '}
                bay · Adaptive signals restored
              </span>
            </div>
            <div className="flex items-center gap-4 tabular-nums">
              <span>Status: PARKED</span>
              <button
                type="button"
                onClick={() => {
                  const targetHosp = snapshot.parkedAmbulance?.parkedAtHospital;
                  if (targetHosp) {
                    handleFocusCamera(targetHosp);
                  }
                }}
                className="underline underline-offset-2 font-semibold hover:text-emerald-100 cursor-pointer"
              >
                View Hospital Bay
              </button>
            </div>
          </div>
        </div>
      )}
      {snapshot.fireEngine && (
        <div
          className="bg-[#ea580c] text-white"
          role="alert"
        >
          <div className="max-w-[1440px] mx-auto px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-medium">
              <Flame className="w-4 h-4 shrink-0" />
              <span>
                Fire Engine Priority Active · {snapshot.fireEngine.vehicleId} on {snapshot.fireEngine.corridorName} ({snapshot.fireEngine.route.map((id) => JUNCTION_LABELS[id]).join(' → ')})
              </span>
            </div>
            <div className="flex items-center gap-4 tabular-nums">
              <span>State: {snapshot.fireEngine.state}</span>
              <span>Next: {snapshot.fireEngine.nextJunction ? JUNCTION_LABELS[snapshot.fireEngine.nextJunction] : 'Exiting'}</span>
              <button
                type="button"
                onClick={handleFollowFireEngine}
                className="underline underline-offset-2 font-semibold hover:text-orange-100 cursor-pointer"
              >
                Follow Fire Engine
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-5 py-5 space-y-5">
        {/* Global KPI Strip (single elevation, zero pill enclosures) */}
        <section
          aria-label="Network summary metrics"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 bg-white border border-slate-200 rounded-xl p-4"
        >
          <div>
            <div className="text-xs text-slate-500">Total Vehicles</div>
            <div className="text-xl font-semibold text-[#0f172a] mt-0.5 tabular-nums">
              {snapshot.totalVehicles}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {snapshot.totalQueued} queued
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Network Congestion</div>
            <div className={`text-xl font-semibold mt-0.5 tabular-nums ${
              snapshot.networkCongestionPct >= 75
                ? 'text-[#b91c1c]'
                : snapshot.networkCongestionPct >= 50
                  ? 'text-[#b45309]'
                  : 'text-[#0f172a]'
            }`}>
              {snapshot.networkCongestionPct}%
            </div>
            <div className="text-[11px] text-slate-500">
              {snapshot.networkCongestionLevel.charAt(0) + snapshot.networkCongestionLevel.slice(1).toLowerCase()}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Average Wait</div>
            <div className="text-xl font-semibold text-[#0f172a] mt-0.5 tabular-nums">
              {snapshot.avgWaitTime.toFixed(1)}s
            </div>
            <div className="text-[11px] text-slate-500">Across 8 junctions</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Active Green Lanes</div>
            <div className="text-xl font-semibold text-[#15803d] mt-0.5 tabular-nums">
              {activeGreenLanes} / 32
            </div>
            <div className="text-[11px] text-slate-500">Conflict-free</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Throughput</div>
            <div className="text-xl font-semibold text-[#0f172a] mt-0.5 tabular-nums">
              {snapshot.totalThroughput}
            </div>
            <div className="text-[11px] text-slate-500">Vehicles cleared</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Simulation Clock</div>
            <div className="text-xl font-semibold text-[#0f172a] mt-0.5 font-[var(--font-mono)] tabular-nums">
              {formatClock(snapshot.simTime)}
            </div>
            <div className="text-[11px] text-slate-500">
              {snapshot.running ? `${snapshot.speedMultiplier}x running` : 'Paused'}
            </div>
          </div>
        </section>

        {/* Interactive Simulation Control Toolbar */}
        <ControlBar
          running={snapshot.running}
          speedMultiplier={snapshot.speedMultiplier}
          trafficDensity={snapshot.trafficDensity}
          timeOfDay={snapshot.timeOfDay}
          weather={snapshot.weather}
          totalVehicles={snapshot.totalVehicles}
          targetVehicles={snapshot.targetVehicles}
          effectiveSpawnRate={snapshot.effectiveSpawnRate}
          effectiveSpeedMult={snapshot.effectiveSpeedMult}
          junctions={snapshot.junctions}
          cameraPreset={cameraPreset}
          hasAmbulance={Boolean(snapshot.ambulance)}
          hasFireEngine={Boolean(snapshot.fireEngine)}
          onToggleRun={handleToggleRun}
          onReset={handleReset}
          onAddVehicles={handleAddVehicles}
          onSetDensity={handleSetDensity}
          onSetTimeOfDay={handleSetTimeOfDay}
          onSetWeather={handleSetWeather}
          onSetSpeed={handleSetSpeed}
          onSetCameraPreset={handleFocusCamera}
        />

        {/* Real Simulation-Synchronized Active Timeline */}
        <ActiveTimelineBar
          simTime={snapshot.simTime}
          running={snapshot.running}
          speedMultiplier={snapshot.speedMultiplier}
          events={snapshot.activeTimeline}
          upcoming={snapshot.upcomingTimeline}
          sharedNetwork={snapshot.sharedNetwork}
        />

        {/* Persistent 3D Road Simulation Viewport (kept mounted to preserve WebGL context & live motion) */}
        <section
          aria-label="Live 3D eight-junction traffic simulation"
          className={`grid grid-cols-1 gap-5 ${
            activeTab === 'CONTROL'
              ? 'xl:grid-cols-12'
              : activeTab === 'ROAD_3D'
                ? 'block'
                : 'hidden'
          }`}
        >
          <div
            className={`relative rounded-xl overflow-hidden border border-slate-200 bg-[#dbe6f2] ${
              isRoadExpanded ? 'h-[640px]' : 'xl:col-span-8 h-[460px] xl:h-auto xl:min-h-[504px]'
            }`}
          >
            <ViewportWithPerf
              simRef={simRef}
              onSnapshot={handleDeferredSnapshot}
              selectedJunction={selectedJunction}
              onSelectJunction={handleSelectJunction}
              cameraPreset={cameraPreset}
              presetVersion={presetVersion}
              timeOfDay={snapshot.timeOfDay}
              weather={snapshot.weather}
              trafficDensity={snapshot.trafficDensity}
              totalVehicles={snapshot.totalVehicles}
              visible={activeTab === 'CONTROL' || activeTab === 'ROAD_3D'}
            />
          </div>

          {activeTab === 'CONTROL' && (
            <div className="xl:col-span-4 flex flex-col gap-4">
              <NetworkOverviewSvg
                junctions={snapshot.junctions}
                ambulance={snapshot.ambulance}
                fireEngine={snapshot.fireEngine}
                selectedJunction={selectedJunction}
                onSelectJunction={handleSelectJunction}
              />
              <AmbulanceStatusCard
                ambulance={snapshot.ambulance}
                parkedAmbulance={snapshot.parkedAmbulance}
                fireEngine={snapshot.fireEngine}
                onDispatch={handleTriggerAmbulance}
                onDispatchFire={handleTriggerFireEngine}
                onFollowCamera={handleFollowAmbulance}
                onFollowFireCamera={handleFollowFireEngine}
                onViewParkedHospital={handleFocusCamera}
              />
            </div>
          )}
        </section>

        {/* Control Center Main Grid */}
        {activeTab === 'CONTROL' && (
          <>
            {/* 8 Junction Status Cards */}
            <section aria-label="Eight junction status cards">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-[#0f172a]">Connected Junctions</h2>
                <span className="text-xs text-slate-500">
                  Selected: {selectedJunction} · {JUNCTION_LABELS[selectedJunction]} · Adaptive timing active (no fixed 20s timer)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {JUNCTION_IDS.map((id) => (
                  <JunctionCard
                    key={id}
                    junction={snapshot.junctions[id]}
                    selected={selectedJunction === id}
                    onSelect={handleSelectJunction}
                  />
                ))}
              </div>
            </section>

            {/* Detailed Control Panel for Selected Junction */}
            <JunctionDetailPanel
              junction={currentJunction}
              onFocusCamera={handleFocusSelectedJunction}
              onTriggerDriverAlert={handleTriggerSelectedDriverAlert}
            />

            {/* Driver Alerts & Live Activity Feed */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <DriverAlertsCard
                alerts={snapshot.driverAlerts}
                selectedJunction={selectedJunction}
                onTriggerAlert={handleTriggerDriverAlert}
              />
              <ActivityFeedCard events={snapshot.activityFeed} maxItems={8} />
            </div>
          </>
        )}

        {/* Full 3D View companion junction strip */}
        {activeTab === 'ROAD_3D' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {JUNCTION_IDS.map((id) => (
              <JunctionCard
                key={id}
                junction={snapshot.junctions[id]}
                selected={selectedJunction === id}
                onSelect={handleSelectAndFocusJunction}
              />
            ))}
          </div>
        )}

        {/* Analytics Dashboard */}
        {activeTab === 'ANALYTICS' && (
          <Suspense
            fallback={
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                Loading analytics…
              </div>
            }
          >
            <AnalyticsView
              junctions={snapshot.junctions}
              vehicleCountsByType={snapshot.vehicleCountsByType}
              totalVehicles={snapshot.totalVehicles}
              densityHistory={snapshot.densityHistory}
              phaseHistory={snapshot.phaseHistory}
              emergencyHistory={snapshot.emergencyHistory}
            />
          </Suspense>
        )}

        {/* Dedicated Event Logs & Driver Alert Center */}
        {activeTab === 'EVENTS' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <AmbulanceStatusCard
              ambulance={snapshot.ambulance}
              parkedAmbulance={snapshot.parkedAmbulance}
              fireEngine={snapshot.fireEngine}
              onDispatch={handleTriggerAmbulance}
              onDispatchFire={handleTriggerFireEngine}
              onFollowCamera={handleFollowAmbulanceFromEvents}
              onFollowFireCamera={handleFollowFireFromEvents}
              onViewParkedHospital={handleFocusHospitalFromEvents}
            />
            <DriverAlertsCard
              alerts={snapshot.driverAlerts}
              selectedJunction={selectedJunction}
              onTriggerAlert={handleTriggerDriverAlert}
            />
            <ActivityFeedCard events={snapshot.activityFeed} maxItems={24} />
          </div>
        )}
      </main>
    </div>
  );
}
