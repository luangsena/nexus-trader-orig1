import type { Candle, SpecialistResult } from './types'
import { cci, williamsR, vwapProxy, roc, lastValue, prevValue } from './ta'
import { clamp, formatNum } from './utils'

export interface AdvancedMomentumAnalysis {
  result: SpecialistResult
}

export function analyzeAdvancedMomentum(candles: Candle[]): AdvancedMomentumAnalysis {
  const highs = candles.map(c => c.high)
  const lows = candles.map(c => c.low)
  const closes = candles.map(c => c.close)

  const cciSeries = cci(highs, lows, closes, 20)
  const wrSeries = williamsR(highs, lows, closes, 14)
  const vwapSeries = vwapProxy(highs, lows, closes, 20)
  const roc5 = roc(closes, 5)

  const cciLast = lastValue(cciSeries)
  const cciPrev = prevValue(cciSeries, 1)
  const wrLast = lastValue(wrSeries)
  const wrPrev = prevValue(wrSeries, 1)
  const vwapLast = lastValue(vwapSeries)
  const vwapPrev = prevValue(vwapSeries, 1)
  const rocLast = lastValue(roc5)
  const rocPrev = prevValue(roc5, 1)
  const price = closes[closes.length - 1]

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []
  let bull = 0
  let bear = 0

  if (cciLast == null) missing.push('CCI(20) indisponível.')
  else {
    evidences.push({ label: 'CCI (20)', value: formatNum(cciLast, 2) })
    if (cciLast > 100) { bull += 0.8; reasons.push('CCI acima de +100 (força compradora).') }
    if (cciLast < -100) { bear += 0.8; reasons.push('CCI abaixo de -100 (força vendedora).') }
    if (cciPrev != null) {
      if (cciPrev <= -100 && cciLast > cciPrev) { bull += 1.2; reasons.push('CCI saindo de zona vendida extrema.') }
      if (cciPrev >= 100 && cciLast < cciPrev) { bear += 1.2; reasons.push('CCI saindo de zona comprada extrema.') }
      if (cciPrev <= 0 && cciLast > 0) { bull += 0.8; reasons.push('CCI cruzou acima de zero.') }
      if (cciPrev >= 0 && cciLast < 0) { bear += 0.8; reasons.push('CCI cruzou abaixo de zero.') }
    }
  }

  if (wrLast == null) missing.push('Williams %R indisponível.')
  else {
    evidences.push({ label: 'Williams %R (14)', value: formatNum(wrLast, 2) })
    if (wrLast < -80) { bull += 0.6; reasons.push('Williams %R em sobrevenda (potencial reação).') }
    if (wrLast > -20) { bear += 0.6; reasons.push('Williams %R em sobrecompra (potencial reação).') }
    if (wrPrev != null) {
      if (wrPrev <= -80 && wrLast > wrPrev) { bull += 1.0; reasons.push('Williams %R saindo de sobrevenda.') }
      if (wrPrev >= -20 && wrLast < wrPrev) { bear += 1.0; reasons.push('Williams %R saindo de sobrecompra.') }
    }
  }

  if (vwapLast == null || price == null) missing.push('VWAP proxy indisponível.')
  else {
    evidences.push({ label: 'VWAP proxy (20)', value: formatNum(vwapLast, 5) })
    evidences.push({ label: 'Preço vs VWAP', value: price >= vwapLast ? 'Acima' : 'Abaixo' })
    if (price > vwapLast) { bull += 0.7; reasons.push('Preço acima do VWAP proxy (pressão compradora).') }
    else { bear += 0.7; reasons.push('Preço abaixo do VWAP proxy (pressão vendedora).') }
    if (vwapPrev != null) {
      if (vwapLast > vwapPrev) { bull += 0.2; reasons.push('VWAP proxy inclinando para cima.') }
      else if (vwapLast < vwapPrev) { bear += 0.2; reasons.push('VWAP proxy inclinando para baixo.') }
    }
  }

  if (rocLast == null) missing.push('ROC(5) indisponível.')
  else {
    evidences.push({ label: 'ROC (5)', value: `${formatNum(rocLast, 3)}%` })
    if (rocLast > 0.05) { bull += 0.5; reasons.push('ROC positivo (momentum de alta).') }
    if (rocLast < -0.05) { bear += 0.5; reasons.push('ROC negativo (momentum de baixa).') }
    if (rocPrev != null) {
      if (rocLast > rocPrev) bull += 0.2
      if (rocLast < rocPrev) bear += 0.2
    }
  }

  const diff = Math.abs(bull - bear)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.7) { direction = 'WAIT'; reasons.push('Momentum avançado sem vantagem clara.') }
  else if (bull > bear) direction = 'CALL'
  else direction = 'PUT'

  const dataQuality = clamp(Math.round(candles.length >= 60 ? 95 : candles.length >= 30 ? 75 : 45) - missing.length * 8, 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 11 + (dataQuality - 50) * 0.1), 0, 94)

  return {
    result: {
      id: 'advancedMomentum',
      name: 'IA 13 – Momentum Avançado',
      role: 'CCI, Williams %R, VWAP proxy e ROC para confirmação de entrada',
      status: missing.length >= 3 ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { cci: cciLast, williamsR: wrLast, vwap: vwapLast, roc5: rocLast, bull, bear },
    },
  }
}
