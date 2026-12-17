import type { AnalysisResult, BacktestStats } from './types'
import type { HistoryEntry } from '../../types'

/**
 * Backtest / performance structure.
 *
 * Uses real user-recorded outcomes (win/loss) stored locally.
 * No simulated performance is generated.
 */

export interface AnalysisAuditRecord {
  id: string
  createdAt: string
  asset: string | null
  timeframe: string
  marketType: string
  signal: string
  direction: string
  setupQuality: number
  statisticalProbability: number | null
  imageQuality: number
  candlesDetected: number
  specialists: {
    id: string
    name: string
    status: string
    direction: string
    technicalConfidence: number
    dataQuality: number
  }[]
  consensusReasons: string[]
  blockReasons: string[]
  outcome: 'pending' | 'win' | 'loss'
  notes: string
}

const AUDIT_KEY = 'nexus-trader-analysis-audit-v1'

export function loadAuditRecords(): AnalysisAuditRecord[] {
  try {
    const raw = localStorage.getItem(AUDIT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as AnalysisAuditRecord[]) : []
  } catch {
    return []
  }
}

export function saveAuditRecords(records: AnalysisAuditRecord[]): void {
  localStorage.setItem(AUDIT_KEY, JSON.stringify(records))
}

export function appendAuditRecord(result: AnalysisResult, asset = ''): AnalysisAuditRecord[] {
  const record: AnalysisAuditRecord = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: result.generatedAt,
    asset: asset || null,
    timeframe: result.timeframe,
    marketType: result.marketType,
    signal: result.signal,
    direction: result.direction,
    setupQuality: result.consensus.setupQuality,
    statisticalProbability: result.consensus.statisticalProbability,
    imageQuality: result.imageQuality,
    candlesDetected: result.extraction.candlesDetected,
    specialists: result.specialists.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      direction: s.direction,
      technicalConfidence: s.technicalConfidence,
      dataQuality: s.dataQuality,
    })),
    consensusReasons: result.consensus.reasons,
    blockReasons: result.consensus.blockReasons,
    outcome: 'pending',
    notes: '',
  }
  const next = [record, ...loadAuditRecords()].slice(0, 500)
  saveAuditRecords(next)
  return next
}

export function computeBacktestStats(entries: HistoryEntry[]): BacktestStats {
  const total = entries.length
  const wins = entries.filter((e) => e.outcome === 'win').length
  const losses = entries.filter((e) => e.outcome === 'loss').length
  const pending = entries.filter((e) => e.outcome === 'pending').length
  const decided = wins + losses
  const winRate = decided > 0 ? (wins / decided) * 100 : null

  const calls = entries.filter((e) => (e.direction ?? (e.signal === 'BUY' ? 'CALL' : e.signal === 'SELL' ? 'PUT' : 'WAIT')) === 'CALL').length
  const puts = entries.filter((e) => (e.direction ?? (e.signal === 'BUY' ? 'CALL' : e.signal === 'SELL' ? 'PUT' : 'WAIT')) === 'PUT').length
  const waits = entries.filter((e) => (e.direction ?? (e.signal === 'BUY' ? 'CALL' : e.signal === 'SELL' ? 'PUT' : 'WAIT')) === 'WAIT').length

  const setupQualities = entries.map((e) => e.setupQuality ?? e.confidence).filter((v) => typeof v === 'number')
  const avgSetupQuality = setupQualities.length ? setupQualities.reduce((a, b) => a + b, 0) / setupQualities.length : null

  // Expectancy in R units with configurable payout assumption. Without explicit payout we use 0.8 as reference.
  // This is only meaningful when outcomes are real and recorded by the user.
  const payout = 0.8
  let equity = 0
  let peak = 0
  let maxDd = 0
  let decidedCount = 0
  for (const e of entries.filter((x) => x.outcome === 'win' || x.outcome === 'loss')) {
    decidedCount++
    equity += e.outcome === 'win' ? payout : -1
    if (equity > peak) peak = equity
    const dd = peak - equity
    if (dd > maxDd) maxDd = dd
  }
  const expectancy = decidedCount > 0 ? equity / decidedCount : null
  const drawdown = decidedCount > 0 ? maxDd : null

  const byTimeframe: BacktestStats['byTimeframe'] = {}
  const bySignal: BacktestStats['bySignal'] = {}
  for (const e of entries) {
    const tf = e.timeframe ?? 'UNKNOWN'
    const sig = e.direction ?? (e.signal === 'BUY' ? 'CALL' : e.signal === 'SELL' ? 'PUT' : 'WAIT')
    byTimeframe[tf] ??= { total: 0, wins: 0, losses: 0, winRate: null }
    bySignal[sig] ??= { total: 0, wins: 0, losses: 0, winRate: null }
    byTimeframe[tf].total++
    bySignal[sig].total++
    if (e.outcome === 'win') { byTimeframe[tf].wins++; bySignal[sig].wins++ }
    if (e.outcome === 'loss') { byTimeframe[tf].losses++; bySignal[sig].losses++ }
  }
  for (const k of Object.keys(byTimeframe)) {
    const g = byTimeframe[k]
    const d = g.wins + g.losses
    g.winRate = d > 0 ? (g.wins / d) * 100 : null
  }
  for (const k of Object.keys(bySignal)) {
    const g = bySignal[k]
    const d = g.wins + g.losses
    g.winRate = d > 0 ? (g.wins / d) * 100 : null
  }

  return {
    total,
    wins,
    losses,
    pending,
    winRate,
    calls,
    puts,
    waits,
    avgSetupQuality,
    expectancy,
    drawdown,
    byTimeframe,
    bySignal,
    note: decidedCount < 30
      ? 'Amostra insuficiente para conclusão estatística robusta. Registre mais operações com resultado real.'
      : 'Métricas calculadas com base em resultados registrados localmente. Não representam garantia futura.',
  }
}
