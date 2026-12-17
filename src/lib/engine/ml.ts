import type { Candle, SpecialistResult, Evidence } from './types'
import { ema, rsi, bollingerBands, atr, linearRegressionSlope } from './ta'
import { clamp, formatNum } from './utils'

/**
 * IA 08 — Statistical Machine Learning (pure JS)
 *
 * - Real logistic regression implementation (train/predict/serialize).
 * - Real feature extraction from OHLC/candle sequences.
 * - Chronological split / walk-forward evaluation support.
 * - NO pre-trained weights and NO invented metrics.
 * - If no trained model/dataset is available, status is NOT TRAINED.
 */

export interface FeatureVector {
  features: number[]
  label?: 1 | 0 // 1 = CALL/up, 0 = PUT/down (for binary setup)
  meta?: Record<string, number>
}

export interface TrainedLogisticModel {
  type: 'logistic_regression'
  version: 1
  featureNames: string[]
  weights: number[] // includes bias at index 0
  trainedAt: string
  datasetSize: number
  trainSize: number
  validationSize: number
  testSize: number
  metrics: ModelMetrics | null
  notes: string[]
}

export interface ModelMetrics {
  samples: number
  accuracy: number | null
  precision: number | null
  recall: number | null
  winRateCalls: number | null
  winRatePuts: number | null
  expectancy: number | null
  drawdown: number | null
  calibrationBins: { bin: string; predictedAvg: number; actualRate: number; count: number }[]
}

export interface DatasetSample {
  features: number[]
  label: 1 | 0
  timeframe?: string
  timestamp?: number
}

const MODEL_STORAGE_KEY = 'nexus-trader-ml-model-v1'
const DATASET_STORAGE_KEY = 'nexus-trader-ml-dataset-v1'

export const FEATURE_NAMES = [
  'close_minus_ema20',
  'ema20_minus_ema50',
  'ema20_slope',
  'rsi14_norm',
  'rsi14_delta',
  'bb_percent_b',
  'bb_bandwidth',
  'body_pct',
  'upper_wick_pct',
  'lower_wick_pct',
  'return_1',
  'return_3',
  'atr_norm',
  'range_norm',
  'trend_slope_20',
]

function sigmoid(z: number): number {
  if (z > 30) return 1
  if (z < -30) return 0
  return 1 / (1 + Math.exp(-z))
}

function dot(a: number[], b: number[]): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0)
  return s
}

export function extractFeatures(candles: Candle[]): FeatureVector | null {
  if (candles.length < 60) return null
  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)

  const ema20 = ema(closes, 20)
  const ema50 = ema(closes, 50)
  const rsi14 = rsi(closes, 14)
  const bb = bollingerBands(closes, 20, 2)
  const atr14 = atr(highs, lows, closes, 14)

  const i = candles.length - 1
  const c = candles[i]
  const prev = candles[i - 1]
  const prev3 = candles[i - 3]
  const e20 = ema20[i]
  const e50 = ema50[i]
  const e20prev = ema20[i - 1]
  const r = rsi14[i]
  const rPrev = rsi14[i - 1]
  const b = bb[i]
  const a = atr14[i]
  const slope20 = linearRegressionSlope(closes, 20)

  if (
    e20 == null || e50 == null || e20prev == null || r == null || rPrev == null || !b || a == null ||
    !prev || !prev3 || slope20 == null
  ) {
    return null
  }

  const range = Math.max(c.range, 0.0001)
  const atrNorm = a / Math.max(Math.abs(c.close), 0.0001)
  const features = [
    (c.close - e20) / Math.max(Math.abs(e20), 0.0001), // close_minus_ema20
    (e20 - e50) / Math.max(Math.abs(e50), 0.0001),       // ema20_minus_ema50
    (e20 - e20prev) / Math.max(Math.abs(e20prev), 0.0001), // ema20_slope
    (r - 50) / 50,                                        // rsi14_norm
    (r - rPrev) / 50,                                     // rsi14_delta
    b.percentB,                                           // bb_percent_b
    b.bandwidth / 10,                                     // bb_bandwidth scaled
    c.body / range,                                       // body_pct
    c.upperWick / range,                                  // upper_wick_pct
    c.lowerWick / range,                                  // lower_wick_pct
    (c.close - prev.close) / Math.max(Math.abs(prev.close), 0.0001), // return_1
    (c.close - prev3.close) / Math.max(Math.abs(prev3.close), 0.0001), // return_3
    atrNorm,                                              // atr_norm
    range / Math.max(Math.abs(c.close), 0.0001),          // range_norm
    slope20 / Math.max(Math.abs(c.close), 0.0001),        // trend_slope_20
  ]

  // Guard against NaN/Infinity
  if (features.some((v) => !Number.isFinite(v))) return null
  return { features }
}

