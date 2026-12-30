import { memo } from 'react';
import { DIRECTIONS, DIR_LABELS, FIRE_STATION_JUNCTION, HOSPITAL_JUNCTIONS, JUNCTION_LABELS } from '../simulation/constants';
import type { JunctionState } from '../simulation/types';
import { phaseLabel, SignalBadgeText, TrafficLightMini } from './SignalIndicator';

interface JunctionDetailPanelProps {
  junction: JunctionState;
  onFocusCamera: () => void;
  onTriggerDriverAlert: () => void;
}

export const JunctionDetailPanel = memo(function JunctionDetailPanel({
  junction,
  onFocusCamera,
  onTriggerDriverAlert,
}: JunctionDetailPanelProps) {
  const remaining = Math.max(0, junction.phaseDuration - junction.phaseElapsed);

  return (
    <section
      aria-label={`Detailed control panel for ${JUNCTION_LABELS[junction.id]}`}
      className="bg-white border border-slate-200 rounded-xl p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="flex items-start gap-4">
          <TrafficLightMini
            north={junction.lanes.N.signal}
            south={junction.lanes.S.signal}
            east={junction.lanes.E.signal}
            west={junction.lanes.W.signal}
            size={60}
          />
          <div>
            <div className="text-xs text-slate-500">
              {junction.name}
              {HOSPITAL_JUNCTIONS.includes(junction.id) ? (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="font-semibold text-[#b91c1c]">Hospital Zone</span>
                </>
              ) : junction.id === FIRE_STATION_JUNCTION ? (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="font-semibold text-[#c2410c]">Fire Station HQ</span>
                </>
              ) : null}
              <span className="mx-1.5" aria-hidden="true">·</span>
              {junction.emergencyOverride ? 'Emergency Priority' : 'Adaptive Control'}
            </div>
            <h2 className="text-lg font-semibold text-[#0f172a] font-[var(--font-display)] mt-0.5">
              {phaseLabel(junction.phase)}
            </h2>
            <p className="text-xs text-slate-600 mt-1 tabular-nums">
              {remaining.toFixed(1)}s remaining of {junction.phaseDuration.toFixed(0)}s adaptive target
              <span className="mx-1.5" aria-hidden="true">·</span>
              Min {junction.minGreen}s / Max {junction.maxGreen}s
              <span className="mx-1.5" aria-hidden="true">·</span>
              Throughput {junction.throughputCount}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onTriggerDriverAlert}
            className="px-3.5 py-2 text-xs font-medium text-[#0f172a] bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Simulate Approach Alert
          </button>
          <button
            type="button"
            onClick={onFocusCamera}
            className="px-3.5 py-2 text-xs font-medium text-white bg-[#0f172a] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Focus Camera on {JUNCTION_LABELS[junction.id]}
          </button>
        </div>
      </div>

      {/* AI Decision, Priority Scores & Coordination explanation */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 py-4 border-b border-slate-100 text-xs">
        <div>
          <div className="font-medium text-slate-500 mb-1">Latest signal decision</div>
          <p className="text-[#0f172a] leading-relaxed">{junction.lastDecisionReason}</p>
        </div>
        <div>
          <div className="font-medium text-slate-500 mb-1">AI priority &amp; next phase</div>
          <p className="text-[#0f172a] leading-relaxed tabular-nums">
            NS score <span className="font-semibold">{junction.priorityScoreNS.toFixed(1)}</span>
            <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
            EW score <span className="font-semibold">{junction.priorityScoreEW.toFixed(1)}</span>
          </p>
          <p className="text-slate-600 mt-1 tabular-nums">
            Next: {phaseLabel(junction.nextPlannedPhase)}
            <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
            In box: {junction.vehiclesInJunction}
            {junction.greenExtensionActive ? (
              <>
                <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
                <span className="font-medium text-[#15803d]">Adaptive extension active</span>
              </>
            ) : null}
          </p>
        </div>
        <div>
          <div className="font-medium text-slate-500 mb-1">Eight-junction coordination</div>
          <p className="text-[#0f172a] leading-relaxed">{junction.coordinatedNote}</p>
        </div>
      </div>

      {/* Per-lane breakdown table */}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-xs text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500 font-medium">
              <th className="py-2 pr-3">Approach Lane</th>
              <th className="py-2 px-3">Signal</th>
              <th className="py-2 px-3 text-right">Vehicles</th>
              <th className="py-2 px-3 text-right">Queue</th>
              <th className="py-2 px-3 text-right">Approaching</th>
              <th className="py-2 px-3 text-right">Arrival / min</th>
              <th className="py-2 px-3 text-right">Avg Wait</th>
              <th className="py-2 pl-3 text-right">Congestion</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {DIRECTIONS.map((dir) => {
              const lane = junction.lanes[dir];
              return (
                <tr key={dir} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-2.5 pr-3 font-medium text-[#0f172a]">
                    {DIR_LABELS[dir]} Lane
                  </td>
                  <td className="py-2.5 px-3">
                    <SignalBadgeText signal={lane.signal} />
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#0f172a]">{lane.vehicleCount}</td>
                  <td className="py-2.5 px-3 text-right font-medium text-[#0f172a]">{lane.queueLength}</td>
                  <td className="py-2.5 px-3 text-right text-slate-600">{lane.approachingCount}</td>
                  <td className="py-2.5 px-3 text-right text-slate-600">{lane.arrivalRatePerMin}</td>
                  <td className="py-2.5 px-3 text-right text-slate-600">{lane.avgWaitTime.toFixed(1)}s</td>
                  <td className="py-2.5 pl-3 text-right">
                    <span className={`font-semibold ${
                      lane.congestionLevel === 'CRITICAL'
                        ? 'text-[#b91c1c]'
                        : lane.congestionLevel === 'HIGH'
                          ? 'text-[#b45309]'
                          : 'text-[#0f172a]'
                    }`}>
                      {lane.congestionPct}% · {lane.congestionLevel.charAt(0) + lane.congestionLevel.slice(1).toLowerCase()}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
});
