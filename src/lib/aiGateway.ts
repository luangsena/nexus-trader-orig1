export interface GatewayAnalysisResult {
  direction: 'CALL' | 'PUT' | 'WAIT'
  confidence: number
  confluenceScore?: number | null
  shouldEnter?: boolean
  entryTiming?: string | null
  expirationSeconds?: number | null
  expirationMinutes: number | null
  reasons: string[]
  patterns?: string[]
  indicators?: Record<string, unknown> | null
  support?: string | null
  resistance?: string | null
  invalidation?: string | null
  marketCondition?: string | null
  trend?: string | null
  risk?: string
  summary?: string
  provider?: string
  model?: string
  raw?: unknown
}

export interface GatewayResponse {
  ok: boolean
  provider?: string
  providerName?: string
  model?: string
  result?: GatewayAnalysisResult
  attempts?: Array<{ provider: string; name?: string; model?: string; ok?: boolean; status?: number; error?: string; quotaOrTokenError?: boolean }>
  error?: string
  latencyMs?: number
}

export interface GatewayProviderStatus {
  id: string
  name: string
  model: string
  priority: number
  type: string
  configured: boolean
}

const DEFAULT_GATEWAY_URL =
  (import.meta as any).env?.VITE_AI_GATEWAY_URL ||
  ((import.meta as any).env?.DEV ? 'http://127.0.0.1:8787' : '');
const STORAGE_KEY = 'nexus_gateway_url';

export function getGatewayUrl(): string {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    const v = String(saved || DEFAULT_GATEWAY_URL || '').trim();
    return v.replace(/\/$/, '');
  } catch {
    return String(DEFAULT_GATEWAY_URL || '').replace(/\/$/, '');
  }
}

export function setGatewayUrl(url: string) {
  try {
    localStorage.setItem(STORAGE_KEY, url.trim().replace(/\/$/, ''));
  } catch {}
}

export async function getGatewayStatus(): Promise<{ ok: boolean; health?: any; providers?: GatewayProviderStatus[]; error?: string; url: string }> {
  const base = getGatewayUrl();
  if (!base) return { ok: false, error: 'URL do gateway não configurada.', url: '' };
  try {
    const [hRes, pRes] = await Promise.all([
      fetch(`${base}/api/health`, { method: 'GET' }),
      fetch(`${base}/api/providers`, { method: 'GET' }),
    ]);
    const health = await hRes.json().catch(() => null);
    const providersData = await pRes.json().catch(() => null);
    return {
      ok: !!health?.ok,
      health,
      providers: Array.isArray(providersData?.providers) ? providersData.providers : [],
      url: base,
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Falha ao conectar no gateway.', url: base };
  }
}

export async function analyzeWithGateway(params: {
  imageDataUrl: string
  imageDataUrls?: string[]
  timeframe?: string
  asset?: string
  context?: string
  mode?: 'standard' | 'deep'
  extraInstructions?: string
}): Promise<GatewayResponse> {
  const base = getGatewayUrl();
  if (!base) {
    return { ok: false, error: 'Gateway de IA não configurado (VITE_AI_GATEWAY_URL).' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(`${base}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: params.mode || 'deep', ...params }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      return { ok: false, error: `Resposta inválida do gateway (HTTP ${res.status}).` };
    }
    return data as GatewayResponse;
  } catch (e: any) {
    const msg = e?.name === 'AbortError' ? 'Timeout ao consultar gateway de IA.' : (e?.message || 'Falha ao consultar gateway de IA.');
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}
