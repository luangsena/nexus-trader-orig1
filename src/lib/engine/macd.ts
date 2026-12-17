import type { Candle, SpecialistResult } from './types'
import { macd } from './ta'
import { clamp, formatNum } from './utils'

export interface MacdAnalysis {
  result: SpecialistResult
  series: ReturnType<typeof macd>
}

export function analyzeMacd(candles: Candle[]): MacdAnalysis {
  const closes = candles.map((c) => c.close)
  const series = macd(closes, 12, 26, 9)
  const last = series[series.length - 1] ?? null
  const prev = series[series.length - 2] ?? null
  const prev2 = series[series.length - 3] ?? null

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (!last) {
    missing.push('MACD indisponível (poucos candles para EMA 12/26/9).')
    return {
      series,
      result: {
        id: 'macd',
        name: 'IA 09 – MACD',
        role: 'Convergência/divergência de médias (MACD, sinal e histograma)',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: Math.min(40, Math.round((candles.length / 40) * 100)),
        evidences,
        missing,
        justification: 'MACD não pôde ser calculado com segurança.',
      },
    }
  }

  evidences.push({ label: 'MACD', value: formatNum(last.macd, 5) })
  evidences.push({ label: 'Sinal', value: formatNum(last.signal, 5) })
  evidences.push({ label: 'Histograma', value: formatNum(last.histogram, 5) })
  if (prev) evidences.push({ label: 'Histograma anterior', value: formatNum(prev.histogram, 5) })

  let bull = 0
  let bear = 0

  // Histogram direction (momentum)
  if (prev) {
    const delta = last.histogram - prev.histogram
    if (last.histogram > 0 && delta > 0) { bull += 1.5; reasons.push('Histograma MACD positivo e crescente (momentum comprador acelerando).') }
    else if (last.histogram > 0 && delta < 0) { bull += 0.4; reasons.push('Histograma MACD positivo, mas perdendo força.') }
    else if (last.histogram < 0 && delta < 0) { bear += 1.5; reasons.push('Histograma MACD negativo e caindo (momentum vendedor acelerando).') }
    else if (last.histogram < 0 && delta > 0) { bear += 0.4; reasons.push('Histograma MACD negativo, mas perdendo força de queda.') }

    // Zero line / cross
    if (prev.histogram <= 0 && last.histogram > 0) { bull += 2; reasons.push('Cruzamento bullish do MACD (histograma cruzou para cima do zero).') }
    if (prev.histogram >= 0 && last.histogram < 0) { bear += 2; reasons.push('Cruzamento bearish do MACD (histograma cruzou para baixo do zero).') }

    // MACD line vs signal
    if (prev.macd <= prev.signal && last.macd > last.signal) { bull += 1.2; reasons.push('Linha MACD cruzou acima da linha de sinal.') }
    if (prev.macd >= prev.signal && last.macd < last.signal) { bear += 1.2; reasons.push('Linha MACD cruzou abaixo da linha de sinal.') }
  }

  // Position relative to zero line
  if (last.macd > 0 && last.signal > 0) { bull += 0.4; reasons.push('MACD e sinal acima de zero (viés comprador).') }
  if (last.macd < 0 && last.signal < 0) { bear += 0.4; reasons.push('MACD e sinal abaixo de zero (viés vendedor).') }

  // Acceleration (2 bars)
  if (prev && prev2) {
    const d1 = prev.histogram - prev2.histogram
    const d2 = last.histogram - prev.histogram
    if (d2 > 0 && d1 > 0) { bull += 0.5; reasons.push('Aceleração positiva do histograma por 2 barras.') }
    if (d2 < 0 && d1 < 0) { bear += 0.5; reasons.push('Aceleração negativa do histograma por 2 barras.') }
  }

  const diff = Math.abs(bull - bear)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.6) {
    direction = 'WAIT'
    reasons.push('MACD sem vantagem direcional clara no momento.')
  } else if (bull > bear) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  const dataQuality = clamp(Math.round(candles.length >= 60 ? 95 : candles.length >= 40 ? 75 : 45), 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 12 + (dataQuality - 50) * 0.1), 0, 93)

  return {
    series,
    result: {
      id: 'macd',
      name: 'IA 09 – MACD',
      role: 'MACD (12,26,9), cruzamentos, histograma e aceleração',
      status: 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { macd: last.macd, signal: last.signal, histogram: last.histogram, bull, bear },
    },
  }
}
