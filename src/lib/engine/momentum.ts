import type { Candle, SpecialistResult, VisualIndicatorRecognition } from './types'
import { rsi, lastValue, prevValue } from './ta'
import { clamp, formatNum } from './utils'

export interface MomentumAnalysis {
  result: SpecialistResult
  rsi14Series: Array<number | null>
  rsi7Series: Array<number | null>
}

function findSwingLows(values: number[], lookback = 30): number[] {
  const start = Math.max(1, values.length - lookback)
  const idx: number[] = []
  for (let i = start; i < values.length - 1; i++) {
    if (values[i] < values[i - 1] && values[i] < values[i + 1]) idx.push(i)
  }
  return idx
}

function findSwingHighs(values: number[], lookback = 30): number[] {
  const start = Math.max(1, values.length - lookback)
  const idx: number[] = []
  for (let i = start; i < values.length - 1; i++) {
    if (values[i] > values[i - 1] && values[i] > values[i + 1]) idx.push(i)
  }
  return idx
}

export function analyzeMomentum(candles: Candle[], visual?: VisualIndicatorRecognition | null): MomentumAnalysis {
  const closes = candles.map((c) => c.close)
  const rsi14Series = rsi(closes, 14)
  const rsi7Series = rsi(closes, 7)
  const rsi14 = lastValue(rsi14Series)
  const rsi7 = lastValue(rsi7Series)
  const rsi14Prev = prevValue(rsi14Series, 1)
  const rsi7Prev = prevValue(rsi7Series, 1)

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (rsi14 === null) missing.push('RSI 14 indisponível (poucos candles).')
  if (rsi7 === null) missing.push('RSI 7 indisponível (poucos candles).')
  if (rsi14 !== null) evidences.push({ label: 'RSI 14', value: formatNum(rsi14, 2) })
  if (rsi7 !== null) evidences.push({ label: 'RSI 7 (rápido)', value: formatNum(rsi7, 2) })

  let bullPoints = 0
  let bearPoints = 0

  if (rsi14 !== null) {
    if (rsi14 < 30) {
      reasons.push('RSI 14 em sobrevenda (< 30).')
      // not automatic call; only a context
      evidences.push({ label: 'Zona RSI 14', value: 'Sobrevenda' })
    } else if (rsi14 > 70) {
      reasons.push('RSI 14 em sobrecompra (> 70).')
      evidences.push({ label: 'Zona RSI 14', value: 'Sobrecompra' })
    } else {
      evidences.push({ label: 'Zona RSI 14', value: 'Neutra' })
    }

    if (rsi14Prev !== null) {
      const delta = rsi14 - rsi14Prev
      if (delta > 0.5) { bullPoints += 1; reasons.push('RSI 14 subindo (momentum comprador aumentando).') }
      else if (delta < -0.5) { bearPoints += 1; reasons.push('RSI 14 caindo (momentum vendedor aumentando).') }
      else reasons.push('RSI 14 praticamente estável.')

      // Leaving oversold/overbought
      if (rsi14Prev < 30 && rsi14 >= 30) { bullPoints += 1.5; reasons.push('RSI 14 saindo da sobrevenda (possível recuperação).') }
      if (rsi14Prev > 70 && rsi14 <= 70) { bearPoints += 1.5; reasons.push('RSI 14 saindo da sobrecompra (possível perda de força compradora).') }
      if (rsi14Prev <= 35 && rsi14 > rsi14Prev && rsi14 < 50) { bullPoints += 0.5; reasons.push('RSI 14 recovering from low zone.') }
      if (rsi14Prev >= 65 && rsi14 < rsi14Prev && rsi14 > 50) { bearPoints += 0.5; reasons.push('RSI 14 recuando a partir de zona alta.') }
    }
  }

  if (rsi7 !== null && rsi7Prev !== null) {
    const delta7 = rsi7 - rsi7Prev
    if (delta7 > 0.5) { bullPoints += 0.5; reasons.push('RSI 7 (rápido) confirma aceleração para cima.') }
    else if (delta7 < -0.5) { bearPoints += 0.5; reasons.push('RSI 7 (rápido) confirma aceleração para baixo.') }
  }

  // Divergence detection (simple)
  let bullishDivergence = false
  let bearishDivergence = false
  const lookback = 35
  const closesSliceStart = Math.max(0, closes.length - lookback)
  const closesSlice = closes.slice(closesSliceStart)
  const rsiSlice = rsi14Series.slice(closesSliceStart).map((v) => v ?? 50)

  if (closesSlice.length >= 10) {
    const lows = findSwingLows(closesSlice, lookback)
    const highs = findSwingHighs(closesSlice, lookback)

    if (lows.length >= 2) {
      const a = lows[lows.length - 2]
      const b = lows[lows.length - 1]
      if (closesSlice[b] < closesSlice[a] && rsiSlice[b] > rsiSlice[a] + 1) {
        bullishDivergence = true
        bullPoints += 2
        reasons.push('Possível divergência de alta: preço fez fundo mais baixo enquanto RSI fez fundo mais alto.')
      }
    }
    if (highs.length >= 2) {
      const a = highs[highs.length - 2]
      const b = highs[highs.length - 1]
      if (closesSlice[b] > closesSlice[a] && rsiSlice[b] < rsiSlice[a] - 1) {
        bearishDivergence = true
        bearPoints += 2
        reasons.push('Possível divergência de baixa: preço fez topo mais alto enquanto RSI fez topo mais baixo.')
      }
    }
  }

  evidences.push({ label: 'Divergência de alta', value: bullishDivergence ? 'Detectada (heurística)' : 'Não detectada' })
  evidences.push({ label: 'Divergência de baixa', value: bearishDivergence ? 'Detectada (heurística)' : 'Não detectada' })

  // Visual RSI recognition (complementary; NO numeric RSI fabricated from pixels)
  if (visual) {
    const rv = visual.rsiVisual
    const rsiLine = visual.indicators.find((i) => i.indicator === 'RSI')
    const obLine = visual.indicators.find((i) => i.indicator === 'RSI_OB')
    const osLine = visual.indicators.find((i) => i.indicator === 'RSI_OS')
    if (rsiLine?.status !== 'NAO_IDENTIFICADO') {
      evidences.push({ label: 'RSI visual (linha)', value: `${rsiLine?.status ?? 'N/D'}${rsiLine?.detectedColor ? ` (${rsiLine.detectedColor})` : ''}` })
    } else {
      missing.push('Linha RSI não identificada visualmente no painel (usando RSI calculado pelos candles extraídos quando disponível).')
    }
    if (obLine && obLine.status !== 'NAO_IDENTIFICADO') evidences.push({ label: 'Linha sobrecompra (70) visual', value: obLine.status })
    if (osLine && osLine.status !== 'NAO_IDENTIFICADO') evidences.push({ label: 'Linha sobrevenda (30) visual', value: osLine.status })

    if (rv.rsiLineDetected) {
      const posMap: Record<string, string> = { above_70: 'Acima de 70 (sobrecompra)', near_70: 'Próximo de 70', between: 'Entre 30 e 70', near_30: 'Próximo de 30', below_30: 'Abaixo de 30 (sobrevenda)', unknown: 'Indeterminada' }
      evidences.push({ label: 'Posição visual do RSI', value: posMap[rv.position] ?? rv.position })
      evidences.push({ label: 'Direção visual do RSI', value: rv.direction === 'up' ? 'Subindo' : rv.direction === 'down' ? 'Caindo' : rv.direction === 'flat' ? 'Estável' : 'Indeterminada' })
      reasons.push(`RSI visual: posição ${posMap[rv.position] ?? rv.position}, direção ${rv.direction}.`)

      if (rv.direction === 'up') { bullPoints += 0.4; reasons.push('RSI visual subindo (confirmação visual de momentum).') }
      if (rv.direction === 'down') { bearPoints += 0.4; reasons.push('RSI visual caindo (confirmação visual de momentum).') }
      if (rv.leavingOversold) { bullPoints += 0.8; reasons.push('RSI visual saindo de região de sobrevenda/30.') }
      if (rv.leavingOverbought) { bearPoints += 0.8; reasons.push('RSI visual saindo de região de sobrecompra/70.') }

      if (rv.position === 'below_30' && rv.direction !== 'up') reasons.push('RSI visual em sobrevenda, mas sem confirmação visual de recuperação (não antecipar CALL).')
      if (rv.position === 'above_70' && rv.direction !== 'down') reasons.push('RSI visual em sobrecompra, mas sem confirmação visual de perda de força (não antecipar PUT).')
    }
  }

  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (rsi14 === null && !(visual?.rsiVisual.rsiLineDetected)) {
    direction = 'WAIT'
  } else if (diff < 0.8) {
    direction = 'WAIT'
    reasons.push('Momentum sem confirmação direcional suficiente.')
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  // IMPORTANT: do not auto-interpret overbought/oversold as signal.
  if (rsi14 !== null && rsi14 < 30 && direction === 'PUT') {
    reasons.push('RSI está em sobrevenda, mas a direção do momentum ainda não confirmou reversão para CALL; sinal não deve ser antecipado.')
  }
  if (rsi14 !== null && rsi14 > 70 && direction === 'CALL') {
    reasons.push('RSI está em sobrecompra, mas a direção do momentum ainda não confirmou reversão para PUT; sinal não deve ser antecipado.')
  }

  const dataQuality = clamp(Math.round((candles.length >= 30 ? 95 : candles.length >= 20 ? 70 : 35) - missing.length * 15), 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 11 + (dataQuality - 50) * 0.15), 0, 92)

  return {
    rsi14Series,
    rsi7Series,
    result: {
      id: 'momentum',
      name: 'IA 03 — Momentum (RSI)',
      role: 'RSI 14/7, sobrecompra/sobrevenda, divergências e direção do momentum',
      status: (rsi14 === null && !(visual?.rsiVisual.rsiLineDetected)) ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { rsi14, rsi7, rsi14Prev, bullishDivergence, bearishDivergence, bullPoints, bearPoints, rsiVisual: visual?.rsiVisual ?? null },
    },
  }
}
