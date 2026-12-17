import type { Candle, SpecialistResult } from './types'
import { stochastic } from './ta'
import { clamp, formatNum } from './utils'

export interface StochasticAnalysis {
  result: SpecialistResult
  series: ReturnType<typeof stochastic>
}

export function analyzeStochastic(candles: Candle[]): StochasticAnalysis {
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const closes = candles.map((c) => c.close)
  const series = stochastic(highs, lows, closes, 14, 3, 3)
  const last = series[series.length - 1] ?? null
  const prev = series[series.length - 2] ?? null

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (!last) {
    missing.push('Estocástico indisponível (poucos candles).')
    return {
      series,
      result: {
        id: 'stochastic',
        name: 'IA 10 – Estocástico',
        role: 'Estocástico (14,3,3) para sobrecompra/sobrevenda e cruzamentos rápidos',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: Math.min(40, Math.round((candles.length / 25) * 100)),
        evidences,
        missing,
        justification: 'Estocástico não pôde ser calculado com segurança.',
      },
    }
  }

  evidences.push({ label: '%K', value: formatNum(last.k, 2) })
  evidences.push({ label: '%D', value: formatNum(last.d, 2) })
  if (prev) {
    evidences.push({ label: '%K anterior', value: formatNum(prev.k, 2) })
    evidences.push({ label: '%D anterior', value: formatNum(prev.d, 2) })
  }

  let bull = 0
  let bear = 0

  const inOversold = last.k < 20 || last.d < 20
  const inOverbought = last.k > 80 || last.d > 80
  const leavingOversold = prev ? (prev.k <= 20 || prev.d <= 20) && (last.k > prev.k && last.k > last.d) : false
  const leavingOverbought = prev ? (prev.k >= 80 || prev.d >= 80) && (last.k < prev.k && last.k < last.d) : false

  if (inOversold) { reasons.push('Estocástico em região de sobrevenda (<20).'); evidences.push({ label: 'Zona', value: 'Sobrevenda' }) }
  else if (inOverbought) { reasons.push('Estocástico em região de sobrecompra (>80).'); evidences.push({ label: 'Zona', value: 'Sobrecompra' }) }
  else { evidences.push({ label: 'Zona', value: 'Neutra' }) }

  if (leavingOversold) { bull += 2.2; reasons.push('Estocástico saindo da sobrevenda com cruzamento para cima (%K cruzou %D) — gatilho rápido de CALL.') }
  if (leavingOverbought) { bear += 2.2; reasons.push('Estocástico saindo da sobrecompra com cruzamento para baixo (%K cruzou %D) — gatilho rápido de PUT.') }

  if (prev) {
    if (prev.k <= prev.d && last.k > last.d && last.k < 80) { bull += 1.2; reasons.push('Cruzamento bullish %K acima de %D.') }
    if (prev.k >= prev.d && last.k < last.d && last.k > 20) { bear += 1.2; reasons.push('Cruzamento bearish %K abaixo de %D.') }
    if (last.k > prev.k) { bull += 0.3; reasons.push('%K subindo.') }
    if (last.k < prev.k) { bear += 0.3; reasons.push('%K caindo.') }
  }

  // Momentum in mid zone
  if (!inOversold && !inOverbought) {
    if (last.k > last.d && last.k > 50) { bull += 0.5; reasons.push('Estocástico acima de 50 com %K > %D (pressão compradora).') }
    if (last.k < last.d && last.k < 50) { bear += 0.5; reasons.push('Estocástico abaixo de 50 com %K < %D (pressão vendedora).') }
  }

  // Extreme rejection
  if (last.k < 10 && prev && last.k > prev.k) { bull += 0.8; reasons.push('Rejeição extrema em sobrevenda profunda (reversão rápida possível).') }
  if (last.k > 90 && prev && last.k < prev.k) { bear += 0.8; reasons.push('Rejeição extrema em sobrecompra profunda (reversão rápida possível).') }

  const diff = Math.abs(bull - bear)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.6) {
    direction = 'WAIT'
    reasons.push('Estocástico sem gatilho direcional claro.')
  } else if (bull > bear) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  const dataQuality = clamp(Math.round(candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 45), 0, 100)
  const technicalConfidence = clamp(Math.round(44 + diff * 12 + (dataQuality - 50) * 0.1), 0, 94)

  return {
    series,
    result: {
      id: 'stochastic',
      name: 'IA 10 – Estocástico',
      role: 'Estocástico (14,3,3), cruzamentos e zonas extremas para entrada rápida',
      status: 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { k: last.k, d: last.d, bull, bear, inOversold, inOverbought },
    },
  }
}
