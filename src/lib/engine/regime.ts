import type { Candle, SpecialistResult, Evidence } from './types'
import { atr, adx, bollingerBands, ema, linearRegressionSlope, lastValue } from './ta'
import { clamp, formatNum } from './utils'

export interface RegimeAnalysis {
  result: SpecialistResult
  atr14: number | null
  adx14: number | null
}

export function analyzeRegime(candles: Candle[]): RegimeAnalysis {
  const evidences: Evidence[] = []
  const missing: string[] = []
  const reasons: string[] = []

  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)

  const atrSeries = atr(highs, lows, closes, 14)
  const adxSeries = adx(highs, lows, closes, 14)
  const bbSeries = bollingerBands(closes, 20, 2)
  const ema20 = ema(closes, 20)
  const ema50 = ema(closes, 50)

  const atr14 = lastValue(atrSeries)
  const adx14 = lastValue(adxSeries)
  const bb = bbSeries[bbSeries.length - 1] ?? null
  const ema20Last = lastValue(ema20)
  const ema50Last = lastValue(ema50)
  const linSlope = linearRegressionSlope(closes, Math.min(20, closes.length))
  const close = closes[closes.length - 1]

  if (atr14 === null) missing.push('ATR 14 indisponível.')
  if (adx14 === null) missing.push('ADX 14 indisponível (pode exigir mais candles).')
  if (!bb) missing.push('Bandwidth de Bollinger indisponível.')

  if (atr14 !== null) evidences.push({ label: 'ATR 14', value: formatNum(atr14, 5) })
  if (adx14 !== null) evidences.push({ label: 'ADX 14', value: formatNum(adx14, 2) })
  if (bb) evidences.push({ label: 'BB Bandwidth', value: formatNum(bb.bandwidth, 4) })

  // Volatility classification
  const recentRanges = candles.slice(-20).map((c) => c.range)
  const avgRange = recentRanges.length ? recentRanges.reduce((a, b) => a + b, 0) / recentRanges.length : 0
  const lastRange = candles[candles.length - 1]?.range ?? 0
  const relVol = avgRange > 0 ? lastRange / avgRange : 1

  const bw = bb?.bandwidth ?? 0
  const highVol = (bb ? bw > 3.5 : false) || relVol > 1.8
  const lowVol = (bb ? bw < 0.8 : false) || relVol < 0.45

  // Trend strength
  const adxStrong = adx14 !== null && adx14 >= 25
  const adxWeak = adx14 !== null && adx14 < 20
  const emaAlignedBull = ema20Last !== null && ema50Last !== null && ema20Last > ema50Last
  const emaAlignedBear = ema20Last !== null && ema50Last !== null && ema20Last < ema50Last
  const slopeStrong = linSlope !== null && Math.abs(linSlope) > 0.0012
  const slopeWeak = linSlope !== null && Math.abs(linSlope) < 0.0004

  let regimeLabel = 'Transição / indefinido'
  let avoid = false
  let avoidReason = ''

  if (highVol && !adxStrong) {
    regimeLabel = 'Mercado altamente volátil / instável'
    avoid = true
    avoidReason = 'Volatilidade alta sem tendência clara (risco de ruído).'
  } else if (lowVol && adxWeak) {
    regimeLabel = 'Mercado com baixa volatilidade / consolidação'
    avoid = true
    avoidReason = 'Baixa volatilidade e baixa força direcional (consolidação).'
  } else if (adxStrong && (emaAlignedBull || emaAlignedBear) && slopeStrong) {
    regimeLabel = emaAlignedBull ? 'Tendência forte de alta' : 'Tendência forte de baixa'
  } else if ((emaAlignedBull || emaAlignedBear) && !adxWeak) {
    regimeLabel = emaAlignedBull ? 'Tendência fraca/moderada de alta' : 'Tendência fraca/moderada de baixa'
  } else if (adxWeak && slopeWeak) {
    regimeLabel = 'Mercado lateral'
    avoid = true
    avoidReason = 'Mercado lateral sem direção definida.'
  } else {
    regimeLabel = 'Região de transição'
    avoid = true
    avoidReason = 'Condição de transição: sinais tendem a ter baixa confiabilidade.'
  }

  reasons.push(`Regime identificado: ${regimeLabel}.`)
  if (highVol) reasons.push('Volatilidade relativa elevada.')
  if (lowVol) reasons.push('Volatilidade relativa comprimida.')
  if (adx14 !== null) reasons.push(adxStrong ? 'ADX indica força direcional.' : adxWeak ? 'ADX baixo indica falta de força direcional.' : 'ADX em zona intermediária.')
  if (linSlope !== null) reasons.push(`Inclinação linear (20 candles): ${formatNum(linSlope, 6)}.`)
  if (avoid) reasons.push(`Condição de cautela: ${avoidReason}`)

  evidences.push({ label: 'Regime', value: regimeLabel })
  evidences.push({ label: 'Evitar operação', value: avoid ? 'Sim' : 'Não' })
  if (avoid) evidences.push({ label: 'Motivo de cautela', value: avoidReason })

  // Directional hint (weak) - regime is more of a filter than a signal
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (!avoid) {
    if (emaAlignedBull && (linSlope ?? 0) > 0) direction = 'CALL'
    else if (emaAlignedBear && (linSlope ?? 0) < 0) direction = 'PUT'
  }

  const dataQuality = clamp(Math.round((candles.length >= 40 ? 95 : candles.length >= 25 ? 70 : 40) - missing.length * 10), 0, 100)
  const technicalConfidence = clamp(Math.round(avoid ? 35 : 55 + (adx14 ? Math.min(adx14, 40) : 0) * 0.6), 0, 90)

  return {
    atr14,
    adx14,
    result: {
      id: 'regime',
      name: 'IA 07 — Regime de Mercado',
      role: 'Classificação de tendência/volatilidade e filtro de condições ruins',
      status: candles.length < 20 ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { regimeLabel, avoid, avoidReason, highVol, lowVol, adx14, atr14, bw, linSlope },
    },
  }
}
