import { memo } from 'react';
import { FIRE_STATION_JUNCTION, HOSPITAL_JUNCTIONS, JUNCTION_IDS, JUNCTION_LABELS } from '../simulation/constants';
import type { EmergencyRouteInfo, JunctionId, JunctionState } from '../simulation/types';
import { signalFillColor } from './SignalIndicator';

interface NetworkOverviewSvgProps {
  junctions: Record<JunctionId, JunctionState>;
  ambulance: EmergencyRouteInfo | null;
  fireEngine: EmergencyRouteInfo | null;
  selectedJunction: JunctionId;
  onSelectJunction: (id: JunctionId) => void;
}

const NODE_POS: Record<JunctionId, { x: number; y: number }> = {
  J1: { x: 58, y: 82 },
  J2: { x: 146, y: 82 },
  J3: { x: 234, y: 82 },
  J4: { x: 322, y: 82 },
  J5: { x: 58, y: 174 },
  J6: { x: 146, y: 174 },
  J7: { x: 234, y: 174 },
  J8: { x: 322, y: 174 },
};

const NETWORK_EDGES: Array<[JunctionId, JunctionId]> = [
  ['J1', 'J2'], ['J2', 'J3'], ['J3', 'J4'],
  ['J5', 'J6'], ['J6', 'J7'], ['J7', 'J8'],
  ['J1', 'J5'], ['J2', 'J6'], ['J3', 'J7'], ['J4', 'J8'],
];