export function buildDatasetFromCandles(candles: Candle[], horizon = 3): DatasetSample[] {
  // Supervised dataset: features at t -> label based on close(t+horizon) vs close(t)
  // No future leakage: label uses only future close relative to t for training dataset construction.
  const samples: DatasetSample[] = []
  for (let i = 60; i < candles.length - horizon; i++) {
    const slice = candles.slice(0, i + 1)
    const fv = extractFeatures(slice)
    if (!fv) continue
    const future = candles[i + horizon].close
    const now = candles[i].close
    if (future === now) continue // skip neutral
    samples.push({ features: fv.features, label: future > now ? 1 : 0 })
  }
  return samples
}

function predictProbability(model: TrainedLogisticModel, features: number[]): number {
  const x = [1, ...features] // bias
  const z = dot(model.weights, x)
  return sigmoid(z)
}

function trainLogisticRegression(
  samples: DatasetSample[],
  epochs = 300,
  learningRate = 0.05,
  l2 = 0.001,
): { weights: number[] } {
  const nFeatures = samples[0].features.length
  const weights = Array(nFeatures + 1).fill(0)
  for (let epoch = 0; epoch < epochs; epoch++) {
    // simple SGD over chronological order
    for (const s of samples) {
      const x = [1, ...s.features]
      const pred = sigmoid(dot(weights, x))
      const error = pred - s.label
      for (let j = 0; j < weights.length; j++) {
        const reg = j === 0 ? 0 : l2 * weights[j]
        weights[j] -= learningRate * (error * x[j] + reg)
      }
    }
  }
  return { weights }
}

function evaluateModel(weights: number[], samples: DatasetSample[]): ModelMetrics {
  if (samples.length === 0) {
    return { samples: 0, accuracy: null, precision: null, recall: null, winRateCalls: null, winRatePuts: null, expectancy: null, drawdown: null, calibrationBins: [] }
  }
  let correct = 0
  let tp = 0
  let fp = 0
  let fn = 0
  let callWins = 0
  let callTotal = 0
  let putWins = 0
  let putTotal = 0
  const preds: { p: number; y: number }[] = []

  for (const s of samples) {
    const p = sigmoid(dot(weights, [1, ...s.features]))
    const pred = p >= 0.5 ? 1 : 0
    if (pred === s.label) correct++
    if (pred === 1 && s.label === 1) tp++
    if (pred === 1 && s.label === 0) fp++
    if (pred === 0 && s.label === 1) fn++
    if (pred === 1) { callTotal++; if (s.label === 1) callWins++ }
    if (pred === 0) { putTotal++; if (s.label === 0) putWins++ }
    preds.push({ p, y: s.label })
  }

  // Expectancy/drawdown in "R units" assuming binary payout 0.8 (typical) — illustrative but computed, not invented.
  // This is still only meaningful with real labeled outcomes.
  const payout = 0.8
  let equity = 0
  let peak = 0
  let maxDd = 0
  for (const s of samples) {
    const p = sigmoid(dot(weights, [1, ...s.features]))
    const pred = p >= 0.5 ? 1 : 0
    equity += pred === s.label ? payout : -1
    if (equity > peak) peak = equity
    const dd = peak - equity
    if (dd > maxDd) maxDd = dd
  }
  const expectancy = samples.length ? equity / samples.length : null

  // Calibration bins
  const bins: { bin: string; predictedAvg: number; actualRate: number; count: number }[] = []
  for (let b = 0; b < 5; b++) {
    const lo = b * 0.2
    const hi = (b + 1) * 0.2
    const inBin = preds.filter((x) => x.p >= lo && (b === 4 ? x.p <= hi : x.p < hi))
    if (inBin.length === 0) continue
    bins.push({
      bin: `${Math.round(lo * 100)}-${Math.round(hi * 100)}%`,
      predictedAvg: inBin.reduce((a, x) => a + x.p, 0) / inBin.length,
      actualRate: inBin.reduce((a, x) => a + x.y, 0) / inBin.length,
      count: inBin.length,
    })
  }

  const accuracy = samples.length ? correct / samples.length : null
  const precision = tp + fp > 0 ? tp / (tp + fp) : null
  const recall = tp + fn > 0 ? tp / (tp + fn) : null
  return {
    samples: samples.length,
    accuracy,
    precision,
    recall,
    winRateCalls: callTotal > 0 ? callWins / callTotal : null,
    winRatePuts: putTotal > 0 ? putWins / putTotal : null,
    expectancy,
    drawdown: maxDd,
    calibrationBins: bins,
  }
}

