import type { Candle, SpecialistResult, VisualIndicatorRecognition } from './types'
import { bollingerBands, lastValue } from './ta'
import { clamp, formatNum } from './utils'

export interface BollingerAnalysis {
  result: SpecialistResult
  series: ReturnType<typeof bollingerBands>
}

export function analyzeBollinger(candles: Candle[], visual?: VisualIndicatorRecognition | null): BollingerAnalysis {
  const closes = candles.map((c) => c.close)
  const series = bollingerBands(closes, 20, 2)
  const altSeries = bollingerBands(closes, 20, 2.5)
  const last = series[series.length - 1] ?? null
  const prev = series[series.length - 2] ?? null
  const lastAlt = altSeries[altSeries.length - 1] ?? null
  const candle = candles[candles.length - 1]
  const prevCandle = candles[candles.length - 2]

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (!last || !candle) {
    missing.push('Bandas de Bollinger indisponíveis (poucos candles).')
    return {
      series,
      result: {
        id: 'bollinger',
        name: 'IA 04 — Bollinger Bands',
        role: 'Volatilidade, toque/rejeição nas bandas, squeeze e expansão',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing,
        justification: 'Bandas de Bollinger não puderam ser calculadas com segurança.',
      },
    }
  }

  evidences.push({ label: 'Banda superior (20,2)', value: formatNum(last.upper, 4) })
  evidences.push({ label: 'Banda média (20)', value: formatNum(last.middle, 4) })
  evidences.push({ label: 'Banda inferior (20,2)', value: formatNum(last.lower, 4) })
  evidences.push({ label: '%B', value: formatNum(last.percentB, 3) })
  evidences.push({ label: 'Bandwidth', value: formatNum(last.bandwidth, 4) })
  if (lastAlt) {
    evidences.push({ label: 'Bandas alt. (20,2.5)', value: `${formatNum(lastAlt.lower, 4)} / ${formatNum(lastAlt.upper, 4)}` })
  }

  const close = candle.close
  const high = candle.high
  const low = candle.low
  const range = Math.max(candle.range, 0.0001)

  const touchedUpper = high >= last.upper
  const touchedLower = low <= last.lower
  const closedAboveUpper = close > last.upper
  const closedBelowLower = close < last.lower
  const closedInside = close <= last.upper && close >= last.lower

  const prevTouchedUpper = prevCandle && prev ? prevCandle.high >= prev.upper : false
  const prevTouchedLower = prevCandle && prev ? prevCandle.low <= prev.lower : false
  const prevClosedOutsideUpper = prevCandle && prev ? prevCandle.close > prev.upper : false
  const prevClosedOutsideLower = prevCandle && prev ? prevCandle.close < prev.lower : false

  let bullPoints = 0
  let bearPoints = 0

  // Squeeze/expansion
  const recentBandwidths = series.slice(-10).map((v) => v?.bandwidth).filter((v): v is number => typeof v === 'number')
  const avgBandwidth = recentBandwidths.length ? recentBandwidths.reduce((a, b) => a + b, 0) / recentBandwidths.length : last.bandwidth
  const squeeze = last.bandwidth < avgBandwidth * 0.75
  const expansion = last.bandwidth > avgBandwidth * 1.25
  if (squeeze) reasons.push('Bandas contraídas (squeeze): volatilidade comprimida, possível movimento forte pode ocorrer.')
  if (expansion) reasons.push('Bandas expandidas: volatilidade elevada; rompimentos podem ser continuação, não reversão automática.')
  if (!squeeze && !expansion) reasons.push('Volatilidade das bandas em faixa intermediária.')

  // Touch/rejection/re-entry logic
  const upperRejection = touchedUpper && close < last.upper && (high - Math.max(candle.open, candle.close)) > range * 0.25
  const lowerRejection = touchedLower && close > last.lower && (Math.min(candle.open, candle.close) - low) > range * 0.25

  if (touchedUpper) reasons.push('Preço tocou/rompeu a banda superior.')
  if (touchedLower) reasons.push('Preço tocou/rompeu a banda inferior.')

  if (upperRejection) {
    bearPoints += 1.5
    reasons.push('Rejeição na banda superior: candle tocou a região superior e mostrou rejeição (sombra superior relevante / fechamento para dentro).')
  }
  if (lowerRejection) {
    bullPoints += 1.5
    reasons.push('Rejeição na banda inferior: candle tocou a região inferior e mostrou rejeição (sombra inferior relevante / fechamento para dentro).')
  }

  // Return inside after outside
  if (prevClosedOutsideUpper && closedInside && close < (prevCandle?.close ?? close)) {
    bearPoints += 1.2
    reasons.push('Preço retornou para dentro da banda superior após fechar fora (possível exaustão de alta).')
  }
  if (prevClosedOutsideLower && closedInside && close > (prevCandle?.close ?? close)) {
    bullPoints += 1.2
    reasons.push('Preço retornou para dentro da banda inferior após fechar fora (possível exaustão de baixa).')
  }

  // Continuation / walking the band (do not treat as reversal)
  const strongBullBody = candle.color === 'green' && candle.body > range * 0.55
  const strongBearBody = candle.color === 'red' && candle.body > range * 0.55
  if (touchedUpper && strongBullBody && close >= last.upper * 0.999) {
    bullPoints += 0.5
    reasons.push('Toque na banda superior com candle forte de alta pode indicar continuação (walking the band), não reversão automática.')
  }
  if (touchedLower && strongBearBody && close <= last.lower * 1.001) {
    bearPoints += 0.5
    reasons.push('Toque na banda inferior com candle forte de baixa pode indicar continuação, não reversão automática.')
  }

  // Middle band context
  if (close > last.middle) {
    reasons.push('Preço acima da banda média (viés comprador no contexto das bandas).')
  } else if (close < last.middle) {
    reasons.push('Preço abaixo da banda média (viés vendedor no contexto das bandas).')
  }

  if (prevTouchedUpper && !touchedUpper && close < last.middle) {
    bearPoints += 0.3
    reasons.push('Preço se afastou da banda superior em direção à média.')
  }
  if (prevTouchedLower && !touchedLower && close > last.middle) {
    bullPoints += 0.3
    reasons.push('Preço se afastou da banda inferior em direção à média.')
  }

  // Visual Bollinger recognition (complementary evidence from color/geometry)
  if (visual) {
    const vb = visual.bollingerVisual
    const upperLine = visual.indicators.find((i) => i.indicator === 'BB_UPPER')
    const middleLine = visual.indicators.find((i) => i.indicator === 'BB_MIDDLE')
    const lowerLine = visual.indicators.find((i) => i.indicator === 'BB_LOWER')
    const bbVisualCount = [upperLine, middleLine, lowerLine].filter((l) => l && l.status !== 'NAO_IDENTIFICADO').length
    if (bbVisualCount > 0) {
      evidences.push({ label: 'BB reconhecidas visualmente', value: [upperLine, middleLine, lowerLine].filter((l) => l && l.status !== 'NAO_IDENTIFICADO').map((l) => `${l!.name} (${l!.status})`).join(', ') })
      reasons.push(`Reconhecimento visual de Bollinger: ${bbVisualCount}/3 linhas identificadas.`)
    } else {
      missing.push('Bandas de Bollinger não identificadas visualmente por cor/posição (usando BB calculada pelos candles extraídos).')
    }

    if (vb.rejectionLower) { bullPoints += 0.8; reasons.push('Visual: rejeição na banda inferior (preço tocou/região inferior e fechou para dentro).') }
    if (vb.rejectionUpper) { bearPoints += 0.8; reasons.push('Visual: rejeição na banda superior (preço tocou/região superior e fechou para dentro).') }
    if (vb.priceOutsideLower && !vb.rejectionLower) { reasons.push('Visual: preço fora/abaixo da banda inferior (pode ser continuação ou exaustão; precisa confirmação).') }
    if (vb.priceOutsideUpper && !vb.rejectionUpper) { reasons.push('Visual: preço fora/acima da banda superior (pode ser continuação ou exaustão; precisa confirmação).') }
    if (vb.walkingLower) { bearPoints += 0.2; reasons.push('Visual: preço caminhando junto à banda inferior (continuação baixista possível).') }
    if (vb.walkingUpper) { bullPoints += 0.2; reasons.push('Visual: preço caminhando junto à banda superior (continuação altista possível).') }
    if (vb.squeeze === true) { reasons.push('Visual: possível squeeze/contração das bandas.'); }
    if (vb.expansion === true) { reasons.push('Visual: possível expansão das bandas.'); }
    if (vb.priceNearUpper) evidences.push({ label: 'Visual: preço perto banda superior', value: 'Sim' })
    if (vb.priceNearLower) evidences.push({ label: 'Visual: preço perto banda inferior', value: 'Sim' })
  }

  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.8) {
    direction = 'WAIT'
    reasons.push('Sem sinal de reversão/continuação suficientemente claro pelas bandas.')
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  // Safety: no automatic entry on touch alone
  if ((touchedUpper || touchedLower) && diff < 1.2) {
    reasons.push('Toque na banda sozinho não é gatilho; é necessária confirmação adicional (rejeição/retorno/estrutura).')
  }

  const dataQuality = clamp(Math.round(candles.length >= 30 ? 95 : candles.length >= 20 ? 75 : 35), 0, 100)
  const technicalConfidence = clamp(Math.round(44 + diff * 12 + (dataQuality - 50) * 0.15), 0, 92)

  evidences.push({ label: 'Toque banda superior', value: touchedUpper ? 'Sim' : 'Não' })
  evidences.push({ label: 'Toque banda inferior', value: touchedLower ? 'Sim' : 'Não' })
  evidences.push({ label: 'Squeeze', value: squeeze ? 'Sim' : 'Não' })
  evidences.push({ label: 'Expansão', value: expansion ? 'Sim' : 'Não' })

  return {
    series,
    result: {
      id: 'bollinger',
      name: 'IA 04 — Bollinger Bands',
      role: 'Volatilidade, rejeição nas bandas e contexto de continuação/reversão',
      status: 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { upper: last.upper, middle: last.middle, lower: last.lower, percentB: last.percentB, bandwidth: last.bandwidth, touchedUpper, touchedLower, upperRejection, lowerRejection, squeeze, expansion, visual: visual?.bollingerVisual ?? null },
    },
  }
}