export const NetworkOverviewSvg = memo(function NetworkOverviewSvg({
  junctions,
  ambulance,
  fireEngine,
  selectedJunction,
  onSelectJunction,
}: NetworkOverviewSvgProps) {
  const pos = NODE_POS;
  const edges = NETWORK_EDGES;

  const hasEdge = (route: EmergencyRouteInfo | null, a: JunctionId, b: JunctionId) => {
    if (!route) return false;
    const r = route.route;
    for (let i = 0; i < r.length - 1; i++) {
      if ((r[i] === a && r[i + 1] === b) || (r[i] === b && r[i + 1] === a)) {
        return true;
      }
    }
    return false;
  };

  const segStroke = (a: JunctionId, b: JunctionId) => {
    if (hasEdge(ambulance, a, b)) return '#dc2626';
    if (hasEdge(fireEngine, a, b)) return '#f97316';
    return '#cbd5e1';
  };
  const segWidth = (a: JunctionId, b: JunctionId) =>
    hasEdge(ambulance, a, b) || hasEdge(fireEngine, a, b) ? 13 : 10;

  const hasEmergency = Boolean(ambulance || fireEngine);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <div className="mb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#0f172a]">Network Overview</h3>
            <p className="text-xs text-slate-500">Live 4×2 corridor status across 8 junctions</p>
          </div>
          {!hasEmergency && <span className="text-xs text-slate-500 whitespace-nowrap">Synced</span>}
        </div>
        {ambulance && (
          <div className="mt-1.5 text-[11px] font-medium text-[#b91c1c] truncate">
            Ambulance: {ambulance.route.map((id) => JUNCTION_LABELS[id]).join(' → ')}
          </div>
        )}
        {fireEngine && (
          <div className="mt-0.5 text-[11px] font-medium text-[#c2410c] truncate">
            Fire Engine: {fireEngine.route.map((id) => JUNCTION_LABELS[id]).join(' → ')}
          </div>
        )}
      </div>

      <svg
        viewBox="0 0 380 256"
        className="w-full h-auto rounded-lg bg-[#f8fafc] border border-slate-100"
        aria-label="Live eight-junction network diagram"
      >
        {/* Outer road stubs */}
        {[82, 174].map((y) => (
          <line key={`stub-h-${y}`} x1="14" y1={y} x2="366" y2={y} stroke="#cbd5e1" strokeWidth="10" strokeLinecap="round" />
        ))}
        {[58, 146, 234, 322].map((x) => (
          <line key={`stub-v-${x}`} x1={x} y1="18" x2={x} y2="238" stroke="#cbd5e1" strokeWidth="10" strokeLinecap="round" />
        ))}

        {/* Inter-junction highlighted segments */}
        {edges.map(([a, b]) => (
          <line
            key={`${a}-${b}`}
            x1={pos[a].x}
            y1={pos[a].y}
            x2={pos[b].x}
            y2={pos[b].y}
            stroke={segStroke(a, b)}
            strokeWidth={segWidth(a, b)}
            strokeLinecap="round"
          />
        ))}

        {/* Center dashed road centerlines */}
        {[82, 174].map((y) => (
          <line key={`h-${y}`} x1="14" y1={y} x2="366" y2={y} stroke="#ffffff" strokeWidth="1" strokeDasharray="5 5" opacity="0.7" />
        ))}
        {[58, 146, 234, 322].map((x) => (
          <line key={`v-${x}`} x1={x} y1="18" x2={x} y2="238" stroke="#ffffff" strokeWidth="1" strokeDasharray="5 5" opacity="0.7" />
        ))}

        {/* Landscaped parks (Center & East interior blocks) */}
        <circle cx="190" cy="128" r="18" fill="#bbf7d0" stroke="#86efac" strokeWidth="1.2" />
        <text x="190" y="126" textAnchor="middle" fontSize="6.6" fontWeight="600" fill="#166534">Central</text>
        <text x="190" y="134.5" textAnchor="middle" fontSize="6.6" fill="#15803d">Park</text>

        <circle cx="278" cy="128" r="18" fill="#bbf7d0" stroke="#86efac" strokeWidth="1.2" />
        <text x="278" y="126" textAnchor="middle" fontSize="6.6" fontWeight="600" fill="#166534">East</text>
        <text x="278" y="134.5" textAnchor="middle" fontSize="6.6" fill="#15803d">Park</text>

        {/* 4 Hospital campus blocks matching exact 3D placement (J1, J3, J5, J7) */}
        <rect x="81" y="96" width="42" height="32" rx="5" fill="#fee2e2" stroke="#fca5a5" strokeWidth="1" />
        <text x="102" y="110" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#b91c1c">H</text>
        <text x="102" y="120.5" textAnchor="middle" fontSize="6.2" fontWeight="600" fill="#991b1b">J1 Hosp</text>

        <rect x="169" y="28" width="42" height="32" rx="5" fill="#fee2e2" stroke="#fca5a5" strokeWidth="1" />
        <text x="190" y="42" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#b91c1c">H</text>
        <text x="190" y="52.5" textAnchor="middle" fontSize="6.2" fontWeight="600" fill="#991b1b">J3 Hosp</text>

        <rect x="81" y="196" width="42" height="32" rx="5" fill="#fee2e2" stroke="#fca5a5" strokeWidth="1" />
        <text x="102" y="210" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#b91c1c">H</text>
        <text x="102" y="220.5" textAnchor="middle" fontSize="6.2" fontWeight="600" fill="#991b1b">J5 Hosp</text>

        <rect x="169" y="196" width="42" height="32" rx="5" fill="#fee2e2" stroke="#fca5a5" strokeWidth="1" />
        <text x="190" y="210" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#b91c1c">H</text>
        <text x="190" y="220.5" textAnchor="middle" fontSize="6.2" fontWeight="600" fill="#991b1b">J7 Hosp</text>

        {/* J8 Central Fire Station HQ block */}
        <rect x="257" y="196" width="42" height="32" rx="5" fill="#ffedd5" stroke="#fdba74" strokeWidth="1" />
        <text x="278" y="210" textAnchor="middle" fontSize="8" fontWeight="700" fill="#c2410c">FS</text>
        <text x="278" y="220.5" textAnchor="middle" fontSize="6.2" fontWeight="600" fill="#9a3412">J8 Fire</text>

        {/* 8 interactive junction nodes */}
        {JUNCTION_IDS.map((id) => {
          const j = junctions[id];
          const p = pos[id];
          const isSelected = selectedJunction === id;
          const isHospital = HOSPITAL_JUNCTIONS.includes(id);
          const isFireStation = id === FIRE_STATION_JUNCTION;
          const nsColor = signalFillColor(j.lanes.N.signal);
          const ewColor = signalFillColor(j.lanes.E.signal);

          return (
            <g
              key={id}
              transform={`translate(${p.x}, ${p.y})`}
              onClick={() => onSelectJunction(id)}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              aria-label={`Select ${JUNCTION_LABELS[id]}${isHospital ? ' (Hospital)' : isFireStation ? ' (Fire Station)' : ''}, ${j.congestionPct}% congestion`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectJunction(id);
                }
              }}
            >
              <circle
                r="17"
                fill="#ffffff"
                stroke={j.emergencyOverride ? '#dc2626' : isSelected ? '#0f172a' : '#94a3b8'}
                strokeWidth={isSelected || j.emergencyOverride ? 2.5 : 1.5}
              />
              {/* N/S signal ticks */}
              <rect x="-4" y="-15" width="8" height="2.8" rx="1.4" fill={nsColor} />
              <rect x="-4" y="12.2" width="8" height="2.8" rx="1.4" fill={nsColor} />
              {/* E/W signal ticks */}
              <rect x="-15" y="-4" width="2.8" height="8" rx="1.4" fill={ewColor} />
              <rect x="12.2" y="-4" width="2.8" height="8" rx="1.4" fill={ewColor} />
              <text y="-1" textAnchor="middle" fontSize="8.8" fontWeight="700" fill="#0f172a">
                {id}
              </text>
              <text y="8" textAnchor="middle" fontSize="7.2" fontWeight="500" fill="#475569">
                {j.congestionPct}%
              </text>
              {isHospital && (
                <g transform="translate(14, -14)">
                  <circle r="5.8" fill="#dc2626" stroke="#ffffff" strokeWidth="1" />
                  <text y="2.4" textAnchor="middle" fontSize="6.8" fontWeight="800" fill="#ffffff">
                    H
                  </text>
                </g>
              )}
              {isFireStation && (
                <g transform="translate(14, -14)">
                  <circle r="6.2" fill="#ea580c" stroke="#ffffff" strokeWidth="1" />
                  <text y="2.3" textAnchor="middle" fontSize="5.6" fontWeight="800" fill="#ffffff">
                    FS
                  </text>
                </g>
              )}
              <text
                y="26"
                textAnchor="middle"
                fontSize="6.2"
                fontWeight="700"
                fill={isSelected ? '#0f172a' : '#334155'}
              >
                {JUNCTION_LABELS[id]}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>Click a junction node to inspect</span>
        <span className="inline-flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#16a34a]" aria-hidden="true" /> Green
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#dc2626]" aria-hidden="true" /> Ambulance
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#f97316]" aria-hidden="true" /> Fire
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-3 rounded-full bg-[#dc2626] text-white text-[7.5px] font-bold inline-flex items-center justify-center" aria-hidden="true">H</span> Hospital
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3.5 h-3 rounded-full bg-[#ea580c] text-white text-[7px] font-bold inline-flex items-center justify-center" aria-hidden="true">FS</span> Station
          </span>
        </span>
      </div>
    </div>
  );
});
