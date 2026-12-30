import { memo } from 'react';
import type { SignalLight, SignalPhase } from '../simulation/types';

export function signalTextColor(signal: SignalLight): string {
  switch (signal) {
    case 'GREEN':
      return 'text-[#15803d]';
    case 'YELLOW':
      return 'text-[#b45309]';
    case 'RED':
      return 'text-[#b91c1c]';
  }
}

export function signalFillColor(signal: SignalLight): string {
  switch (signal) {
    case 'GREEN':
      return '#16a34a';
    case 'YELLOW':
      return '#d97706';
    case 'RED':
      return '#dc2626';
  }
}

export const SignalBadgeText = memo(function SignalBadgeText({ signal }: { signal: SignalLight }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums whitespace-nowrap ${signalTextColor(signal)}`}>
      <span
        className="inline-block w-2 h-2 rounded-full shrink-0"
        style={{ backgroundColor: signalFillColor(signal) }}
        aria-hidden="true"
      />
      {signal}
    </span>
  );
});

export function phaseLabel(phase: SignalPhase): string {
  switch (phase) {
    case 'NS_GREEN':
      return 'North-South Green';
    case 'NS_YELLOW':
      return 'North-South Clearance';
    case 'ALL_RED_TO_EW':
      return 'All-Red Safety Interval';
    case 'EW_GREEN':
      return 'East-West Green';
    case 'EW_YELLOW':
      return 'East-West Clearance';
    case 'ALL_RED_TO_NS':
      return 'All-Red Safety Interval';
  }
}

export const TrafficLightMini = memo(function TrafficLightMini({
  north,
  south,
  east,
  west,
  size = 56,
}: {
  north: SignalLight;
  south: SignalLight;
  east: SignalLight;
  west: SignalLight;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className="shrink-0"
      aria-label={`Signals: North ${north}, South ${south}, East ${east}, West ${west}`}
    >
      {/* Cross asphalt footprint */}
      <rect x="20" y="2" width="24" height="60" rx="2" fill="#e2e8f0" />
      <rect x="2" y="20" width="60" height="24" rx="2" fill="#e2e8f0" />
      {/* Stop bars / signal lamps */}
      <rect x="24" y="13" width="16" height="5" rx="2.5" fill={signalFillColor(north)} />
      <rect x="24" y="46" width="16" height="5" rx="2.5" fill={signalFillColor(south)} />
      <rect x="46" y="24" width="5" height="16" rx="2.5" fill={signalFillColor(east)} />
      <rect x="13" y="24" width="5" height="16" rx="2.5" fill={signalFillColor(west)} />
      {/* Permitted movement arrows */}
      {north === 'GREEN' && south === 'GREEN' && (
        <g stroke="#15803d" strokeWidth="2.2" strokeLinecap="round" fill="none">
          <line x1="28" y1="22" x2="28" y2="42" />
          <polyline points="25,39 28,42 31,39" />
          <line x1="36" y1="42" x2="36" y2="22" />
          <polyline points="33,25 36,22 39,25" />
        </g>
      )}
      {east === 'GREEN' && west === 'GREEN' && (
        <g stroke="#15803d" strokeWidth="2.2" strokeLinecap="round" fill="none">
          <line x1="22" y1="36" x2="42" y2="36" />
          <polyline points="39,33 42,36 39,39" />
          <line x1="42" y1="28" x2="22" y2="28" />
          <polyline points="25,25 22,28 25,31" />
        </g>
      )}
    </svg>
  );
});
