import { memo, useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { JUNCTION_IDS, JUNCTION_LABELS } from '../simulation/constants';
import type { SimulationSnapshot } from '../simulation/types';
import { phaseLabel } from './SignalIndicator';

function formatSimTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export interface AnalyticsViewProps {
  junctions: SimulationSnapshot['junctions'];
  vehicleCountsByType: SimulationSnapshot['vehicleCountsByType'];
  totalVehicles: number;
  densityHistory: SimulationSnapshot['densityHistory'];
  phaseHistory: SimulationSnapshot['phaseHistory'];
  emergencyHistory: SimulationSnapshot['emergencyHistory'];
}

export const AnalyticsView = memo(function AnalyticsView({
  junctions,
  vehicleCountsByType,
  totalVehicles,
  densityHistory,
  phaseHistory,
  emergencyHistory,
}: AnalyticsViewProps) {
  const junctionLoadSignature = JUNCTION_IDS.map((id) => {
    const j = junctions[id];
    return `${j.totalVehicles}:${j.totalQueued}:${j.congestionPct}:${j.avgWaitTime}`;
  }).join('|');

  const junctionBarData = useMemo(
    () =>
      JUNCTION_IDS.map((id) => {
        const j = junctions[id];
        return {
          name: JUNCTION_LABELS[id],
          congestion: j.congestionPct,
          queued: j.totalQueued,
          vehicles: j.totalVehicles,
          avgWait: j.avgWaitTime,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [junctionLoadSignature]
  );

  const vehicleMixData = useMemo(
    () => [
      { name: 'Cars', count: vehicleCountsByType.car },
      { name: 'SUVs', count: vehicleCountsByType.suv },
      { name: 'Motorcycles', count: vehicleCountsByType.motorcycle },
      { name: 'Scooters', count: vehicleCountsByType.scooter },
      { name: 'Auto Rickshaws', count: vehicleCountsByType.auto_rickshaw },
      { name: 'Vans', count: vehicleCountsByType.van },
      { name: 'Mini Buses', count: vehicleCountsByType.mini_bus },
      { name: 'City Buses', count: vehicleCountsByType.city_bus },
      { name: 'Buses', count: vehicleCountsByType.bus },
      { name: 'Lorries', count: vehicleCountsByType.lorry },
      { name: 'Ambulance', count: vehicleCountsByType.ambulance },
      { name: 'Fire Engines', count: vehicleCountsByType.fire_engine },
    ],
    [vehicleCountsByType]
  );

  return (
    <div className="space-y-6">
      {/* Row 1: Traffic Density & Congestion Over Time */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="min-w-0 bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-[#0f172a]">Network Congestion Over Time</h3>
            <p className="text-xs text-slate-500">Live percentage across all eight connected junctions</p>
          </div>
          <div className="h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              <AreaChart data={densityHistory} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" unit="%" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area
                  type="monotone"
                  dataKey="networkCongestion"
                  name="Network Avg"
                  stroke="#0f172a"
                  fill="#0f172a"
                  fillOpacity={0.08}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="J1"
                  name={JUNCTION_LABELS.J1}
                  stroke="#16a34a"
                  fill="none"
                  strokeWidth={1.6}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="J3"
                  name={JUNCTION_LABELS.J3}
                  stroke="#d97706"
                  fill="none"
                  strokeWidth={1.6}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="J5"
                  name={JUNCTION_LABELS.J5}
                  stroke="#2563eb"
                  fill="none"
                  strokeWidth={1.6}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="J7"
                  name={JUNCTION_LABELS.J7}
                  stroke="#dc2626"
                  fill="none"
                  strokeWidth={1.6}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="min-w-0 bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-[#0f172a]">Junction Load Comparison</h3>
            <p className="text-xs text-slate-500">Active vehicles, queued vehicles, and congestion percentage</p>
          </div>
          <div className="h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              <BarChart data={junctionBarData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" interval={0} angle={-24} textAnchor="end" height={54} tick={{ fontSize: 8.5, fill: '#64748b' }} stroke="#cbd5e1" />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="vehicles" name="Total Vehicles" fill="#0f172a" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="queued" name="Queued" fill="#d97706" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 2: Average Wait Time Trend & Active Fleet Mix */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="min-w-0 lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-[#0f172a]">Average Wait Time & Total Volume</h3>
            <p className="text-xs text-slate-500">Real-time response to adaptive signal timing adjustments</p>
          </div>
          <div className="h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              <LineChart data={densityHistory} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line
                  type="monotone"
                  dataKey="avgWaitTime"
                  name="Avg Wait (s)"
                  stroke="#dc2626"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="totalVehicles"
                  name="Active Vehicles"
                  stroke="#16a34a"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-[#0f172a]">Active Fleet Mix</h3>
            <p className="text-xs text-slate-500">Live vehicles on road by class</p>
          </div>
          <div className="divide-y divide-slate-100 tabular-nums max-h-56 overflow-y-auto pr-1">
            {vehicleMixData.map((item) => {
              const pct = totalVehicles > 0
                ? Math.round((item.count / totalVehicles) * 100)
                : 0;
              return (
                <div key={item.name} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#0f172a] w-28 shrink-0 truncate">{item.name}</span>
                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full w-full rounded-full origin-left"
                      style={{
                        transform: `scaleX(${Math.max(0, Math.min(1, pct / 100))})`,
                        backgroundColor:
                          item.name === 'Ambulance'
                            ? '#dc2626'
                            : item.name === 'Fire Engines'
                              ? '#ea580c'
                              : '#0f172a',
                      }}
                    />
                  </div>
                  <span className="text-xs font-semibold text-[#0f172a] w-14 text-right shrink-0">
                    {item.count} · {pct}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Row 3: Signal Phase History & Emergency Event History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#0f172a]">Signal Phase History</h3>
              <p className="text-xs text-slate-500">Adaptive & safety clearance transitions</p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">{phaseHistory.length} recorded</span>
          </div>
          {phaseHistory.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">Phase transitions will appear here as signals cycle.</p>
          ) : (
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-200 text-slate-500 font-medium">
                    <th className="py-2 pr-2">Time</th>
                    <th className="py-2 px-2">Junction</th>
                    <th className="py-2 px-2">New Phase</th>
                    <th className="py-2 px-2 text-right">Duration</th>
                    <th className="py-2 pl-2">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {phaseHistory.slice(0, 14).map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-2 text-slate-500">{formatSimTime(p.time)}</td>
                      <td className="py-2 px-2 font-semibold text-[#0f172a] whitespace-nowrap">{JUNCTION_LABELS[p.junctionId]}</td>
                      <td className={`py-2 px-2 font-medium whitespace-nowrap ${p.isEmergency ? 'text-[#b91c1c]' : 'text-[#0f172a]'}`}>
                        {phaseLabel(p.toPhase)}
                      </td>
                      <td className="py-2 px-2 text-right text-slate-700">{p.durationSec.toFixed(1)}s</td>
                      <td className="py-2 pl-2 text-slate-600 max-w-[210px] truncate">{p.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#0f172a]">Emergency Event History</h3>
              <p className="text-xs text-slate-500">Ambulance and Fire Engine priority dispatches and clearance logs</p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">{emergencyHistory.length} dispatches</span>
          </div>
          {emergencyHistory.length === 0 ? (
            <div className="py-8 text-center border border-dashed border-slate-200 rounded-lg">
              <p className="text-xs text-slate-500">No emergency vehicle events recorded yet.</p>
              <p className="text-xs text-slate-400 mt-1">Click &ldquo;Trigger Ambulance&rdquo; or &ldquo;Trigger Fire Engine&rdquo; in the top bar.</p>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-200 text-slate-500 font-medium">
                    <th className="py-2 pr-2">Vehicle</th>
                    <th className="py-2 px-2">Route</th>
                    <th className="py-2 px-2">Status</th>
                    <th className="py-2 px-2 text-right">Duration</th>
                    <th className="py-2 pl-2">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {emergencyHistory.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2 pr-2 font-semibold text-[#0f172a] whitespace-nowrap">
                        {e.vehicleId}
                        <span className={`block text-[10px] font-medium ${e.kind === 'FIRE_ENGINE' ? 'text-[#c2410c]' : 'text-[#b91c1c]'}`}>
                          {e.kind === 'FIRE_ENGINE' ? 'Fire Engine' : 'Ambulance'}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-slate-700 whitespace-nowrap">
                        {e.route.map((id) => JUNCTION_LABELS[id]).join(' → ')}
                      </td>
                      <td className={`py-2 px-2 font-semibold ${e.status === 'ACTIVE' ? (e.kind === 'FIRE_ENGINE' ? 'text-[#c2410c]' : 'text-[#b91c1c]') : 'text-[#15803d]'}`}>
                        {e.status === 'ACTIVE' ? 'Active' : 'Cleared'}
                      </td>
                      <td className="py-2 px-2 text-right text-slate-700">
                        {e.status === 'ACTIVE' ? 'In progress' : `${e.durationSec.toFixed(1)}s`}
                      </td>
                      <td className="py-2 pl-2 text-slate-600 max-w-[200px] truncate">{e.impactNote}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
