export type { Signal, Direction, Timeframe, SpecialistId, SpecialistStatus, Evidence, SpecialistResult, Candle, ChartExtraction, IndicatorSnapshot, ConsensusResult, EngineStage, AnalysisResult, CandlePattern, Indicator, BacktestStats } from './lib/engine/types'

export type Outcome = 'pending' | 'win' | 'loss'

export interface HistoryEntry {
  id: string
  createdAt: string
  asset: string
  signal: import('./lib/engine/types').Signal
  confidence: number
  trend: string
  support: string
  resistance: string
  riskReward: string
  outcome: Outcome
  profitLossValue: string
  notes: string
  imageUrl: string
  // New optional fields (backward compatible)
  direction?: import('./lib/engine/types').Direction
  timeframe?: import('./lib/engine/types').Timeframe
  setupQuality?: number
  statisticalProbability?: number | null
  marketType?: 'standard' | 'otc' | 'unknown'
  imageQuality?: number
  candlesDetected?: number
  blockReasons?: string[]
  engineVersion?: string
}
