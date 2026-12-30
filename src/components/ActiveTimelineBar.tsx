import { memo } from 'react';
import { Activity, Clock } from 'lucide-react';
import { JUNCTION_LABELS } from '../simulation/constants';
import type {
  ActiveTimelineEvent,
  ScheduledTimelineAction,
  SharedNetworkState,
  TimelineCategory,
} from '../simulation/types';

interface ActiveTimelineBarProps {
  simTime: number;
  running: boolean;
  speedMultiplier: number;
  events: ActiveTimelineEvent[];
  upcoming: ScheduledTimelineAction[];
  sharedNetwork: SharedNetworkState | null;
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const CATEGORY_COLOR: Record<TimelineCategory, string> = {
  EMERGENCY: 'text-[#b91c1c]',
  BLOCKAGE: 'text-[#b45309]',
  CONGESTION: 'text-[#b45309]',
  COORDINATION: 'text-[#1d4ed8]',
  SIGNAL: 'text-[#15803d]',
  ANALYSIS: 'text-[#0f172a]',
  DRIVER: 'text-amber-700',
  SYSTEM: 'text-slate-600',
};

const CATEGORY_DOT: Record<TimelineCategory, string> = {
  EMERGENCY: 'bg-[#dc2626]',
  BLOCKAGE: 'bg-[#d97706]',
  CONGESTION: 'bg-[#d97706]',
  COORDINATION: 'bg-[#2563eb]',
  SIGNAL: 'bg-[#16a34a]',
  ANALYSIS: 'bg-[#0f172a]',
  DRIVER: 'bg-amber-500',
  SYSTEM: 'bg-slate-400',
};

export const ActiveTimelineBar = memo(function ActiveTimelineBar({
  simTime,
  running,
  speedMultiplier,
  events,
  upcoming,
  sharedNetwork,
}: ActiveTimelineBarProps) {
  const latestEvents = events.slice(0, 3);
  const nextActions = upcoming.slice(0, 2);
  const activeBlockCount = sharedNetwork?.activeBlockages.length ?? 0;
  const spillbackCount = sharedNetwork?.spillbackLinks.length ?? 0;

  return (
    <section
      aria-label="Active simulation timeline"
      className="bg-white border border-slate-200 rounded-xl px-4 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100">
        <div className="flex items-center gap-2 text-xs">
          <Activity className="w-3.5 h-3.5 text-[#0f172a] shrink-0" />
          <span className="font-semibold text-[#0f172a]">Active Timeline</span>
          <span className="text-slate-300" aria-hidden="true">|</span>
          <span className="font-[var(--font-mono)] font-medium text-[#0f172a] tabular-nums">
            {formatClock(simTime)}
          </span>
          <span className={`font-medium ${running ? 'text-[#15803d]' : 'text-slate-500'}`}>
            {running ? `${speedMultiplier}x live` : 'Paused'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 tabular-nums">
          <span>
            Blocked lanes:{' '}
            <strong className={activeBlockCount > 0 ? 'text-[#b45309]' : 'text-[#0f172a]'}>
              {activeBlockCount}
            </strong>
          </span>
          <span>
            Spillback links:{' '}
            <strong className={spillbackCount > 0 ? 'text-[#b91c1c]' : 'text-[#0f172a]'}>
              {spillbackCount}
            </strong>
          </span>
          {sharedNetwork?.ambulanceBroadcast?.flushJunction && (
            <span className="text-[#b91c1c] font-semibold">
              Amb. flushing {JUNCTION_LABELS[sharedNetwork.ambulanceBroadcast.flushJunction]}
            </span>
          )}
          {sharedNetwork?.fireEngineBroadcast?.flushJunction && (
            <span className="text-[#c2410c] font-semibold">
              Fire flushing {JUNCTION_LABELS[sharedNetwork.fireEngineBroadcast.flushJunction]}
            </span>
          )}
        </div>
      </div>

      <div className="mt-2 grid grid-cols-1 lg:grid-cols-12 gap-3 text-[11px]">
        {/* Recently executed real simulation events */}
        <div className="lg:col-span-7 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
          <span className="text-slate-400 font-medium uppercase tracking-wider text-[10px] shrink-0">
            Executed
          </span>
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2 min-w-0">
            {latestEvents.length === 0 ? (
              <span className="text-slate-500">Waiting for simulation events…</span>
            ) : (
              latestEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="min-w-0 flex items-start gap-1.5 border-l-2 border-slate-100 pl-2"
                  title={`${ev.title} — ${ev.detail}`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full mt-1 shrink-0 ${CATEGORY_DOT[ev.category]}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 tabular-nums">
                      <span className="font-[var(--font-mono)] text-slate-500">{formatClock(ev.time)}</span>
                      <span className={`font-semibold truncate ${CATEGORY_COLOR[ev.category]}`}>
                        {ev.junctionId === 'NETWORK' ? 'Network' : JUNCTION_LABELS[ev.junctionId]}
                      </span>
                    </div>
                    <div className="text-[#0f172a] font-medium truncate">{ev.title}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Real upcoming scheduled actions tied strictly to simTime */}
        <div className="lg:col-span-5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0 lg:border-l lg:border-slate-100 lg:pl-3">
          <span className="text-slate-400 font-medium uppercase tracking-wider text-[10px] shrink-0 inline-flex items-center gap-1">
            <Clock className="w-3 h-3" />
            Next
          </span>
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
            {nextActions.map((act) => {
              const inSec = Math.max(0, act.executeAt - simTime);
              return (
                <div
                  key={act.id}
                  className="min-w-0 bg-slate-50 rounded-md px-2 py-1 border border-slate-100"
                  title={act.detail}
                >
                  <div className="flex items-center justify-between gap-1 tabular-nums">
                    <span className={`font-semibold truncate ${
                      act.category === 'EMERGENCY'
                        ? 'text-[#b91c1c]'
                        : act.category === 'COORDINATION'
                          ? 'text-[#1d4ed8]'
                          : 'text-[#15803d]'
                    }`}>
                      {act.category === 'EMERGENCY'
                        ? 'Priority'
                        : act.category === 'COORDINATION'
                          ? 'Sync'
                          : 'Signal'}
                    </span>
                    <span className="font-[var(--font-mono)] text-slate-600 shrink-0">
                      in {inSec.toFixed(1)}s
                    </span>
                  </div>
                  <div className="text-[#0f172a] font-medium truncate">{act.title}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
});
