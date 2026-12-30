import type { MutableRefObject } from 'react';
import { HOSPITAL_JUNCTIONS, JUNCTION_IDS } from '../simulation/constants';
import {
  cancelAmbulanceEmergency,
  completeAmbulanceTrip,
  dispatchAmbulanceToHospital,
  getAmbulanceTelemetry,
} from '../simulation/engine';
import type { SimulationState } from '../simulation/types';

type HospitalId = 'J1' | 'J3' | 'J5' | 'J7';

interface BridgeDispatchMsg {
  type: 'dispatch:ambulance';
  tripId: string;
  dispatchId?: string;
  vehicleId?: string;
  appVehicleId?: string;
  hospitalId: HospitalId;
  driverId?: string;
  driverName?: string;
}

interface BridgeCancelMsg {
  type: 'dispatch:cancel';
  tripId?: string;
  reason?: string;
}

interface BridgeCompleteMsg {
  type: 'dispatch:complete';
  tripId?: string;
  reason?: string;
}

type IncomingMessage = BridgeDispatchMsg | BridgeCancelMsg | BridgeCompleteMsg | { type: string };

const VALID_HOSPITALS = new Set<string>(['J1', 'J3', 'J5', 'J7']);
const DEFAULT_PRODUCTION_WS_URL = 'wss://smartflow-ai-1008.ai.studio/ws?role=simulator';
const HEARTBEAT_INTERVAL_MS = 20_000;
const STALE_CONNECTION_MS = 50_000;