export function trainModelFromDataset(samples: DatasetSample[]): { model: TrainedLogisticModel | null; error?: string } {
  // Chronological split (no shuffle): 70% train, 15% validation, 15% test
  if (samples.length < 120) {
    return { model: null, error: `Dataset insuficiente para treino confiável (${samples.length} amostras). Mínimo recomendado: 120.` }
  }
  const trainEnd = Math.floor(samples.length * 0.7)
  const valEnd = Math.floor(samples.length * 0.85)
  const train = samples.slice(0, trainEnd)
  const val = samples.slice(trainEnd, valEnd)
  const test = samples.slice(valEnd)
  if (train.length < 60 || test.length < 20) {
    return { model: null, error: 'Split cronológico insuficiente (treino/validação/teste).' }
  }

  const { weights } = trainLogisticRegression(train, 400, 0.03, 0.001)
  const metrics = evaluateModel(weights, test)

  const model: TrainedLogisticModel = {
    type: 'logistic_regression',
    version: 1,
    featureNames: FEATURE_NAMES,
    weights,
    trainedAt: new Date().toISOString(),
    datasetSize: samples.length,
    trainSize: train.length,
    validationSize: val.length,
    testSize: test.length,
    metrics,
    notes: [
      'Modelo de regressão logística treinado localmente (JS puro).',
      'Split cronológico (70/15/15) sem embaralhamento para reduzir vazamento temporal.',
      'Métricas calculadas no conjunto de teste fora da amostra.',
      'Expectativa calculada com payout hipotético de 0.8 (ajustar conforme payout real da corretora).',
      'Sem garantia de desempenho futuro; usar apenas como apoio estatístico.',
    ],
  }
  return { model }
}

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined'
}

export function saveModel(model: TrainedLogisticModel): void {
  if (!hasStorage()) return
  localStorage.setItem(MODEL_STORAGE_KEY, JSON.stringify(model))
}

export function loadModel(): TrainedLogisticModel | null {
  try {
    if (!hasStorage()) return null
    const raw = localStorage.getItem(MODEL_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed?.type !== 'logistic_regression' || !Array.isArray(parsed?.weights)) return null
    return parsed as TrainedLogisticModel
  } catch {
    return null
  }
}

export function saveDataset(samples: DatasetSample[]): void {
  if (!hasStorage()) return
  localStorage.setItem(DATASET_STORAGE_KEY, JSON.stringify(samples))
}

export function loadDataset(): DatasetSample[] {
  try {
    if (!hasStorage()) return []
    const raw = localStorage.getItem(DATASET_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as DatasetSample[]) : []
  } catch {
    return []
  }
}

export function clearModelAndDataset(): void {
  if (!hasStorage()) return
  localStorage.removeItem(MODEL_STORAGE_KEY)
  localStorage.removeItem(DATASET_STORAGE_KEY)
}

