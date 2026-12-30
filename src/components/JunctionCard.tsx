import { memo } from 'react';
import { FIRE_STATION_JUNCTION, HOSPITAL_JUNCTIONS } from '../simulation/constants';
import type { JunctionId, JunctionState } from '../simulation/types';
import { phaseLabel, signalFillColor, signalTextColor, TrafficLightMini } from './SignalIndicator';

interface JunctionCardProps {
  junction: JunctionState;
  selected: boolean;
  onSelect: (id: JunctionId) => void;
}

export const JunctionCard = memo(function JunctionCard({ junction, selected, onSelect }: JunctionCardProps) {
  const remaining = Math.max(0, junction.phaseDuration - junction.phaseElapsed);
  const progressPct = Math.min(100, Math.round((junction.phaseElapsed / Math.max(1, junction.phaseDuration)) * 100));
  const activeSignal = junction.lanes.N.signal === 'GREEN' || junction.lanes.E.signal === 'GREEN'
    ? 'GREEN'
    : junction.lanes.N.signal === 'YELLOW' || junction.lanes.E.signal === 'YELLOW'
      ? 'YELLOW'
      : 'RED';

  return (
    <button
      type="button"
      onClick={() => onSelect(junction.id)}
      className={`w-full text-left rounded-xl p-4 transition-colors cursor-pointer bg-white border focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0f172a] ${
        junction.emergencyOverride
          ? 'border-[#dc2626] ring-1 ring-[#dc2626]/20'
          : selected
            ? 'border-[#0f172a] ring-1 ring-[#0f172a]/10'
            : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-[#0f172a]">{junction.id}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{junction.name.split('·')[1]?.trim() ?? ''}</span>
            {HOSPITAL_JUNCTIONS.includes(junction.id) && (
              <span
                className="inline-flex items-center justify-center w-4 h-4 rounded-sm bg-[#dc2626] text-white text-[9px] font-bold shrink-0"
                title="Hospital zone"
              >
                H
              </span>
            )}
            {junction.id === FIRE_STATION_JUNCTION && (
              <span
                className="inline-flex items-center justify-center px-1 h-4 rounded-sm bg-[#ea580c] text-white text-[8.5px] font-bold shrink-0"
                title="Central Fire Station HQ"
              >
                FS
              </span>
            )}
          </div>
          <p className={`mt-1 text-xs font-semibold ${signalTextColor(activeSignal)}`}>
            {junction.emergencyOverride ? 'Priority Override' : phaseLabel(junction.phase)}
          </p>
        </div>
        <TrafficLightMini
          north={junction.lanes.N.signal}
          south={junction.lanes.S.signal}
          east={junction.lanes.E.signal}
          west={junction.lanes.W.signal}
          size={44}
        />
      </div>

      {/* Live countdown progress bar */}
      <div className="mt-3">
        <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1 tabular-nums">
          <span>Cycle {remaining.toFixed(1)}s left</span>
          <span>Target {junction.phaseDuration.toFixed(0)}s</span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full w-full rounded-full origin-left transition-transform duration-200"
            style={{
              transform: `scaleX(${progressPct / 100})`,
              backgroundColor: junction.emergencyOverride ? '#dc2626' : signalFillColor(activeSignal),
            }}
          />
        </div>
      </div>

      {/* Key metrics row */}
      <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 tabular-nums">
        <div>
          <div className="text-[11px] text-slate-500">Vehicles</div>
          <div className="text-sm font-semibold text-[#0f172a]">{junction.totalVehicles}</div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500">Congestion</div>
          <div className={`text-sm font-semibold ${
            junction.congestionPct >= 75
              ? 'text-[#b91c1c]'
              : junction.congestionPct >= 50
                ? 'text-[#b45309]'
                : 'text-[#0f172a]'
          }`}>
            {junction.congestionPct}%
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500">Avg wait</div>
          <div className="text-sm font-semibold text-[#0f172a]">{junction.avgWaitTime.toFixed(1)}s</div>
        </div>
      </div>

      {/* Live AI next phase & box occupancy line */}
      <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
        <span className="truncate">
          Next: {phaseLabel(junction.nextPlannedPhase)}
        </span>
        <span className="shrink-0 whitespace-nowrap">
          In box {junction.vehiclesInJunction}
          {junction.greenExtensionActive ? ' · Ext.' : ''}
        </span>
      </div>
    </button>
  );
});
