export const PROTOCOL_VERSION = '1.0' as const;
export type Status = 'IDLE' | 'RUNNING' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'INTERRUPTED' | 'UNKNOWN';
export interface MonitorEvent {
  id: string; source: 'rollout' | 'app_server' | 'windows' | 'git' | 'local_db'; sessionId?: string; turnId?: string; itemId?: string;
  timestamp: number; category: string; eventType: string; status?: string; confidence?: number; payload: Record<string, any>;
  parserVersion: number; sequence?: number;
}
export interface Envelope<T = any> { protocolVersion: '1.0'; requestId: string; timestamp: number; ok: boolean; data: T; error?: { code: string; message: string }; meta?: Record<string, any> }
export interface Session {
  id: string; title: string; cwd?: string; project?: string; origin: 'Desktop' | 'VS Code' | 'CLI' | 'Unknown'; rawSource?: string;
  model?: string; provider?: string; status: Status; statusBasis?: string; createdAt: number; updatedAt: number; archived?: boolean;
  turnId?: string; approvalPolicy?: string; sandbox?: unknown; tokens?: number; originator?: string; reasoningEffort?: string;
  [key: string]: any;
}
export interface Usage { input: number; cached: number; cacheWrite: number; output: number; reasoning: number; total: number }
export interface Capability { key: string; name: string; state: 'available' | 'partial' | 'unsupported' | 'unverified'; source: string; note: string }
