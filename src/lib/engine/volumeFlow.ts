import type { Candle, SpecialistResult } from './types'
import { obvProxy, ema, lastValue, prevValue } from './ta'
import { clamp, formatNum } from './utils'

export interface VolumeFlowAnalysis {
  result: SpecialistResult
}

export function analyzeVolumeFlow(candles: Candle[]): VolumeFlowAnalysis {
  const closes = candles.map(c => c.close)
  const ranges = candles.map(c => c.range)
  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []
  let bull = 0
  let bear = 0

  if (candles.length < 10) {
    return {
      result: {
        id: 'volumeFlow', name: 'IA 14 – Fluxo/Volume Proxy', role: 'Pressão compradora/vendedora por range, corpo, pavios e OBV proxy',
        status: 'blocked', direction: 'WAIT', technicalConfidence: 0, dataQuality: 20,
        evidences, missing: ['Poucos candles para fluxo.'], justification: 'Dados insuficientes.'
      }
    }
  }

  const last = candles[candles.length - 1]
  const prev = candles[candles.length - 2]
  const recent5 = candles.slice(-5)
  const recent10 = candles.slice(-10)

  const greenVol = recent5.filter(c => c.color === 'green').reduce((a, c) => a + c.range, 0)
  const redVol = recent5.filter(c => c.color === 'red').reduce((a, c) => a + c.range, 0)
  const totalVol = greenVol + redVol || 0.0001
  const buyPressure = greenVol / totalVol
  const sellPressure = redVol / totalVol

  evidences.push({ label: 'Pressão compra (5 candles)', value: `${formatNum(buyPressure * 100, 1)}%` })
  evidences.push({ label: 'Pressão venda (5 candles)', value: `${formatNum(sellPressure * 100, 1)}%` })

  if (buyPressure >= 0.62) { bull += 1.2; reasons.push('Pressão compradora dominante nos últimos candles.') }
  if (sellPressure >= 0.62) { bear += 1.2; reasons.push('Pressão vendedora dominante nos últimos candles.') }

  // Body dominance
  const avgBody = recent10.reduce((a, c) => a + c.body, 0) / recent10.length
  const avgRange = recent10.reduce((a, c) => a + c.range, 0) / recent10.length || 0.0001
  const bodyRatio = avgBody / avgRange
  evidences.push({ label: 'Body/Range médio (10)', value: `${formatNum(bodyRatio * 100, 1)}%` })
  if (bodyRatio > 0.55) reasons.push('Corpos dominantes (mercado direcional).')
  else reasons.push('Muitos pavios/indecisão (mercado cauteloso).')

  // Last candle pressure
  if (last.color === 'green' && last.body > avgBody * 1.1) { bull += 0.8; reasons.push('Último candle verde com corpo acima da média (agressão compradora).') }
  if (last.color === 'red' && last.body > avgBody * 1.1) { bear += 0.8; reasons.push('Último candle vermelho com corpo acima da média (agressão vendedora).') }

  // Wick rejection
  if (last.lowerWick > last.body * 1.3) { bull += 0.7; reasons.push('Rejeição de baixa forte no último candle.') }
  if (last.upperWick > last.body * 1.3) { bear += 0.7; reasons.push('Rejeição de alta forte no último candle.') }

  // OBV proxy
  const obv = obvProxy(closes, ranges)
  const obvLast = lastValue(obv)
  const obvPrev = prevValue(obv, 1)
  const obvEma = ema(obv.map(v => v ?? 0), 10)
  const obvEmaLast = lastValue(obvEma)
  if (obvLast != null && obvEmaLast != null) {
    evidences.push({ label: 'OBV proxy', value: formatNum(obvLast, 4) })
    if (obvLast > obvEmaLast) { bull += 0.6; reasons.push('OBV proxy acima da média (fluxo comprador).') }
    else { bear += 0.6; reasons.push('OBV proxy abaixo da média (fluxo vendedor).') }
    if (obvPrev != null) {
      if (obvLast > obvPrev) bull += 0.2
      if (obvLast < obvPrev) bear += 0.2
    }
  } else {
    missing.push('OBV proxy indisponível.')
  }

  // Consecutive candles
  let consecGreen = 0, consecRed = 0
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].color === 'green') { if (consecRed > 0) break; consecGreen++; } 
    else if (candles[i].color === 'red') { if (consecGreen > 0) break; consecRed++; }
    else break
  }
  if (consecGreen >= 3) { bull += 0.6; evidences.push({ label: 'Sequência verde', value: String(consecGreen) }); reasons.push(`${consecGreen} candles verdes consecutivos.`) }
  if (consecRed >= 3) { bear += 0.6; evidences.push({ label: 'Sequência vermelha', value: String(consecRed) }); reasons.push(`${consecRed} candles vermelhos consecutivos.`) }

  const diff = Math.abs(bull - bear)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.7) { direction = 'WAIT'; reasons.push('Fluxo sem dominância clara.') }
  else if (bull > bear) direction = 'CALL'
  else direction = 'PUT'

  const dataQuality = clamp(Math.round(candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 50), 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 12), 0, 93)

  return {
    result: {
      id: 'volumeFlow', name: 'IA 14 – Fluxo/Volume Proxy', role: 'Pressão compradora/vendedora (range, corpo, rejeição, OBV proxy)',
      status: 'ok', direction, technicalConfidence, dataQuality, evidences, missing,
      justification: reasons.join(' '),
      meta: { buyPressure, sellPressure, bodyRatio, obv: obvLast, bull, bear }
    }
  }
}