function resolveSimulatorWsUrl(): string {
  const configured = (import.meta.env.VITE_SMARTFLOW_WS_URL as string | undefined)?.trim();
  if (configured) {
    return configured.includes('role=')
      ? configured
      : `${configured}${configured.includes('?') ? '&' : '?'}role=simulator`;
  }

  // Keep purely local development pointed at the local Express bridge so automated tests
  // never interfere with the live production simulator.
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws?role=simulator`;
  }

  return DEFAULT_PRODUCTION_WS_URL;
}

function getOrCreateSimulatorId(): string {
  const key = 'smartflow_simulator_client_id';
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const generated = `sim-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return `sim-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/**
 * Automatically connects the live SMARTFLOW AI 3D browser simulation to the backend
 * WebSocket (wss://smartflow-ai-1008.ai.studio/ws?role=simulator in hosted environments)
 * with registration/readiness signaling, keepalive pings, automatic reconnection,
 * and live ambulance dispatch + telemetry streaming.
 */
export function startSimulationBridgeClient(params: {
  simRef: MutableRefObject<SimulationState>;
  onDispatchMutated: (focusAmbulance: boolean) => void;
}): () => void {
  const wsUrl = resolveSimulatorWsUrl();
  const simulatorId = getOrCreateSimulatorId();

  let ws: WebSocket | null = null;
  let disposed = false;
  let authenticated = false;
  let reconnectTimer: number | null = null;
  let telemetryTimer: number | null = null;
  let heartbeatTimer: number | null = null;
  let backoffMs = 1000;
  let lastWasActive = false;
  let lastInboundMs = 0;

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (telemetryTimer !== null) {
      window.clearTimeout(telemetryTimer);
      telemetryTimer = null;
    }
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const sendSafe = (payload: unknown) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const sendRegistration = (ready: boolean) => {
    sendSafe({
      type: 'simulator:register',
      simulatorId,
      ready,
      networkJunctions: JUNCTION_IDS.length,
      hospitals: [...HOSPITAL_JUNCTIONS],
      simRunning: params.simRef.current.running,
    });
  };

  const sendReadiness = (ready: boolean) => {
    sendSafe({
      type: 'simulator:ready',
      simulatorId,
      ready,
      simRunning: params.simRef.current.running,
    });
  };

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const startHeartbeat = () => {
    stopHeartbeat();
    heartbeatTimer = window.setInterval(() => {
      if (disposed || !ws || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastInboundMs > STALE_CONNECTION_MS) {
        try {
          ws.close();
        } catch {
          // ignore close errors during stale socket recycle
        }
        return;
      }
      sendSafe({ type: 'ping', ts: Date.now() });
      sendReadiness(true);
    }, HEARTBEAT_INTERVAL_MS);
  };

  const scheduleTelemetry = () => {
    if (disposed) return;
    if (telemetryTimer !== null) {
      window.clearTimeout(telemetryTimer);
    }
    const isActive = Boolean(params.simRef.current.ambulance);
    const delayMs = isActive ? 200 : 1200;
    telemetryTimer = window.setTimeout(() => {
      if (disposed) return;
      if (ws && ws.readyState === WebSocket.OPEN && authenticated) {
        const telemetry = getAmbulanceTelemetry(params.simRef.current);
        sendSafe({ type: 'telemetry:ambulance', telemetry });
        lastWasActive = telemetry.active;
      }
      scheduleTelemetry();
    }, lastWasActive && !isActive ? 250 : delayMs);
  };

  const scheduleReconnect = (immediate = false) => {
    if (disposed || reconnectTimer !== null) return;
    const wait = immediate ? 300 : backoffMs;
    if (!immediate) {
      backoffMs = Math.min(10_000, Math.round(backoffMs * 1.5));
    }
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, wait);
  };

  const onAuthenticatedReady = () => {
    if (authenticated) return;
    authenticated = true;
    backoffMs = 1000;
    lastInboundMs = Date.now();
    sendRegistration(true);
    sendReadiness(true);
    const telemetry = getAmbulanceTelemetry(params.simRef.current);
    sendSafe({ type: 'telemetry:ambulance', telemetry });
    startHeartbeat();
    scheduleTelemetry();
  };

  const connect = () => {
    if (disposed) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    authenticated = false;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      scheduleReconnect();
      return;
    }

    const socket = ws;

    socket.addEventListener('open', () => {
      if (socket !== ws || disposed) return;
      lastInboundMs = Date.now();
    });

    socket.addEventListener('message', (evt) => {
      if (socket !== ws || disposed) return;
      lastInboundMs = Date.now();

      let msg: IncomingMessage;
      try {
        msg = JSON.parse(String(evt.data)) as IncomingMessage;
      } catch {
        return;
      }

      if (msg.type === 'auth:ok' || msg.type === 'init') {
        onAuthenticatedReady();
        return;
      }

      if (msg.type === 'pong' || msg.type === 'simulator:ack') {
        return;
      }

      if (msg.type === 'dispatch:ambulance') {
        const d = msg as BridgeDispatchMsg;
        if (!d.tripId || !VALID_HOSPITALS.has(d.hospitalId)) {
          sendSafe({
            type: 'dispatch:ack',
            tripId: d.tripId,
            ok: false,
            error: 'Invalid hospital destination or tripId',
          });
          return;
        }
        const res = dispatchAmbulanceToHospital(params.simRef.current, {
          hospitalId: d.hospitalId,
          vehicleId: d.vehicleId,
          tripId: d.tripId,
          driverName: d.driverName,
        });
        const liveTelemetry = res.ok ? getAmbulanceTelemetry(params.simRef.current) : null;
        sendSafe({
          type: 'dispatch:ack',
          tripId: d.tripId,
          dispatchId: d.dispatchId ?? d.tripId,
          ok: res.ok,
          vehicleId: res.vehicleId,
          route: res.route,
          corridorName: res.corridorName,
          etaSec: liveTelemetry?.estimatedClearSec ?? undefined,
          error: res.error,
        });
        if (res.ok && liveTelemetry) {
          lastWasActive = true;
          params.onDispatchMutated(true);
          sendSafe({ type: 'telemetry:ambulance', telemetry: liveTelemetry });
        }
        return;
      }

      if (msg.type === 'dispatch:cancel') {
        const c = msg as BridgeCancelMsg;
        if (cancelAmbulanceEmergency(params.simRef.current, c.tripId, c.reason)) {
          params.onDispatchMutated(false);
          sendSafe({ type: 'telemetry:ambulance', telemetry: getAmbulanceTelemetry(params.simRef.current) });
        }
        return;
      }

      if (msg.type === 'dispatch:complete') {
        const c = msg as BridgeCompleteMsg;
        if (completeAmbulanceTrip(params.simRef.current, c.tripId, c.reason)) {
          params.onDispatchMutated(false);
          sendSafe({ type: 'telemetry:ambulance', telemetry: getAmbulanceTelemetry(params.simRef.current) });
        }
      }
    });

    socket.addEventListener('close', () => {
      if (socket !== ws) return;
      ws = null;
      authenticated = false;
      stopHeartbeat();
      if (telemetryTimer !== null) {
        window.clearTimeout(telemetryTimer);
        telemetryTimer = null;
      }
      scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // close event handles reconnect cleanly without noisy console logs
    });
  };

  const handleOnline = () => {
    if (!disposed) {
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        backoffMs = 1000;
        scheduleReconnect(true);
      } else if (authenticated) {
        sendReadiness(true);
      }
    }
  };

  const handleVisibilityChange = () => {
    if (disposed || document.visibilityState !== 'visible') return;
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      backoffMs = 1000;
      scheduleReconnect(true);
    } else if (authenticated) {
      sendSafe({ type: 'ping', ts: Date.now() });
      sendReadiness(true);
    }
  };

  const handlePageHide = () => {
    if (ws && ws.readyState === WebSocket.OPEN && authenticated) {
      sendReadiness(false);
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);

  connect();

  return () => {
    disposed = true;
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pagehide', handlePageHide);
    clearTimers();
    if (ws) {
      if (ws.readyState === WebSocket.OPEN && authenticated) {
        sendReadiness(false);
      }
      ws.close();
      ws = null;
    }
  };
}
