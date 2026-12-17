export type Signal = 'CALL' | 'PUT' | 'WAIT'
export type Direction = 'CALL' | 'PUT' | 'WAIT'
export type Timeframe = 'M1' | 'M5' | 'M15' | 'UNKNOWN'

export type SpecialistId =
  | 'visual'
  | 'trend'
  | 'momentum'
  | 'bollinger'
  | 'priceAction'
  | 'structure'
  | 'regime'
  | 'volumeFlow'
  | 'master'
  | 'scalper'
  | 'macd'
  | 'stochastic'
  | 'advancedMomentum'
  | 'ml'

export type SpecialistStatus = 'ok' | 'blocked' | 'error'

export interface Evidence {
  id: string
  label: string
  direction: Direction
  weight: number
  note: string
}

export interface SpecialistResult {
  id: SpecialistId
  role?: string
  status: SpecialistStatus
  direction: Direction
  confidence: number
  dataQuality: number
  evidences: Evidence[]
  missing: string[]
  justification: string
  meta?: Record<string, unknown>
}

export interface Candle {
  index: number
  timestamp?: number | null
  open: number
  high: number
  low: number
  close: number
  volume?: number | null
  body: number
  range: number
  upperWick: number
  lowerWick: number
  color: 'green' | 'red' | 'doji'
}

export interface ChartExtraction {
  candles: Candle[]
  asset: string | null
  timeframe: Timeframe
  timeframeReason: string
  marketType: 'standard' | 'otc' | 'unknown'
  qualityScore: number
  qualityIssues: string[]
  notes: string[]
  chartArea?: { x: number; y: number; width: number; height: number } | null
  scale?: {
    xStart: number
    xEnd: number
    yTop: number
    yBottom: number
    priceMin?: number | null
    priceMax?: number | null
  } | null
}

export type RecognitionStatus = 'ok' | 'not_detected' | 'uncertain'

export interface RecognizedIndicatorLine {
  name: string
  indicator: string
  status: RecognitionStatus
  confidence: number
  color: string | null
  expectedColor: string
  detectedColor?: string | null
  region?: 'main_chart' | 'rsi_pane' | 'unknown' | string
  colorMatchScore?: number
  yPosition?: number | null
  yPositionPct?: number | null
  notes?: string[]
}

export interface EmaAlignmentVisual {
  status: RecognitionStatus
  confidence: number
  fastAboveSlow: boolean | null
  notes: string[]
}

export interface BollingerVisualRecognition {
  upperDetected: boolean
  middleDetected: boolean
  lowerDetected: boolean
  priceNearUpper: boolean | null
  priceNearLower: boolean | null
  priceOutsideUpper: boolean | null
  priceOutsideLower: boolean | null
  squeeze: boolean | null
  expansion: boolean | null
  rejectionUpper: boolean | null
  rejectionLower: boolean | null
  walkingUpper: boolean | null
  walkingLower: boolean | null
  // compat aliases used by some modules
  pricePosition?: 'acima_media' | 'abaixo_media' | 'proximo_media' | 'indefinido'
  visible?: boolean
}

export interface RsiVisualRecognition {
  rsiLineDetected: boolean
  overboughtLineDetected: boolean
  oversoldLineDetected: boolean
  position: 'above_70' | 'below_30' | 'between' | 'unknown'
  direction: 'up' | 'down' | 'flat' | 'unknown'
  leavingOverbought: boolean | null
  leavingOversold: boolean | null
  valueEstimateAllowed: boolean
  // compat
  visible?: boolean
  zone?: 'overbought' | 'oversold' | 'neutral' | 'unknown'
  value?: number | null
}

export interface MacdVisualRecognition {
  visible: boolean
  histogramDirection: 'up' | 'down' | 'flat' | 'unknown'
  signalCross: 'bullish' | 'bearish' | 'none' | 'unknown'
  aboveZero: boolean | null
}

export interface StochasticVisualRecognition {
  visible: boolean
  k?: number | null
  d?: number | null
  zone?: 'overbought' | 'oversold' | 'neutral' | 'unknown'
  cross?: 'bullish' | 'bearish' | 'none' | 'unknown'
}

export interface VisualIndicatorRecognition {
  status: RecognitionStatus
  confidence: number
  indicators: RecognizedIndicatorLine[]
  emaAlignment: EmaAlignmentVisual
  bollingerVisual: BollingerVisualRecognition
  rsiVisual: RsiVisualRecognition
  macdVisual: MacdVisualRecognition
  stochasticVisual: StochasticVisualRecognition
  notes: string[]
}

export interface IndicatorSnapshot {
  ema20?: number | null
  ema50?: number | null
  ema100?: number | null
  ema20Prev?: number | null
  ema50Prev?: number | null
  emaSlope20?: number | null
  emaSlope50?: number | null
  rsi14?: number | null
  rsi7?: number | null
  rsi14Prev?: number | null
  rsi7Prev?: number | null
  bb?: {
    period: number
    stdDev: number
    upper: number
    middle: number
    lower: number
    bandwidth: number
    percentB: number
  } | null
  atr14?: number | null
  adx14?: number | null
}

export interface ConsensusResult {
  signal: Signal
  direction: Direction
  setupQuality: number
  statisticalProbability: number | null
  confidenceLabel: string
  blocked: boolean
  blockReasons: string[]
  reasons: string[]
  conflicts: string[]
  agreementCount: number
  totalEvaluated: number
  supportScore: number
  opposeScore: number
  neutralScore: number
  entryWindow: string | null
  expirationSuggestion: string | null
  expirationBasis: string | null
  opportunityScore: number
  signalSpeed?: 'LENTO' | 'MEDIO' | 'RAPIDO' | string
  expirationMinutes?: number | null
  expirationSeconds?: number | null
  expirationAlt?: string | null
  aiSummary?: string
  entryTimeExact?: string | null
  entryTimeBasis?: string | null
}

export type EngineStage = { id: string; label: string; status: 'pending' | 'running' | 'done' | 'error'; detail?: string }

export interface CandlePattern {
  name: string
  description: string
  detected: boolean
  confidence?: number
}

export interface Indicator {
  name: string
  value: string
  signal: Signal
}

export interface BacktestStats {
  total: number
  wins: number
  losses: number
  winRate: number
}

export interface AnalysisResult {
  signal: Signal
  confidence: number
  trend: string
  support: string
  resistance: string
  riskReward: string
  breakout: boolean
  entryTime: string
  duration: string
  durationLabel: string
  recommendation: string
  summary: string
  summaryNote?: string
  patterns: CandlePattern[]
  indicators: Indicator[]
  direction?: Direction
  timeframe?: Timeframe
  timeframeReason?: string
  marketType?: 'standard' | 'otc' | 'unknown'
  imageQuality?: number
  imageQualityIssues?: string[]
  extraction?: {
    candlesDetected: number
    scale?: unknown
    chartAreaFound?: boolean
    notes?: string[]
  }
  visualRecognition?: VisualIndicatorRecognition | null
  indicatorsSnapshot?: IndicatorSnapshot
  specialists?: SpecialistResult[]
  consensus: ConsensusResult
  stages?: EngineStage[]
  generatedAt?: string
  engineVersion?: string
  isSimulated?: boolean
  candlesDetected?: number
  blockReasons?: string[]
}