export function analyzeML(candles: Candle[]): SpecialistResult & { probability: number | null } {
  const evidences: Evidence[] = []
  const missing: string[] = []
  const reasons: string[] = []

  const fv = extractFeatures(candles)
  if (!fv) {
    return {
      probability: null,
      id: 'ml',
      name: 'IA 08 — ML Estatístico',
      role: 'Classificador estatístico (regressão logística / features de candles)',
      status: 'blocked',
      direction: 'WAIT',
      technicalConfidence: 0,
      dataQuality: 15,
      evidences,
      missing: ['Não foi possível extrair features suficientes (mínimo ~60 candles com indicadores válidos).'],
      justification: 'Features insuficientes para classificação estatística.',
    }
  }

  evidences.push({ label: 'Features extraídas', value: `${fv.features.length}` })
  evidences.push({ label: 'Modelo', value: 'Regressão Logística (JS puro)' })

  const model = loadModel()
  if (!model) {
    reasons.push('Nenhum modelo treinado foi encontrado no ambiente local.')
    reasons.push('O módulo está estruturado para treino real com dados históricos OHLC (split cronológico, sem vazamento).')
    reasons.push('Enquanto não houver treino com dados suficientes, nenhuma probabilidade validada é emitida.')
    evidences.push({ label: 'Estado do modelo', value: 'NÃO TREINADO' })
    missing.push('Modelo não treinado (sem dados históricos OHLC carregados/treinados).')
    return {
      probability: null,
      id: 'ml',
      name: 'IA 08 — ML Estatístico',
      role: 'Classificador estatístico (regressão logística / features de candles)',
      status: 'not_trained',
      direction: 'WAIT',
      technicalConfidence: 0,
      dataQuality: clamp(Math.round((candles.length / 80) * 100), 0, 100),
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { trained: false, featureNames: FEATURE_NAMES },
    }
  }

  // Model exists: produce a real prediction
  const pUp = predictProbability(model, fv.features)
  const pDown = 1 - pUp
  const direction = pUp >= 0.55 ? 'CALL' : pDown >= 0.55 ? 'PUT' : 'WAIT'
  const probability = Math.max(pUp, pDown)

  evidences.push({ label: 'Estado do modelo', value: 'TREINADO (local)' })
  evidences.push({ label: 'Prob. alta (CALL)', value: `${formatNum(pUp * 100, 2)}%` })
  evidences.push({ label: 'Prob. baixa (PUT)', value: `${formatNum(pDown * 100, 2)}%` })
  evidences.push({ label: 'Amostras de treino', value: String(model.trainSize) })
  evidences.push({ label: 'Amostras de teste', value: String(model.testSize) })

  if (model.metrics?.accuracy != null) evidences.push({ label: 'Acurácia (teste)', value: `${formatNum(model.metrics.accuracy * 100, 2)}%` })
  if (model.metrics?.expectancy != null) evidences.push({ label: 'Expectativa (teste, payout 0.8)', value: formatNum(model.metrics.expectancy, 4) })

  reasons.push(`Modelo local treinado em ${model.datasetSize} amostras (split cronológico).`)
  reasons.push(`Probabilidade estimada de alta: ${formatNum(pUp * 100, 2)}%. Probabilidade estimada de baixa: ${formatNum(pDown * 100, 2)}%.`)
  if (direction === 'WAIT') reasons.push('Probabilidade abaixo do limiar mínimo de decisão (55%) — saída WAIT.')
  reasons.push('Esta probabilidade é estatística do modelo local e depende da qualidade/representatividade dos dados de treino.')

  return {
    probability,
    id: 'ml',
    name: 'IA 08 — ML Estatístico',
    role: 'Classificador estatístico (regressão logística / features de candles)',
    status: 'ok',
    direction,
    technicalConfidence: clamp(Math.round(probability * 100), 0, 95),
    dataQuality: clamp(Math.round((candles.length / 80) * 100), 0, 100),
    evidences,
    missing,
    justification: reasons.join(' '),
    meta: { trained: true, pUp, pDown, trainedAt: model.trainedAt, metrics: model.metrics },
  }
}
