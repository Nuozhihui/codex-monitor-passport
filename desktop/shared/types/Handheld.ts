/** Frozen LAN v1 wire identifiers. Independent of the loopback monitor API. */
export const LAN_PROTOCOL = 'folotoy-codex-lan' as const;
export const LAN_VERSION = 1 as const;
export const DISCOVERY_PORT = 41234;
export const DEVICE_HTTP_PORT = 41235;
export const LAN_MAX_BYTES = 16384;
export interface LanSettings {
  enabled: boolean;
  includeText: boolean;
  intervalMs: number;
  taskLimit: number;
  sessionId: string;
}
export interface HandheldDevice {
  deviceId: string;
  name: string;
  model: 'ai-passport';
  firmware: string;
  address: string;
  port: number;
  lastSeen: number;
}
export type PairState = 'sending' | 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'failed';
export interface PendingPair {
  requestId: string;
  deviceId: string;
  name: string;
  code: string;
  state: PairState;
  expiresAt: number;
  error?: string;
}
export interface PairedHandheld extends HandheldDevice {
  pairingId: string;
  pairedAt: number;
  paused: boolean;
  connected: boolean;
  lastSyncAt: number | null;
  lastError: string | null;
  syncedPackets: number;
  lastBytes: number;
}
export interface LanStatus {
  protocol: typeof LAN_PROTOCOL;
  version: 1;
  pcId: string;
  pcName: string;
  settings: LanSettings;
  scanning: boolean;
  scannedAt: number | null;
  scanError: string | null;
  storageError: string | null;
  interfaces: { name: string; address: string; broadcast: string }[];
  discovered: HandheldDevice[];
  pending: PendingPair[];
  paired: PairedHandheld[];
}
