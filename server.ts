import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  HOSPITAL_ACCESS,
  HOSPITAL_JUNCTIONS,
  HOSPITAL_NAMES,
  JUNCTION_LABELS,
} from './src/simulation/constants.ts';
import type { AmbulanceTelemetry, JunctionId } from './src/simulation/types.ts';

type HospitalId = 'J1' | 'J3' | 'J5' | 'J7';
type TripStatus =
  | 'AWAITING_SIMULATOR'
  | 'DISPATCHED'
  | 'EN_ROUTE'
  | 'ARRIVING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

interface DriverRecord {
  driverId: string;
  name: string;
  passwordSalt: string;
  passwordHash: string;
  assignedVehicleId: string | null;
  role: 'driver';
  createdAt: string;
}

interface VehicleRecord {
  vehicleId: string;
  label: string;
  plateNumber: string;
  homeHospital: HospitalId;
  status: 'AVAILABLE' | 'DISPATCHED' | 'PARKED';
  activeTripId: string | null;
  lastUpdatedAt: string;
}

interface VehicleMappingRecord {
  appVehicleKey: string;
  appVehicleId: string;
  simVehicleId: string;
  plateNumber: string | null;
  label: string | null;
  driverId: string | null;
  updatedAt: string;
}

interface TripRecord {
  tripId: string;
  dispatchId: string;
  vehicleId: string;
  appVehicleId: string | null;
  simVehicleId: string | null;
  driverId: string;
  driverName: string;
  hospitalId: HospitalId;
  hospitalName: string;
  status: TripStatus;
  route: JunctionId[];
  corridorName: string | null;
  etaSec: number | null;
  requestedAt: string;
  dispatchedAt: string | null;
  arrivedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  failureReason: string | null;
  telemetry: AmbulanceTelemetry | null;
}

interface AuthedRequest extends Request {
  auth?: {
    kind: 'driver' | 'bridge';
    driver?: DriverRecord;
    token?: string;
  };
}

interface ClientMeta {
  id: string;
  role: 'simulator' | 'driver' | 'bridge';
  authenticated: boolean;
  ready: boolean;
  visible: boolean;
  simulatorId: string | null;
  lastHeartbeatAt: string | null;
  lastSeenMs: number;
  driverId: string | null;
  driverName: string | null;
  isAlive: boolean;
  authTimer: NodeJS.Timeout | null;
}

interface DispatchDiagnostic {
  tripId: string | null;
  dispatchId: string | null;
  hospitalId: string | null;
  simVehicleId: string | null;
  appVehicleId: string | null;
  targetClientId: string | null;
  targetSimulatorId: string | null;
  matchedBy: string | null;
  status: string;
  failureReason: string | null;
  at: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Ephemeral fallback for HMAC session signing only (never hardcoded secrets)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const VALID_HOSPITALS: readonly HospitalId[] = ['J1', 'J3', 'J5', 'J7'];

// Persistent driver/trip registries in memory for this bridge process
const drivers = new Map<string, DriverRecord>();
const revokedTokens = new Set<string>();
const vehicles = new Map<string, VehicleRecord>();
const vehicleMappings = new Map<string, VehicleMappingRecord>(); // appVehicleKey -> mapping
const simToAppMapping = new Map<string, string>(); // simVehicleId -> appVehicleKey
const externalDispatchToTripId = new Map<string, string>(); // caller dispatchId -> tripId
const trips = new Map<string, TripRecord>();
const tripOrder: string[] = [];
const MAX_TRIP_HISTORY = 100;

let activeTripId: string | null = null;
let latestTelemetry: AmbulanceTelemetry | null = null;
let lastDispatchDiag: DispatchDiagnostic | null = null;

// Seed registered ambulance fleet mapped to the 4 real hospital campuses
const INITIAL_UNITS: Array<{
  vehicleId: string;
  label: string;
  plateNumber: string;
  homeHospital: HospitalId;
}> = [
  { vehicleId: 'AMB-101', label: 'Sona Rapid Response 1', plateNumber: 'TN-30-AM-101', homeHospital: 'J1' },
  { vehicleId: 'AMB-102', label: 'New Busstand ALS Unit 2', plateNumber: 'TN-30-AM-102', homeHospital: 'J3' },
  { vehicleId: 'AMB-103', label: 'Old Busstand Trauma Unit 3', plateNumber: 'TN-30-AM-103', homeHospital: 'J5' },
  { vehicleId: 'AMB-104', label: 'Hospital Junction ICU Unit 4', plateNumber: 'TN-30-AM-104', homeHospital: 'J7' },
];

for (const u of INITIAL_UNITS) {
  vehicles.set(u.vehicleId, {
    ...u,
    status: 'AVAILABLE',
    activeTripId: null,
    lastUpdatedAt: new Date().toISOString(),
  });
}

// Pending dispatch ACK promises keyed by tripId
const pendingAcks = new Map<
  string,
  {
    resolve: (res: { ok: boolean; simVehicleId?: string; route?: JunctionId[]; corridorName?: string; etaSec?: number; error?: string }) => void;
    timer: NodeJS.Timeout;
  }
>();

// Constant-time string comparison via SHA-256 digests so input lengths never leak timing
function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const da = crypto.createHash('sha256').update(a).digest();
  const db = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(da, db);
}

function getBridgeSecret(): string {
  return (process.env.SMARTFLOW_BRIDGE_SECRET || '').trim();
}

function getBootstrapCode(): string {
  return (process.env.DRIVER_BOOTSTRAP_CODE || '').trim();
}

function isHospitalId(val: unknown): val is HospitalId {
  return typeof val === 'string' && (VALID_HOSPITALS as readonly string[]).includes(val);
}

function resolveHospitalId(raw: unknown): HospitalId | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  if (isHospitalId(upper)) return upper;

  const lower = cleaned.toLowerCase();
  for (const hId of VALID_HOSPITALS) {
    const hName = (HOSPITAL_NAMES[hId] || '').toLowerCase();
    const jLabel = (JUNCTION_LABELS[hId] || '').toLowerCase();
    if (lower === hName || lower === jLabel || (hName && lower.includes(hName)) || (jLabel && lower.includes(jLabel))) {
      return hId;
    }
  }
  if (lower.includes('sona')) return 'J1';
  if (lower.includes('new busstand') || lower.includes('new bus stand')) return 'J3';
  if (lower.includes('old busstand') || lower.includes('old bus stand')) return 'J5';
  if (lower.includes('hospital junction')) return 'J7';
  return null;
}

