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
const DEFAULT_RENDER_WS_URL = 'wss://traffic-system-ckvu.onrender.com/ws?role=simulator';
const HEARTBEAT_INTERVAL_MS = 20_000;
const STALE_CONNECTION_MS = 50_000;

function resolveSimulatorWsUrl(): string {
  const configured = (import.meta.env.VITE_SMARTFLOW_WS_URL as string | undefined)?.trim();
  if (configured) {
    return configured.includes('role=')
      ? configured
      : `${configured}${configured.includes('?') ? '&' : '?'}role=simulator`;
  }

  const { protocol, host, hostname } = window.location;
  // Keep localhost isolated against its own local backend for safe development/testing.
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${host}/ws?role=simulator`;
  }

  // Always connect Render and AI Studio preview/published hosts directly to the active
  // Render backend so the Android Driver App and 3D simulator share the same bridge.
  if (
    hostname === 'traffic-system-ckvu.onrender.com' ||
    hostname.endsWith('.ai.studio') ||
    hostname.endsWith('.run.app')
  ) {
    return DEFAULT_RENDER_WS_URL;
  }

  const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${host}/ws?role=simulator`;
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
 * Automatically connects the live SMARTFLOW AI 3D browser simulation to the deployed
 * backend WebSocket (/ws?role=simulator on the current origin, or VITE_SMARTFLOW_WS_URL)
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

  const isSimInitialized = (): boolean => {
    const s = params.simRef.current;
    return Boolean(s && s.junctions && Object.keys(s.junctions).length === JUNCTION_IDS.length);
  };

  const isTabVisible = (): boolean => {
    return typeof document !== 'undefined' ? document.visibilityState === 'visible' : true;
  };

  const sendRegistration = (ready: boolean) => {
    const effectiveReady = ready && isSimInitialized();
    const visible = isTabVisible();
    sendSafe({
      type: 'simulator:register',
      simulatorId,
      ready: effectiveReady,
      visible,
      networkJunctions: JUNCTION_IDS.length,
      hospitals: [...HOSPITAL_JUNCTIONS],
      simRunning: params.simRef.current.running,
    });
    console.info('[SMARTFLOW Bridge] register', {
      wsUrl,
      simulatorId,
      ready: effectiveReady,
      visible,
      simRunning: params.simRef.current.running,
    });
  };

  const sendReadiness = (ready: boolean) => {
    const effectiveReady = ready && isSimInitialized();
    sendSafe({
      type: 'simulator:ready',
      simulatorId,
      ready: effectiveReady,
      visible: isTabVisible(),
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
        const normalizedHospital = String(d.hospitalId || '').trim().toUpperCase() as HospitalId;
        const requestedVehicleId = (d.vehicleId || d.appVehicleId || '').trim() || undefined;
        console.info('[SMARTFLOW Bridge] dispatch:ambulance received', {
          tripId: d.tripId,
          dispatchId: d.dispatchId ?? d.tripId,
          hospitalId: normalizedHospital,
          vehicleId: requestedVehicleId ?? null,
          visible: isTabVisible(),
          simRunningBefore: params.simRef.current.running,
        });

        if (!d.tripId || !VALID_HOSPITALS.has(normalizedHospital)) {
          const errMsg = `Invalid hospital destination (${normalizedHospital || 'missing'}) or tripId`;
          console.warn('[SMARTFLOW Bridge] dispatch:ambulance rejected', { tripId: d.tripId, error: errMsg });
          sendSafe({
            type: 'dispatch:ack',
            tripId: d.tripId,
            dispatchId: d.dispatchId ?? d.tripId,
            ok: false,
            error: errMsg,
          });
          return;
        }

        const res = dispatchAmbulanceToHospital(params.simRef.current, {
          hospitalId: normalizedHospital,
          vehicleId: requestedVehicleId,
          tripId: d.tripId,
          driverName: d.driverName,
        });
        const liveTelemetry = res.ok ? getAmbulanceTelemetry(params.simRef.current) : null;
        const acceptedAndActive = Boolean(
          res.ok &&
            liveTelemetry &&
            liveTelemetry.active &&
            liveTelemetry.x !== null &&
            liveTelemetry.z !== null
        );

        const ackError = acceptedAndActive
          ? undefined
          : res.error || 'Ambulance failed to spawn actively in 3D simulation';

        sendSafe({
          type: 'dispatch:ack',
          tripId: d.tripId,
          dispatchId: d.dispatchId ?? d.tripId,
          ok: acceptedAndActive,
          vehicleId: res.vehicleId,
          route: res.route,
          corridorName: res.corridorName,
          etaSec: liveTelemetry?.estimatedClearSec ?? undefined,
          error: ackError,
        });

        if (acceptedAndActive && liveTelemetry) {
          lastWasActive = true;
          params.onDispatchMutated(true);
          sendSafe({ type: 'telemetry:ambulance', telemetry: liveTelemetry });
          console.info('[SMARTFLOW Bridge] dispatch:ack ok', {
            tripId: d.tripId,
            vehicleId: res.vehicleId,
            hospitalId: normalizedHospital,
            route: res.route,
            x: liveTelemetry.x,
            z: liveTelemetry.z,
            speed: liveTelemetry.speed,
            simRunningAfter: params.simRef.current.running,
          });
        } else {
          console.warn('[SMARTFLOW Bridge] dispatch:ack failed', {
            tripId: d.tripId,
            error: ackError,
          });
        }
        return;
      }

      if (msg.type === 'dispatch:cancel') {
        const c = msg as BridgeCancelMsg;
        if (cancelAmbulanceEmergency(params.simRef.current, c.tripId, c.reason)) {
          console.info('[SMARTFLOW Bridge] dispatch:cancel applied', { tripId: c.tripId });
          params.onDispatchMutated(false);
          sendSafe({ type: 'telemetry:ambulance', telemetry: getAmbulanceTelemetry(params.simRef.current) });
        }
        return;
      }

      if (msg.type === 'dispatch:complete') {
        const c = msg as BridgeCompleteMsg;
        if (completeAmbulanceTrip(params.simRef.current, c.tripId, c.reason)) {
          console.info('[SMARTFLOW Bridge] dispatch:complete applied', { tripId: c.tripId });
          params.onDispatchMutated(false);
          sendSafe({ type: 'telemetry:ambulance', telemetry: getAmbulanceTelemetry(params.simRef.current) });
        }
      }
    });

    socket.addEventListener('close', (evt) => {
      if (socket !== ws) return;
      console.info('[SMARTFLOW Bridge] closed; reconnecting', { code: evt.code, wsUrl });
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
    if (disposed) return;
    if (document.visibilityState === 'visible') {
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        backoffMs = 1000;
        scheduleReconnect(true);
      } else if (authenticated) {
        sendSafe({ type: 'ping', ts: Date.now() });
        sendReadiness(true);
      }
    } else if (authenticated) {
      sendReadiness(true);
    }
  };

  const handlePageHide = () => {
    if (ws && ws.readyState === WebSocket.OPEN && authenticated) {
      sendReadiness(false);
    }
  };

  const handlePageShow = () => {
    if (disposed) return;
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      backoffMs = 1000;
      scheduleReconnect(true);
    } else if (authenticated) {
      sendRegistration(true);
      sendReadiness(true);
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);

  connect();

  return () => {
    disposed = true;
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pageshow', handlePageShow);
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
