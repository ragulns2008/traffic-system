import { memo } from 'react';
import { DIR_LABELS, HOSPITAL_NAMES, JUNCTION_LABELS } from '../simulation/constants';
import type { ActivityEvent, AmbulanceRouteInfo, DriverAlert, EmergencyRouteInfo, JunctionId } from '../simulation/types';
import { SignalBadgeText } from './SignalIndicator';

const CATEGORY_COLOR: Record<ActivityEvent['category'], string> = {
  EMERGENCY: 'text-[#b91c1c]',
  ADAPTIVE: 'text-[#15803d]',
  COORDINATION: 'text-[#1d4ed8]',
  DRIVER: 'text-[#b45309]',
  SYSTEM: 'text-slate-600',
};

function formatSimTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const AmbulanceStatusCard = memo(function AmbulanceStatusCard({
  ambulance,
  parkedAmbulance,
  fireEngine,
  onDispatch,
  onDispatchFire,
  onFollowCamera,
  onFollowFireCamera,
  onViewParkedHospital,
}: {
  ambulance: AmbulanceRouteInfo | null;
  parkedAmbulance?: EmergencyRouteInfo | null;
  fireEngine?: AmbulanceRouteInfo | null;
  onDispatch: () => void;
  onDispatchFire?: () => void;
  onFollowCamera: () => void;
  onFollowFireCamera?: () => void;
  onViewParkedHospital?: (jId: JunctionId) => void;
}) {
  const anyActive = Boolean(ambulance || fireEngine);
  return (
    <div
      className={`rounded-xl p-4 border bg-white ${
        ambulance ? 'border-[#dc2626]' : fireEngine ? 'border-[#ea580c]' : 'border-slate-200'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs text-slate-500">Emergency preemption</div>
          <h3 className="text-sm font-semibold text-[#0f172a] mt-0.5">
            {ambulance && fireEngine
              ? 'Dual Priority Active'
              : ambulance
                ? `Ambulance · ${ambulance.vehicleId}`
                : fireEngine
                  ? `Fire Engine · ${fireEngine.vehicleId}`
                  : 'Standby · All lanes adaptive'}
          </h3>
        </div>
        <span
          className={`text-xs font-semibold whitespace-nowrap ${
            ambulance ? 'text-[#b91c1c]' : fireEngine ? 'text-[#c2410c]' : 'text-[#15803d]'
          }`}
        >
          {anyActive ? 'Active' : 'Clear'}
        </span>
      </div>

      <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5 text-xs tabular-nums">
        {/* Ambulance block */}
        {ambulance ? (
          <div className="rounded-lg bg-red-50/70 border border-red-100 p-2.5 space-y-1">
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-[#b91c1c]">Ambulance · {ambulance.vehicleId}</span>
              <span className="text-[#b91c1c]">{ambulance.estimatedClearSec.toFixed(1)}s ETA</span>
            </div>
            <div className="text-[11px] text-slate-700 truncate">
              {ambulance.route.map((id) => JUNCTION_LABELS[id]).join(' → ')}
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span>
                {ambulance.state === 'ENTERING_HOSPITAL'
                  ? 'Entering hospital gate'
                  : `Next: ${ambulance.nextJunction ? JUNCTION_LABELS[ambulance.nextJunction] : 'Hospital Bay'}`}
              </span>
              <button
                type="button"
                onClick={onFollowCamera}
                className="font-semibold text-[#b91c1c] hover:underline cursor-pointer"
              >
                Track in 3D
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {parkedAmbulance && parkedAmbulance.parkedAtHospital && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#15803d]">
                    Parked · {parkedAmbulance.vehicleId}
                  </span>
                  <span className="text-[10px] font-semibold text-[#15803d]">In Bay</span>
                </div>
                <div className="text-[11px] text-slate-700 truncate">
                  {HOSPITAL_NAMES[parkedAmbulance.parkedAtHospital] ??
                    JUNCTION_LABELS[parkedAmbulance.parkedAtHospital]}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span>Adaptive signals restored</span>
                  {onViewParkedHospital && (
                    <button
                      type="button"
                      onClick={() => onViewParkedHospital(parkedAmbulance.parkedAtHospital!)}
                      className="font-semibold text-[#15803d] hover:underline cursor-pointer"
                    >
                      View Bay
                    </button>
                  )}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onDispatch}
              className="w-full px-3 py-2 text-xs font-medium text-[#0f172a] bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              {parkedAmbulance ? 'Dispatch Another Ambulance' : 'Dispatch Emergency Ambulance'}
            </button>
          </div>
        )}

        {/* Fire Engine block */}
        {fireEngine ? (
          <div className="rounded-lg bg-orange-50/80 border border-orange-100 p-2.5 space-y-1">
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-[#c2410c]">Fire Engine · {fireEngine.vehicleId}</span>
              <span className="text-[#c2410c]">{fireEngine.estimatedClearSec.toFixed(1)}s ETA</span>
            </div>
            <div className="text-[11px] text-slate-700 truncate">
              {fireEngine.route.map((id) => JUNCTION_LABELS[id]).join(' → ')}
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span>
                {fireEngine.state === 'DEPARTING_STATION'
                  ? 'Departing J8 Fire Station'
                  : fireEngine.state === 'ENTERING_STATION'
                    ? 'Entering J8 Return Bay'
                    : fireEngine.state === 'RETURNING'
                      ? `Returning to J8 · Next: ${fireEngine.nextJunction ? JUNCTION_LABELS[fireEngine.nextJunction] : 'Return Bay'}`
                      : `Next: ${fireEngine.nextJunction ? JUNCTION_LABELS[fireEngine.nextJunction] : 'Returning to J8'}`}
              </span>
              {onFollowFireCamera && (
                <button
                  type="button"
                  onClick={onFollowFireCamera}
                  className="font-semibold text-[#c2410c] hover:underline cursor-pointer"
                >
                  Track in 3D
                </button>
              )}
            </div>
          </div>
        ) : onDispatchFire ? (
          <button
            type="button"
            onClick={onDispatchFire}
            className="w-full px-3 py-2 text-xs font-medium text-[#c2410c] bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg transition-colors cursor-pointer"
          >
            Dispatch Fire Engine (J8 Bay)
          </button>
        ) : null}
      </div>
    </div>
  );
});

export const DriverAlertsCard = memo(function DriverAlertsCard({
  alerts,
  selectedJunction,
  onTriggerAlert,
}: {
  alerts: DriverAlert[];
  selectedJunction: JunctionId;
  onTriggerAlert: (id: JunctionId) => void;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-[#0f172a]">Driver Approach Alerts</h3>
          <p className="text-xs text-slate-500">Simulated vehicle sensor detections</p>
        </div>
        <button
          type="button"
          onClick={() => onTriggerAlert(selectedJunction)}
          className="px-2.5 py-1.5 text-xs font-medium text-[#0f172a] bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Notify {JUNCTION_LABELS[selectedJunction]}
        </button>
      </div>

      {alerts.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
          No approaching driver alerts yet. Simulated sensors fire automatically or when triggered.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto pr-1">
          {alerts.slice(0, 6).map((alert) => (
            <div key={alert.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0f172a] truncate">
                  {alert.message}
                </span>
                <SignalBadgeText signal={alert.currentSignal} />
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                <span>
                  {alert.vehicleId} · {DIR_LABELS[alert.approachDir]} · Est. wait {alert.expectedWaitSec.toFixed(0)}s
                </span>
                <span className={alert.status === 'PASSED' ? 'text-[#15803d] font-medium' : 'text-[#b45309] font-medium'}>
                  {alert.status === 'PASSED' ? 'Cleared' : 'Approaching'}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600">{alert.controllerAction}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

export const ActivityFeedCard = memo(function ActivityFeedCard({ events, maxItems = 10 }: { events: ActivityEvent[]; maxItems?: number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-[#0f172a]">Live Activity Feed</h3>
          <p className="text-xs text-slate-500">Real-time controller decisions and events</p>
        </div>
        <span className="text-xs text-slate-500 tabular-nums">{events.length} logged</span>
      </div>

      {events.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">Waiting for simulation events…</p>
      ) : (
        <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto pr-1">
          {events.slice(0, maxItems).map((ev) => (
            <div key={ev.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                <span>
                  <span className={`font-semibold ${CATEGORY_COLOR[ev.category]}`}>
                    {ev.category.charAt(0) + ev.category.slice(1).toLowerCase()}
                  </span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>{ev.junctionId === 'NETWORK' ? 'NETWORK' : JUNCTION_LABELS[ev.junctionId]}</span>
                </span>
                <span>{formatSimTime(ev.time)}</span>
              </div>
              <div className="text-xs font-medium text-[#0f172a] mt-0.5">{ev.title}</div>
              <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">{ev.detail}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