function normalizeVehicleKey(val: string): string {
  return val.trim().toUpperCase().replace(/\s+/g, ' ');
}

function isVehicleAssignable(v: VehicleRecord): boolean {
  return v.activeTripId === null && (v.status === 'AVAILABLE' || v.status === 'PARKED');
}

function extractAppVehicleInfo(body: Record<string, unknown>): {
  rawId: string | null;
  plateNumber: string | null;
  label: string | null;
} {
  const nested =
    body.vehicle && typeof body.vehicle === 'object' ? (body.vehicle as Record<string, unknown>) : null;
  const candidateId =
    (typeof body.vehicleId === 'string' && body.vehicleId.trim()) ||
    (typeof body.appVehicleId === 'string' && body.appVehicleId.trim()) ||
    (typeof body.unitId === 'string' && body.unitId.trim()) ||
    (nested && typeof nested.vehicleId === 'string' && nested.vehicleId.trim()) ||
    (nested && typeof nested.id === 'string' && nested.id.trim()) ||
    (nested && typeof nested.unitId === 'string' && nested.unitId.trim()) ||
    null;
  const candidatePlate =
    (typeof body.plateNumber === 'string' && body.plateNumber.trim()) ||
    (typeof body.registrationNumber === 'string' && body.registrationNumber.trim()) ||
    (nested && typeof nested.plateNumber === 'string' && nested.plateNumber.trim()) ||
    (nested && typeof nested.plate === 'string' && nested.plate.trim()) ||
    null;
  const candidateLabel =
    (typeof body.vehicleLabel === 'string' && body.vehicleLabel.trim()) ||
    (typeof body.vehicleName === 'string' && body.vehicleName.trim()) ||
    (nested && typeof nested.label === 'string' && nested.label.trim()) ||
    (nested && typeof nested.name === 'string' && nested.name.trim()) ||
    null;
  return {
    rawId: candidateId ? candidateId.slice(0, 64) : null,
    plateNumber: candidatePlate ? candidatePlate.slice(0, 40) : null,
    label: candidateLabel ? candidateLabel.slice(0, 80) : null,
  };
}

function resolveAndMapAmbulance(params: {
  hospitalId: HospitalId;
  driver: DriverRecord | null;
  appVehicleId: string | null;
  plateNumber: string | null;
  label: string | null;
}): { unit: VehicleRecord; matchedBy: string; mapping: VehicleMappingRecord | null } | null {
  const allUnits = Array.from(vehicles.values());
  let chosen: VehicleRecord | null = null;
  let matchedBy = 'auto-available';

  // 1. Direct match by registered simulator vehicleId
  if (params.appVehicleId) {
    const direct = vehicles.get(normalizeVehicleKey(params.appVehicleId));
    if (direct && isVehicleAssignable(direct)) {
      chosen = direct;
      matchedBy = 'direct-vehicle-id';
    }
  }

  // 2. Match by plate number
  if (!chosen && params.plateNumber) {
    const normPlate = normalizeVehicleKey(params.plateNumber);
    const byPlate = allUnits.find(
      (u) => normalizeVehicleKey(u.plateNumber) === normPlate && isVehicleAssignable(u)
    );
    if (byPlate) {
      chosen = byPlate;
      matchedBy = 'plate-number';
    }
  }

  // 3. Match by previously recorded server-side app<->simulator mapping
  if (!chosen && params.appVehicleId) {
    const mapped = vehicleMappings.get(normalizeVehicleKey(params.appVehicleId));
    if (mapped) {
      const mappedUnit = vehicles.get(mapped.simVehicleId);
      if (mappedUnit && isVehicleAssignable(mappedUnit)) {
        chosen = mappedUnit;
        matchedBy = 'saved-mapping';
      }
    }
  }

  // 4. Match by authenticated driver's assigned vehicle
  if (!chosen && params.driver?.assignedVehicleId) {
    const assigned = vehicles.get(params.driver.assignedVehicleId);
    if (assigned && isVehicleAssignable(assigned)) {
      chosen = assigned;
      matchedBy = 'driver-assigned';
    }
  }

  // 5. Match an available unit stationed at the requested hospital
  if (!chosen) {
    const atHospital = allUnits.find((u) => u.homeHospital === params.hospitalId && isVehicleAssignable(u));
    if (atHospital) {
      chosen = atHospital;
      matchedBy = 'nearest-hospital-unit';
    }
  }

  // 6. Fallback to first available registered simulator unit
  if (!chosen) {
    const firstFree = allUnits.find((u) => isVehicleAssignable(u));
    if (firstFree) {
      chosen = firstFree;
      matchedBy = 'first-available';
    }
  }

  if (!chosen) return null;

  let mapping: VehicleMappingRecord | null = null;
  const externalKeySource = params.appVehicleId || params.plateNumber;
  if (externalKeySource) {
    const appKey = normalizeVehicleKey(externalKeySource);
    mapping = {
      appVehicleKey: appKey,
      appVehicleId: externalKeySource,
      simVehicleId: chosen.vehicleId,
      plateNumber: params.plateNumber,
      label: params.label,
      driverId: params.driver?.driverId ?? null,
      updatedAt: new Date().toISOString(),
    };
    vehicleMappings.set(appKey, mapping);
    simToAppMapping.set(chosen.vehicleId, appKey);
  }

  return { unit: chosen, matchedBy, mapping };
}

function getMappedAppVehicleId(simVehicleId: string | null): string | null {
  if (!simVehicleId) return null;
  const key = simToAppMapping.get(simVehicleId);
  if (!key) return null;
  return vehicleMappings.get(key)?.appVehicleId ?? null;
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signSessionToken(driverId: string): string {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ sub: driverId, exp, jti: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): DriverRecord | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (!data.sub || !data.exp || Date.now() > data.exp) return null;
    return drivers.get(data.sub) ?? null;
  } catch {
    return null;
  }
}

function extractBearer(req: http.IncomingMessage): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

function extractBridgeHeader(req: http.IncomingMessage): string {
  const xBridge = req.headers['x-bridge-secret'];
  if (typeof xBridge === 'string' && xBridge.trim()) return xBridge.trim();
  return '';
}

function isSameOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return false;
  const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0].trim() || req.headers.host;
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

const TRUSTED_SIMULATOR_ORIGINS = [
  'https://traffic-system-ckvu.onrender.com',
  'https://smartflow-ai-1008.ai.studio',
  'https://ais-dev-u3oamt5zudfq7x5g4z4nw4-828258090835.asia-east1.run.app',
  'https://ais-pre-u3oamt5zudfq7x5g4z4nw4-828258090835.asia-east1.run.app',
];

function getAllowedOrigins(): Set<string> {
  const set = new Set<string>();
  const rawList = [
    process.env.APP_URL,
    process.env.SMARTFLOW_API_URL,
    ...(process.env.CORS_ALLOWED_ORIGINS || '').split(','),
  ];
  for (const raw of rawList) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    try {
      set.add(new URL(trimmed).origin);
    } catch {
      // ignore invalid placeholder URLs
    }
  }
  return set;
}

function isTrustedSimulatorOrigin(req: http.IncomingMessage): boolean {
  if (isSameOrigin(req)) return true;
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return false;
  try {
    const normalized = new URL(origin).origin;
    if (TRUSTED_SIMULATOR_ORIGINS.includes(normalized)) return true;
    return getAllowedOrigins().has(normalized);
  } catch {
    return false;
  }
}

// Simple per-IP sliding-window rate limiter for auth & dispatch routes
const rateHits = new Map<string, number[]>();
function checkRateLimit(bucket: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (rateHits.get(bucket) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    rateHits.set(bucket, hits);
    return false;
  }
  hits.push(now);
  rateHits.set(bucket, hits);
  return true;
}

function sanitizeDriver(d: DriverRecord) {
  return {
    driverId: d.driverId,
    name: d.name,
    assignedVehicleId: d.assignedVehicleId,
    role: d.role,
    createdAt: d.createdAt,
  };
}

function getHospitalCatalog() {
  return HOSPITAL_JUNCTIONS.map((id) => {
    const hId = id as HospitalId;
    const access = HOSPITAL_ACCESS[hId];
    return {
      hospitalId: hId,
      junctionId: hId,
      name: HOSPITAL_NAMES[hId] ?? JUNCTION_LABELS[hId],
      junctionLabel: JUNCTION_LABELS[hId],
      campusCenter: access.campusCenter,
      entryRoadPoint: access.entryRoadPoint,
      bayPoint: access.bayPoint,
      congestionPct: latestTelemetry?.junctionCongestion?.[hId] ?? null,
    };
  });
}

function recordTrip(trip: TripRecord): void {
  if (!trips.has(trip.tripId)) {
    tripOrder.unshift(trip.tripId);
    while (tripOrder.length > MAX_TRIP_HISTORY) {
      const oldest = tripOrder.pop();
      if (oldest && oldest !== activeTripId) {
        trips.delete(oldest);
      }
    }
  }
  trips.set(trip.tripId, trip);
}

function getActiveTrip(): TripRecord | null {
  return activeTripId ? trips.get(activeTripId) ?? null : null;
}

