import { memo, useState } from 'react';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import type { PerfStats, QualityMode, QualityTier } from '../scene/qualityManager';

interface PerfMonitorProps {
  stats: PerfStats | null;
  qualityMode: QualityMode;
  onChangeQualityMode: (mode: QualityMode) => void;
}

const MODE_OPTIONS: Array<{ value: QualityMode; label: string }> = [
  { value: 'AUTO', label: 'AUTO' },
  { value: 'HIGH', label: 'HIGH' },
  { value: 'BALANCED', label: 'BAL' },
  { value: 'ECO', label: 'ECO' },
];

function getTierColor(tier: QualityTier): string {
  switch (tier) {
    case 'HIGH':
      return 'text-[#15803d]';
    case 'BALANCED':
      return 'text-[#b45309]';
    case 'ECO':
      return 'text-[#1d4ed8]';
  }
}

function getFpsColor(fps: number, idleSkipped: boolean): string {
  if (idleSkipped) return 'text-slate-500';
  if (fps >= 50) return 'text-[#15803d]';
  if (fps >= 30) return 'text-[#b45309]';
  return 'text-[#b91c1c]';
}

function PerfMonitorInner({ stats, qualityMode, onChangeQualityMode }: PerfMonitorProps) {
  const [expanded, setExpanded] = useState(false);

  const fpsLabel = stats ? (stats.idleSkipped ? 'IDLE' : `${stats.fps}`) : '--';
  const tierLabel = stats?.qualityTier ?? 'HIGH';

  return (
    <div
      data-testid="perf-monitor"
      className="absolute top-3 right-3 z-10 flex flex-col items-end pointer-events-auto"
    >
      <button
        type="button"
        data-testid="perf-monitor-toggle"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 bg-white/95 hover:bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-[#0f172a] shadow-sm cursor-pointer"
        aria-expanded={expanded}
        aria-label="Toggle real-time performance monitor"
      >
        <Activity className="w-3.5 h-3.5 text-slate-600 shrink-0" />
        <span className={`font-[var(--font-mono)] tabular-nums font-semibold ${stats ? getFpsColor(stats.fps, stats.idleSkipped) : 'text-slate-500'}`}>
          {stats?.idleSkipped ? 'IDLE' : `${fpsLabel} FPS`}
        </span>
        <span className="text-slate-300" aria-hidden="true">|</span>
        <span className={`font-semibold tracking-tight ${getTierColor(tierLabel)}`}>
          {tierLabel}
        </span>
        {expanded ? (
          <ChevronUp className="w-3 h-3 text-slate-500" />
        ) : (
          <ChevronDown className="w-3 h-3 text-slate-500" />
        )}
      </button>

      {expanded && (
        <div
          data-testid="perf-monitor-panel"
          className="mt-1.5 w-[236px] bg-white/95 border border-slate-200 rounded-lg p-3 shadow-sm text-[11px] text-[#0f172a] space-y-2.5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
            <span className="font-semibold text-[#0f172a]">Performance Monitor</span>
            <span className={`font-semibold ${getTierColor(tierLabel)}`}>{tierLabel}</span>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 font-[var(--font-mono)] tabular-nums">
            <div>
              <div className="text-[10px] font-sans text-slate-500">Frame Time</div>
              <div className="font-semibold text-[#0f172a]">
                {stats ? `${stats.frameTimeMs.toFixed(1)} ms` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">FPS</div>
              <div className={`font-semibold ${stats ? getFpsColor(stats.fps, stats.idleSkipped) : 'text-slate-500'}`}>
                {stats ? (stats.idleSkipped ? 'IDLE' : `${stats.fps}`) : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">Sim Step</div>
              <div className="font-semibold text-[#0f172a]">
                {stats ? `${stats.simTimeMs.toFixed(2)} ms` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">Render</div>
              <div className="font-semibold text-[#0f172a]">
                {stats ? `${stats.renderTimeMs.toFixed(2)} ms` : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">Active Veh</div>
              <div className="font-semibold text-[#0f172a]">
                {stats ? stats.activeVehicles : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">Pooled Veh</div>
              <div className="font-semibold text-[#0f172a]">
                {stats ? stats.pooledVehicles : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">Draw Calls</div>
              <div className="font-semibold text-[#0f172a]">
                {stats ? stats.drawCalls : '--'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">Triangles</div>
              <div className="font-semibold text-[#0f172a]">
                {stats ? stats.triangles.toLocaleString() : '--'}
              </div>
            </div>
            <div className="col-span-2 flex items-center justify-between pt-0.5 border-t border-slate-100">
              <span className="text-[10px] font-sans text-slate-500">JS Heap</span>
              <span className="font-semibold text-[#0f172a]">
                {stats?.memoryMb != null ? `${stats.memoryMb.toFixed(1)} MB` : 'N/A'}
              </span>
            </div>
          </div>

          <div className="pt-1 border-t border-slate-100">
            <div className="text-[10px] text-slate-500 mb-1.5">Graphics Quality</div>
            <div className="grid grid-cols-4 gap-1" role="group" aria-label="Graphics quality mode">
              {MODE_OPTIONS.map((opt) => {
                const active = qualityMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`quality-mode-${opt.value}`}
                    onClick={() => onChangeQualityMode(opt.value)}
                    className={`py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0f172a] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const PerfMonitor = memo(PerfMonitorInner);