function updateVehicleStatus(
  vehicleId: string,
  status: VehicleRecord['status'],
  tripId: string | null
): void {
  const v = vehicles.get(vehicleId);
  if (!v) return;
  v.status = status;
  v.activeTripId = tripId;
  v.lastUpdatedAt = new Date().toISOString();
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// CORS without wildcard on authenticated routes
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    const allowed = getAllowedOrigins();
    if (isSameOrigin(req) || allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Bridge-Secret, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

function requireDriverOrBridge(req: AuthedRequest, res: Response, next: NextFunction): void {
  const bridgeSecret = getBridgeSecret();
  const providedBridge = extractBridgeHeader(req);
  const bearer = extractBearer(req);

  if (bridgeSecret && (safeEqual(providedBridge, bridgeSecret) || safeEqual(bearer, bridgeSecret))) {
    req.auth = { kind: 'bridge' };
    next();
    return;
  }

  if (bearer) {
    const driver = verifySessionToken(bearer);
    if (driver) {
      req.auth = { kind: 'driver', driver, token: bearer };
      next();
      return;
    }
  }

  res.status(401).json({
    ok: false,
    error: 'Authentication required. Provide a valid driver Bearer token or X-Bridge-Secret.',
  });
}

function requireDriver(req: AuthedRequest, res: Response, next: NextFunction): void {
  const bearer = extractBearer(req);
  const driver = verifySessionToken(bearer);
  if (!driver) {
    res.status(401).json({ ok: false, error: 'Valid driver Bearer token required.' });
    return;
  }
  req.auth = { kind: 'driver', driver, token: bearer };
  next();
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
const wsClients = new Map<WebSocket, ClientMeta>();

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getConnectedSimulators(readyOnly = false): WebSocket[] {
  const entries: Array<{ ws: WebSocket; meta: ClientMeta }> = [];
  for (const [ws, meta] of wsClients.entries()) {
    if (
      meta.authenticated &&
      meta.role === 'simulator' &&
      ws.readyState === WebSocket.OPEN &&
      (!readyOnly || meta.ready)
    ) {
      entries.push({ ws, meta });
    }
  }
  entries.sort((a, b) => {
    if (a.meta.ready !== b.meta.ready) return a.meta.ready ? -1 : 1;
    if (a.meta.visible !== b.meta.visible) return a.meta.visible ? -1 : 1;
    return b.meta.lastSeenMs - a.meta.lastSeenMs;
  });
  return entries.map((e) => e.ws);
}

function broadcastSimStatus(): void {
  const allSims = getConnectedSimulators(false);
  const readySims = getConnectedSimulators(true);
  broadcastToConsumers({
    type: 'sim:status',
    simConnected: readySims.length > 0,
    simulatorCount: allSims.length,
    readySimulatorCount: readySims.length,
  });
}

function broadcastToConsumers(payload: unknown): void {
  const raw = JSON.stringify(payload);
  for (const [ws, meta] of wsClients.entries()) {
    if (meta.authenticated && (meta.role === 'driver' || meta.role === 'bridge') && ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
    }
  }
}

function sendInitState(ws: WebSocket): void {
  sendJson(ws, {
    type: 'init',
    simConnected: getConnectedSimulators(true).length > 0,
    simulatorCount: getConnectedSimulators(false).length,
    readySimulatorCount: getConnectedSimulators(true).length,
    activeTrip: getActiveTrip(),
    hospitals: getHospitalCatalog(),
    vehicles: Array.from(vehicles.values()),
    vehicleMappings: Array.from(vehicleMappings.values()),
    latestTelemetry,
  });
}

function enrichTelemetry(data: AmbulanceTelemetry, trip: TripRecord | null): AmbulanceTelemetry & {
  dispatchId: string | null;
  simVehicleId: string | null;
  appVehicleId: string | null;
  etaSec: number | null;
  hospitalId: HospitalId | null;
} {
  const simVid = data.vehicleId ?? trip?.simVehicleId ?? trip?.vehicleId ?? null;
  const appVid = trip?.appVehicleId ?? getMappedAppVehicleId(simVid);
  return {
    ...data,
    dispatchId: trip?.dispatchId ?? data.tripId ?? null,
    simVehicleId: simVid,
    appVehicleId: appVid,
    etaSec: data.estimatedClearSec ?? trip?.etaSec ?? null,
    hospitalId: data.destinationHospital ?? trip?.hospitalId ?? null,
  };
}

function handleTelemetry(data: AmbulanceTelemetry): void {
  const active = getActiveTrip();
  const matchesActive = Boolean(active && (!data.tripId || data.tripId === active.tripId));
  const enriched = enrichTelemetry(data, matchesActive ? active : null);
  latestTelemetry = enriched;

  if (active && matchesActive) {
    active.telemetry = enriched;
    active.etaSec = enriched.etaSec;
    if (data.vehicleId && !active.simVehicleId) {
      active.simVehicleId = data.vehicleId;
    }
    if (data.active) {
      const nextStatus: TripStatus =
        data.state === 'ENTERING_HOSPITAL'
          ? 'ARRIVING'
          : data.state === 'PREEMPTING' || data.state === 'TRANSITIONING' || data.state === 'APPROACHING'
            ? 'EN_ROUTE'
            : active.status;
      if (nextStatus === 'ARRIVING' && !active.arrivedAt) {
        active.arrivedAt = new Date().toISOString();
      }
      if (nextStatus !== active.status) {
        active.status = nextStatus;
        broadcastToConsumers({ type: 'trip:updated', trip: active });
      }
    } else if (
      data.state === 'PARKED' &&
      data.tripId === active.tripId &&
      active.status !== 'COMPLETED' &&
      active.status !== 'CANCELLED' &&
      active.status !== 'FAILED'
    ) {
      const now = new Date().toISOString();
      active.status = 'COMPLETED';
      active.etaSec = 0;
      active.arrivedAt = active.arrivedAt || now;
      active.completedAt = now;
      updateVehicleStatus(active.vehicleId, 'PARKED', null);
      activeTripId = null;
      broadcastToConsumers({ type: 'trip:completed', trip: active });
    }
  }

  broadcastToConsumers({
    type: 'telemetry:ambulance',
    telemetry: enriched,
    activeTripId,
  });
}

async function executeDispatch(params: {
  body: Record<string, unknown>;
  authKind: 'driver' | 'bridge';
  driver: DriverRecord | null;
}): Promise<{
  httpStatus: number;
  payload: Record<string, unknown>;
}> {
  const { body, authKind, driver } = params;
  const hospitalId = resolveHospitalId(
    body.hospitalId ?? body.destinationHospital ?? body.destinationId ?? body.hospital
  );
  if (!hospitalId) {
    return {
      httpStatus: 400,
      payload: {
        ok: false,
        code: 'INVALID_HOSPITAL',
        error: `Invalid hospitalId. Must be one of: ${VALID_HOSPITALS.join(', ')} (or a matching hospital name).`,
      },
    };
  }

  // Idempotency: return existing trip if the mobile app retries with the same dispatchId / tripId
  const rawDispatchId =
    (typeof body.dispatchId === 'string' && body.dispatchId.trim()) ||
    (typeof body.clientDispatchId === 'string' && body.clientDispatchId.trim()) ||
    (typeof body.tripId === 'string' && body.tripId.trim()) ||
    null;

  if (rawDispatchId) {
    const existingTripId = externalDispatchToTripId.get(rawDispatchId);
    if (existingTripId) {
      const existingTrip = trips.get(existingTripId);
      if (existingTrip) {
        return {
          httpStatus: 200,
          payload: {
            ok: existingTrip.status !== 'FAILED',
            deduplicated: true,
            simConnected: getConnectedSimulators(true).length > 0,
            trip: existingTrip,
          },
        };
      }
    }
  }

  // Fail honestly BEFORE marking anything EN_ROUTE if no live ready 3D simulator tab is connected
  const sims = getConnectedSimulators(true);
  if (sims.length === 0) {
    return {
      httpStatus: 503,
      payload: {
        ok: false,
        code: 'SIMULATOR_OFFLINE',
        status: 'FAILED',
        simConnected: false,
        error: 'No live SMARTFLOW AI 3D simulator is connected. Open the website in a browser before dispatching.',
      },
    };
  }

  // Enforce single active ambulance slot matching the real simulation engine
  const active = getActiveTrip();
  if (
    active &&
    (active.status === 'AWAITING_SIMULATOR' ||
      active.status === 'DISPATCHED' ||
      active.status === 'EN_ROUTE' ||
      active.status === 'ARRIVING')
  ) {
    return {
      httpStatus: 409,
      payload: {
        ok: false,
        code: 'NO_AVAILABLE_AMBULANCE',
        status: 'FAILED',
        error: `Another ambulance trip (${active.tripId} · ${active.vehicleId}) is already active in the 3D simulation.`,
        activeTrip: active,
      },
    };
  }

  const appVehInfo = extractAppVehicleInfo(body);
  const match = resolveAndMapAmbulance({
    hospitalId,
    driver,
    appVehicleId: appVehInfo.rawId,
    plateNumber: appVehInfo.plateNumber,
    label: appVehInfo.label,
  });

  if (!match) {
    return {
      httpStatus: 409,
      payload: {
        ok: false,
        code: 'NO_AVAILABLE_AMBULANCE',
        status: 'FAILED',
        error: 'No registered simulator ambulance is currently available for dispatch.',
      },
    };
  }

  const { unit, matchedBy, mapping } = match;
  const tripId = `TRIP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const dispatchId = rawDispatchId || tripId;
  const resolvedDriverId =
    authKind === 'driver' && driver
      ? driver.driverId
      : typeof body.driverId === 'string' && body.driverId.trim()
        ? body.driverId.trim().slice(0, 80)
        : 'bridge-dispatch';
  const resolvedDriverName =
    authKind === 'driver' && driver
      ? driver.name
      : typeof body.driverName === 'string' && body.driverName.trim()
        ? body.driverName.trim().slice(0, 80)
        : 'Authorized Dispatch';

  const trip: TripRecord = {
    tripId,
    dispatchId,
    vehicleId: unit.vehicleId,
    appVehicleId: appVehInfo.rawId ?? appVehInfo.plateNumber ?? unit.vehicleId,
    simVehicleId: unit.vehicleId,
    driverId: resolvedDriverId,
    driverName: resolvedDriverName,
    hospitalId,
    hospitalName: HOSPITAL_NAMES[hospitalId] ?? JUNCTION_LABELS[hospitalId],
    status: 'AWAITING_SIMULATOR',
    route: [],
    corridorName: null,
    etaSec: null,
    requestedAt: new Date().toISOString(),
    dispatchedAt: null,
    arrivedAt: null,
    completedAt: null,
    cancelledAt: null,
    cancelReason: null,
    failureReason: null,
    telemetry: null,
  };

  recordTrip(trip);
  externalDispatchToTripId.set(dispatchId, tripId);
  activeTripId = tripId;
  updateVehicleStatus(unit.vehicleId, 'DISPATCHED', tripId);

  broadcastToConsumers({
    type: 'trip:created',
    trip,
    matchedBy,
    mapping,
  });

  const ackPromise = new Promise<{
    ok: boolean;
    simVehicleId?: string;
    route?: JunctionId[];
    corridorName?: string;
    etaSec?: number;
    error?: string;
  }>((resolve) => {
    const timer = setTimeout(() => {
      pendingAcks.delete(tripId);
      resolve({ ok: false, error: 'Timed out waiting for SMARTFLOW AI 3D simulator confirmation.' });
    }, 4500);
    pendingAcks.set(tripId, { resolve, timer });
  });

  const targetWs = sims[0];
  const targetMeta = wsClients.get(targetWs);
  lastDispatchDiag = {
    tripId: trip.tripId,
    dispatchId: trip.dispatchId,
    hospitalId: trip.hospitalId,
    simVehicleId: unit.vehicleId,
    appVehicleId: trip.appVehicleId,
    targetClientId: targetMeta?.id ?? null,
    targetSimulatorId: targetMeta?.simulatorId ?? null,
    matchedBy,
    status: 'FORWARDED',
    failureReason: null,
    at: new Date().toISOString(),
  };
  console.info('[SMARTFLOW Bridge] Forwarding dispatch:ambulance', {
    tripId: trip.tripId,
    dispatchId: trip.dispatchId,
    vehicleId: unit.vehicleId,
    appVehicleId: trip.appVehicleId,
    hospitalId: trip.hospitalId,
    matchedBy,
    targetClientId: targetMeta?.id ?? null,
    targetSimulatorId: targetMeta?.simulatorId ?? null,
    targetVisible: Boolean(targetMeta?.visible),
    readySimCount: sims.length,
  });

  sendJson(targetWs, {
    type: 'dispatch:ambulance',
    tripId: trip.tripId,
    dispatchId: trip.dispatchId,
    vehicleId: unit.vehicleId,
    appVehicleId: trip.appVehicleId,
    hospitalId: trip.hospitalId,
    driverId: trip.driverId,
    driverName: trip.driverName,
    requestedAt: trip.requestedAt,
  });

  const ack = await ackPromise;
  const updated = trips.get(tripId) ?? trip;

  if (!ack.ok) {
    updated.status = 'FAILED';
    updated.failureReason = ack.error || 'Simulator rejected dispatch';
    if (activeTripId === tripId) activeTripId = null;
    updateVehicleStatus(unit.vehicleId, 'AVAILABLE', null);
    lastDispatchDiag = {
      ...lastDispatchDiag,
      status: 'FAILED',
      failureReason: updated.failureReason,
      at: new Date().toISOString(),
    };
    console.warn('[SMARTFLOW Bridge] Dispatch failed', {
      tripId: updated.tripId,
      vehicleId: unit.vehicleId,
      reason: updated.failureReason,
    });
    broadcastToConsumers({ type: 'dispatch:failed', trip: updated, error: updated.failureReason });
    return {
      httpStatus: 502,
      payload: {
        ok: false,
        code: 'SIMULATOR_REJECTED',
        status: 'FAILED',
        error: updated.failureReason,
        trip: updated,
      },
    };
  }

  lastDispatchDiag = {
    ...lastDispatchDiag,
    simVehicleId: updated.simVehicleId ?? unit.vehicleId,
    status: updated.status,
    failureReason: null,
    at: new Date().toISOString(),
  };
  console.info('[SMARTFLOW Bridge] Dispatch confirmed by simulator', {
    tripId: updated.tripId,
    simVehicleId: updated.simVehicleId,
    hospitalId: updated.hospitalId,
    route: updated.route,
    etaSec: updated.etaSec,
  });

  return {
    httpStatus: 201,
    payload: {
      ok: true,
      simConnected: true,
      matchedBy,
      mapping,
      trip: updated,
    },
  };
}

function authorizeSocket(
  meta: ClientMeta,
  req: http.IncomingMessage,
  creds?: { token?: string; bridgeSecret?: string }
): boolean {
  const bridgeSecret = getBridgeSecret();
  const providedBridge = creds?.bridgeSecret?.trim() || extractBridgeHeader(req);
  const bearer = creds?.token?.trim() || extractBearer(req);

  if (meta.role === 'simulator') {
    if (isTrustedSimulatorOrigin(req)) return true;
    if (bridgeSecret && (safeEqual(providedBridge, bridgeSecret) || safeEqual(bearer, bridgeSecret))) {
      return true;
    }
    return false;
  }

  if (meta.role === 'bridge') {
    return Boolean(bridgeSecret && (safeEqual(providedBridge, bridgeSecret) || safeEqual(bearer, bridgeSecret)));
  }

  // role === 'driver'
  if (bridgeSecret && (safeEqual(providedBridge, bridgeSecret) || safeEqual(bearer, bridgeSecret))) {
    meta.role = 'bridge';
    return true;
  }
  if (bearer) {
    const driver = verifySessionToken(bearer);
    if (driver) {
      meta.driverId = driver.driverId;
      meta.driverName = driver.name;
      return true;
    }
  }
  return false;
}

function onSocketAuthenticated(ws: WebSocket, meta: ClientMeta): void {
  meta.authenticated = true;
  meta.isAlive = true;
  meta.lastSeenMs = Date.now();
  meta.lastHeartbeatAt = new Date(meta.lastSeenMs).toISOString();
  if (meta.role === 'simulator') {
    meta.ready = true;
  }
  if (meta.authTimer) {
    clearTimeout(meta.authTimer);
    meta.authTimer = null;
  }
  sendJson(ws, { type: 'auth:ok', role: meta.role, clientId: meta.id });
  sendInitState(ws);

  if (meta.role === 'simulator') {
    broadcastSimStatus();
    // Re-sync active trip to a reconnecting simulator idempotently
    const active = getActiveTrip();
    if (active && (active.status === 'AWAITING_SIMULATOR' || active.status === 'DISPATCHED' || active.status === 'EN_ROUTE' || active.status === 'ARRIVING')) {
      sendJson(ws, {
        type: 'dispatch:ambulance',
        tripId: active.tripId,
        dispatchId: active.dispatchId,
        vehicleId: active.vehicleId,
        appVehicleId: active.appVehicleId,
        hospitalId: active.hospitalId,
        driverId: active.driverId,
        driverName: active.driverName,
        requestedAt: active.requestedAt,
      });
    }
  }
}

wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
  const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
  const roleParam = url.searchParams.get('role');
  const role: ClientMeta['role'] =
    roleParam === 'simulator' ? 'simulator' : roleParam === 'bridge' ? 'bridge' : 'driver';

  const meta: ClientMeta = {
    id: crypto.randomUUID(),
    role,
    authenticated: false,
    ready: false,
    visible: true,
    simulatorId: null,
    lastHeartbeatAt: null,
    lastSeenMs: Date.now(),
    driverId: null,
    driverName: null,
    isAlive: true,
    authTimer: null,
  };
  wsClients.set(ws, meta);

  // Immediately authorize if headers or same-origin prove identity
  if (authorizeSocket(meta, req)) {
    onSocketAuthenticated(ws, meta);
  } else {
    meta.authTimer = setTimeout(() => {
      if (!meta.authenticated && ws.readyState === WebSocket.OPEN) {
        sendJson(ws, { type: 'auth:error', error: 'Authentication timeout' });
        ws.close(4001, 'Unauthorized');
      }
    }, 5000);
  }

  ws.on('pong', () => {
    meta.isAlive = true;
  });

  ws.on('message', (raw: RawData) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      sendJson(ws, { type: 'error', error: 'Invalid JSON payload' });
      return;
    }

    if (!meta.authenticated) {
      if (msg.type === 'auth') {
        const ok = authorizeSocket(meta, req, {
          token: typeof msg.token === 'string' ? msg.token : undefined,
          bridgeSecret: typeof msg.bridgeSecret === 'string' ? msg.bridgeSecret : undefined,
        });
        if (ok) {
          onSocketAuthenticated(ws, meta);
        } else {
          sendJson(ws, { type: 'auth:error', error: 'Invalid credentials' });
          ws.close(4001, 'Unauthorized');
        }
      } else {
        sendJson(ws, { type: 'auth:error', error: 'Authenticate first' });
      }
      return;
    }

    meta.isAlive = true;
    meta.lastSeenMs = Date.now();
    meta.lastHeartbeatAt = new Date(meta.lastSeenMs).toISOString();

    if (msg.type === 'ping') {
      sendJson(ws, { type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type === 'sync') {
      sendInitState(ws);
      return;
    }

    if (meta.role === 'simulator') {
      if (msg.type === 'simulator:register' || msg.type === 'simulator:ready') {
        if (typeof msg.simulatorId === 'string' && msg.simulatorId.trim()) {
          meta.simulatorId = msg.simulatorId.trim().slice(0, 80);
        }
        const nextReady = typeof msg.ready === 'boolean' ? msg.ready : true;
        meta.ready = nextReady;
        if (typeof msg.visible === 'boolean') {
          meta.visible = msg.visible;
        }
        if (msg.type === 'simulator:register') {
          console.info('[SMARTFLOW Bridge] simulator:register', {
            clientId: meta.id,
            simulatorId: meta.simulatorId,
            ready: meta.ready,
            visible: meta.visible,
          });
        }
        broadcastSimStatus();
        sendJson(ws, {
          type: 'simulator:ack',
          ok: true,
          clientId: meta.id,
          simulatorId: meta.simulatorId,
          ready: meta.ready,
          visible: meta.visible,
          simConnected: getConnectedSimulators(true).length > 0,
        });
        return;
      }

      if (msg.type === 'dispatch:ack' && typeof msg.tripId === 'string') {
        const trip = trips.get(msg.tripId);
        const ok = Boolean(msg.ok);
        const simVehicleId = typeof msg.vehicleId === 'string' ? msg.vehicleId : undefined;
        const route = Array.isArray(msg.route) ? (msg.route as JunctionId[]) : undefined;
        const corridorName = typeof msg.corridorName === 'string' ? msg.corridorName : undefined;
        const etaSec = typeof msg.etaSec === 'number' ? msg.etaSec : undefined;
        const error = typeof msg.error === 'string' ? msg.error : undefined;

        if (trip && ok) {
          trip.status = trip.status === 'AWAITING_SIMULATOR' ? 'DISPATCHED' : trip.status;
          trip.dispatchedAt = trip.dispatchedAt || new Date().toISOString();
          if (simVehicleId) trip.simVehicleId = simVehicleId;
          if (route) trip.route = route;
          if (corridorName) trip.corridorName = corridorName;
          if (etaSec !== undefined) trip.etaSec = etaSec;
          updateVehicleStatus(trip.vehicleId, 'DISPATCHED', trip.tripId);
          broadcastToConsumers({ type: 'trip:updated', trip });
        } else if (trip && !ok && activeTripId === trip.tripId) {
          trip.status = 'FAILED';
          trip.failureReason = error || 'Rejected by simulation';
          updateVehicleStatus(trip.vehicleId, 'AVAILABLE', null);
          activeTripId = null;
          broadcastToConsumers({ type: 'dispatch:failed', trip, error: trip.failureReason });
        }

        const pending = pendingAcks.get(msg.tripId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingAcks.delete(msg.tripId);
          pending.resolve({ ok, simVehicleId, route, corridorName, etaSec, error });
        }
        return;
      }

      if (msg.type === 'telemetry:ambulance' && msg.telemetry && typeof msg.telemetry === 'object') {
        handleTelemetry(msg.telemetry as AmbulanceTelemetry);
      }
      return;
    }

    // Authenticated mobile app / bridge WebSocket dispatch support
    if (
      (meta.role === 'driver' || meta.role === 'bridge') &&
      (msg.type === 'dispatch:request' || msg.type === 'dispatch:ambulance')
    ) {
      const driverRec = meta.driverId ? drivers.get(meta.driverId) ?? null : null;
      void executeDispatch({
        body: msg,
        authKind: meta.role === 'driver' ? 'driver' : 'bridge',
        driver: driverRec,
      }).then((result) => {
        sendJson(ws, {
          type: result.payload.ok ? 'dispatch:accepted' : 'dispatch:failed',
          requestId: typeof msg.requestId === 'string' ? msg.requestId : undefined,
          ...result.payload,
        });
      });
    }
  });

  ws.on('close', () => {
    if (meta.authTimer) clearTimeout(meta.authTimer);
    const wasSim = meta.authenticated && meta.role === 'simulator';
    wsClients.delete(ws);
    if (wasSim) {
      broadcastSimStatus();
    }
  });
});

// Keep WebSocket connections alive and reap dropped phones/tabs
const heartbeatInterval = setInterval(() => {
  for (const [ws, meta] of wsClients.entries()) {
    if (!meta.isAlive) {
      if (meta.authTimer) clearTimeout(meta.authTimer);
      wsClients.delete(ws);
      ws.terminate();
      continue;
    }
    meta.isAlive = false;
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    }
  }
}, 25000);
heartbeatInterval.unref();

// --- Public REST API ---
app.get('/api/health', (_req: Request, res: Response) => {
  const allSims = getConnectedSimulators(false);
  const readySims = getConnectedSimulators(true);
  const simSummary = allSims.map((ws) => {
    const m = wsClients.get(ws);
    return {
      clientId: m?.id ?? null,
      simulatorId: m?.simulatorId ?? null,
      ready: Boolean(m?.ready),
      visible: Boolean(m?.visible),
      lastHeartbeatAt: m?.lastHeartbeatAt ?? null,
    };
  });
  res.json({
    ok: true,
    service: 'smartflow-bridge',
    simConnected: readySims.length > 0,
    simulatorCount: allSims.length,
    readySimulatorCount: readySims.length,
    simulators: simSummary,
    wsClients: wsClients.size,
    activeTripId,
    lastDispatch: lastDispatchDiag,
    hospitalCount: HOSPITAL_JUNCTIONS.length,
    registeredVehicles: vehicles.size,
    configured: {
      bridgeSecret: getBridgeSecret().length > 0,
      driverBootstrapCode: getBootstrapCode().length > 0,
    },
  });
});

app.get('/api/hospitals', (_req: Request, res: Response) => {
  res.json({ ok: true, hospitals: getHospitalCatalog() });
});

// --- Driver Auth ---
app.post('/api/auth/register', (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`reg:${ip}`, 12, 60_000)) {
    res.status(429).json({ ok: false, error: 'Too many registration attempts. Try again shortly.' });
    return;
  }

  const bootstrapExpected = getBootstrapCode();
  if (!bootstrapExpected) {
    res.status(503).json({
      ok: false,
      error: 'DRIVER_BOOTSTRAP_CODE is not configured on the server. Set it in your deployment environment variables first.',
    });
    return;
  }

  const { bootstrapCode, driverId, name, password, vehicleId } = (req.body || {}) as Record<string, unknown>;
  if (typeof bootstrapCode !== 'string' || !safeEqual(bootstrapCode.trim(), bootstrapExpected)) {
    res.status(403).json({ ok: false, error: 'Invalid driver bootstrap code.' });
    return;
  }

  const cleanDriverId = typeof driverId === 'string' ? driverId.trim().toLowerCase() : '';
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanPassword = typeof password === 'string' ? password : '';
  const cleanVehicleId = typeof vehicleId === 'string' && vehicleId.trim() ? vehicleId.trim().toUpperCase() : null;

  if (cleanDriverId.length < 3 || cleanDriverId.length > 80 || cleanName.length < 2 || cleanName.length > 80) {
    res.status(400).json({ ok: false, error: 'Valid driverId (3-80 chars) and name (2-80 chars) are required.' });
    return;
  }
  if (cleanPassword.length < 8) {
    res.status(400).json({ ok: false, error: 'Password must be at least 8 characters.' });
    return;
  }
  if (drivers.has(cleanDriverId)) {
    res.status(409).json({ ok: false, error: 'A driver with that ID is already registered.' });
    return;
  }
  if (cleanVehicleId && !vehicles.has(cleanVehicleId)) {
    res.status(400).json({ ok: false, error: `Ambulance unit ${cleanVehicleId} is not registered.` });
    return;
  }

  const { salt, hash } = hashPassword(cleanPassword);
  const record: DriverRecord = {
    driverId: cleanDriverId,
    name: cleanName,
    passwordSalt: salt,
    passwordHash: hash,
    assignedVehicleId: cleanVehicleId,
    role: 'driver',
    createdAt: new Date().toISOString(),
  };
  drivers.set(cleanDriverId, record);

  const token = signSessionToken(cleanDriverId);
  res.status(201).json({ ok: true, token, driver: sanitizeDriver(record) });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`login:${ip}`, 20, 60_000)) {
    res.status(429).json({ ok: false, error: 'Too many login attempts. Try again shortly.' });
    return;
  }

  const { driverId, password } = (req.body || {}) as Record<string, unknown>;
  const cleanDriverId = typeof driverId === 'string' ? driverId.trim().toLowerCase() : '';
  const cleanPassword = typeof password === 'string' ? password : '';

  const record = drivers.get(cleanDriverId);
  if (!record || !cleanPassword || !verifyPassword(cleanPassword, record.passwordSalt, record.passwordHash)) {
    res.status(401).json({ ok: false, error: 'Invalid driver ID or password.' });
    return;
  }

  const token = signSessionToken(record.driverId);
  res.json({ ok: true, token, driver: sanitizeDriver(record) });
});

app.post('/api/auth/logout', requireDriver, (req: AuthedRequest, res: Response) => {
  if (req.auth?.token) {
    revokedTokens.add(req.auth.token);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireDriver, (req: AuthedRequest, res: Response) => {
  res.json({ ok: true, driver: sanitizeDriver(req.auth!.driver!) });
});

// --- Vehicles & Automatic Mappings ---
app.get('/api/vehicles', requireDriverOrBridge, (_req: AuthedRequest, res: Response) => {
  res.json({
    ok: true,
    vehicles: Array.from(vehicles.values()).map((v) => ({
      ...v,
      assignable: isVehicleAssignable(v),
      mappedAppVehicleId: getMappedAppVehicleId(v.vehicleId),
    })),
  });
});

app.get('/api/mappings', requireDriverOrBridge, (_req: AuthedRequest, res: Response) => {
  res.json({
    ok: true,
    mappings: Array.from(vehicleMappings.values()),
  });
});

// --- Real Ambulance Dispatch (Automatic Vehicle Matching + Idempotency + Honest Failures) ---
app.post('/api/dispatch', requireDriverOrBridge, async (req: AuthedRequest, res: Response) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`dispatch:${ip}`, 20, 60_000)) {
    res.status(429).json({ ok: false, code: 'RATE_LIMITED', error: 'Too many dispatch requests. Try again shortly.' });
    return;
  }

  const result = await executeDispatch({
    body: (req.body || {}) as Record<string, unknown>,
    authKind: req.auth!.kind,
    driver: req.auth!.driver ?? null,
  });
  res.status(result.httpStatus).json(result.payload);
});

app.get('/api/trips/active', requireDriverOrBridge, (_req: AuthedRequest, res: Response) => {
  res.json({
    ok: true,
    simConnected: getConnectedSimulators(true).length > 0,
    trip: getActiveTrip(),
    latestTelemetry,
  });
});

app.get('/api/trips', requireDriverOrBridge, (_req: AuthedRequest, res: Response) => {
  const list = tripOrder.slice(0, 50).map((id) => trips.get(id)).filter((t): t is TripRecord => Boolean(t));
  res.json({ ok: true, trips: list });
});

app.get('/api/trips/:tripId', requireDriverOrBridge, (req: AuthedRequest, res: Response) => {
  const mappedId = externalDispatchToTripId.get(req.params.tripId);
  const trip = trips.get(req.params.tripId) ?? (mappedId ? trips.get(mappedId) : undefined);
  if (!trip) {
    res.status(404).json({ ok: false, error: 'Trip not found' });
    return;
  }
  res.json({ ok: true, trip });
});

app.post('/api/trips/:tripId/cancel', requireDriverOrBridge, (req: AuthedRequest, res: Response) => {
  const trip = trips.get(req.params.tripId);
  if (!trip) {
    res.status(404).json({ ok: false, error: 'Trip not found' });
    return;
  }
  if (req.auth!.kind === 'driver' && trip.driverId !== req.auth!.driver!.driverId) {
    res.status(403).json({ ok: false, error: 'Only the dispatching driver or bridge service can cancel this trip.' });
    return;
  }
  if (trip.status === 'COMPLETED' || trip.status === 'CANCELLED' || trip.status === 'FAILED') {
    res.json({ ok: trip.status !== 'FAILED', trip });
    return;
  }

  const reason =
    typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim().slice(0, 140)
      : `Cancelled by ${req.auth!.kind === 'driver' ? req.auth!.driver!.name : 'Bridge Service'}`;

  trip.status = 'CANCELLED';
  trip.cancelledAt = new Date().toISOString();
  trip.cancelReason = reason;
  updateVehicleStatus(trip.vehicleId, 'AVAILABLE', null);
  if (activeTripId === trip.tripId) activeTripId = null;

  for (const sim of getConnectedSimulators()) {
    sendJson(sim, { type: 'dispatch:cancel', tripId: trip.tripId, reason });
  }
  broadcastToConsumers({ type: 'trip:cancelled', trip });
  res.json({ ok: true, trip });
});

app.post('/api/trips/:tripId/complete', requireDriverOrBridge, (req: AuthedRequest, res: Response) => {
  const trip = trips.get(req.params.tripId);
  if (!trip) {
    res.status(404).json({ ok: false, error: 'Trip not found' });
    return;
  }
  if (req.auth!.kind === 'driver' && trip.driverId !== req.auth!.driver!.driverId) {
    res.status(403).json({ ok: false, error: 'Only the dispatching driver or bridge service can complete this trip.' });
    return;
  }
  if (trip.status === 'COMPLETED' || trip.status === 'FAILED' || trip.status === 'CANCELLED') {
    res.json({ ok: trip.status === 'COMPLETED', trip });
    return;
  }

  const reason =
    typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim().slice(0, 140)
      : `Completed by ${req.auth!.kind === 'driver' ? req.auth!.driver!.name : 'Bridge Service'}`;

  const now = new Date().toISOString();
  trip.status = 'COMPLETED';
  trip.arrivedAt = trip.arrivedAt || now;
  trip.completedAt = now;
  updateVehicleStatus(trip.vehicleId, 'AVAILABLE', null);
  if (activeTripId === trip.tripId) activeTripId = null;

  for (const sim of getConnectedSimulators()) {
    sendJson(sim, { type: 'dispatch:complete', tripId: trip.tripId, reason });
  }
  broadcastToConsumers({ type: 'trip:completed', trip });
  res.json({ ok: true, trip });
});

// Unknown API routes return structured 404 JSON
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found' });
});

// --- Frontend Serving (Vite dev middleware in dev, static dist in prod) ---
async function startServer(): Promise<void> {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[SMARTFLOW Bridge] Listening on http://0.0.0.0:${PORT} (ws: /ws, mode: ${IS_PROD ? 'production' : 'development'})`
    );
  });
}

startServer().catch((err) => {
  console.error('[SMARTFLOW Bridge] Fatal startup error:', err);
  process.exit(1);
});
