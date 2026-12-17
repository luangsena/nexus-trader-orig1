import type { Candle, SpecialistResult, VisualIndicatorRecognition } from './types'
import { ema, lastValue, prevValue, slope, linearRegressionSlope } from './ta'
import { clamp, formatNum } from './utils'

export interface TrendAnalysis {
  result: SpecialistResult
  closes: number[]
  ema20Series: Array<number | null>
  ema50Series: Array<number | null>
  ema100Series: Array<number | null>
}

export function analyzeTrend(candles: Candle[], visual?: VisualIndicatorRecognition | null): TrendAnalysis {
  const closes = candles.map((c) => c.close)
  const ema9Series = ema(closes, 9)
  const ema20Series = ema(closes, 20)
  const ema50Series = ema(closes, 50)
  const ema100Series = ema(closes, 100)

  const ema9 = lastValue(ema9Series)
  const ema20 = lastValue(ema20Series)
  const ema50 = lastValue(ema50Series)
  const ema100 = lastValue(ema100Series)
  const ema20Prev = prevValue(ema20Series, 1)
  const ema50Prev = prevValue(ema50Series, 1)
  const slope9 = slope(ema9Series, 3)
  const slope20 = slope(ema20Series, 4)
  const slope50 = slope(ema50Series, 4)
  const price = closes[closes.length - 1] ?? null
  const pricePrev = closes[closes.length - 2] ?? null
  const linSlope = linearRegressionSlope(closes, Math.min(20, closes.length))

  const evidences: SpecialistResult['evidences'] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (price === null) missing.push('Preço de fechamento indisponível.')
  if (ema20 === null) missing.push('EMA 20 indisponível (poucos candles).')
  if (ema50 === null) missing.push('EMA 50 indisponível (poucos candles).')
  if (ema100 === null) missing.push('EMA 100 indisponível (poucos candles) — usada apenas como contexto alternativo.')

  if (ema9 !== null) evidences.push({ label: 'EMA 9', value: formatNum(ema9, 4), detail: slope9 !== null ? `Inclinação: ${formatNum(slope9, 6)}` : undefined })
  if (ema20 !== null) evidences.push({ label: 'EMA 20', value: formatNum(ema20, 4), detail: slope20 !== null ? `Inclinação: ${formatNum(slope20, 6)}` : undefined })
  if (ema50 !== null) evidences.push({ label: 'EMA 50', value: formatNum(ema50, 4), detail: slope50 !== null ? `Inclinação: ${formatNum(slope50, 6)}` : undefined })
  if (ema100 !== null) evidences.push({ label: 'EMA 100', value: formatNum(ema100, 4) })
  if (price !== null) evidences.push({ label: 'Preço (close normalizado)', value: formatNum(price, 4) })

  let bullPoints = 0
  let bearPoints = 0

  if (price !== null && ema20 !== null) {
    if (price > ema20) { bullPoints += 1; reasons.push('Preço acima da EMA 20.') }
    else if (price < ema20) { bearPoints += 1; reasons.push('Preço abaixo da EMA 20.') }
  }
  if (price !== null && ema50 !== null) {
    if (price > ema50) { bullPoints += 1; reasons.push('Preço acima da EMA 50.') }
    else if (price < ema50) { bearPoints += 1; reasons.push('Preço abaixo da EMA 50.') }
  }
  if (ema20 !== null && ema50 !== null) {
    if (ema20 > ema50) { bullPoints += 1.5; reasons.push('EMA 20 acima da EMA 50 (estrutura de alta).') }
    else if (ema20 < ema50) { bearPoints += 1.5; reasons.push('EMA 20 abaixo da EMA 50 (estrutura de baixa).') }

    // Crossover / aproximação
    if (ema20Prev !== null && ema50Prev !== null) {
      const prevDiff = ema20Prev - ema50Prev
      const currDiff = ema20 - ema50
      if (prevDiff <= 0 && currDiff > 0) { bullPoints += 1; reasons.push('Cruzamento recente de alta (EMA 20 cruzou acima da EMA 50).') }
      if (prevDiff >= 0 && currDiff < 0) { bearPoints += 1; reasons.push('Cruzamento recente de baixa (EMA 20 cruzou abaixo da EMA 50).') }
      if (Math.abs(currDiff) < Math.abs(prevDiff)) reasons.push('EMAs se aproximando (possível perda de força / transição).')
      else if (Math.abs(currDiff) > Math.abs(prevDiff)) reasons.push('EMAs se afastando (tendência ganhando força).')
    }
  }

  // EMA 9 (fast) confluence
  if (ema9 !== null && ema20 !== null) {
    if (ema9 > ema20) { bullPoints += 0.6; reasons.push('EMA 9 acima da EMA 20 (impulso comprador de curto prazo).') }
    else if (ema9 < ema20) { bearPoints += 0.6; reasons.push('EMA 9 abaixo da EMA 20 (impulso vendedor de curto prazo).') }
  }
  if (price !== null && ema9 !== null) {
    if (price > ema9) { bullPoints += 0.3; reasons.push('Preço acima da EMA 9 (suporte dinâmico curto).') }
    else if (price < ema9) { bearPoints += 0.3; reasons.push('Preço abaixo da EMA 9 (pressão vendedora curta).') }
  }
  if (slope9 !== null) {
    if (slope9 > 0.0007) { bullPoints += 0.4; reasons.push('Inclinação da EMA 9 positiva (aceleração curta).') }
    else if (slope9 < -0.0007) { bearPoints += 0.4; reasons.push('Inclinação da EMA 9 negativa (aceleração curta para baixo).') }
  }

  if (slope20 !== null) {
    if (slope20 > 0.0005) { bullPoints += 1; reasons.push('Inclinação da EMA 20 positiva.') }
    else if (slope20 < -0.0005) { bearPoints += 1; reasons.push('Inclinação da EMA 20 negativa.') }
    else reasons.push('EMA 20 sem inclinação relevante (lateralização).')
  }
  if (slope50 !== null) {
    if (slope50 > 0.0003) { bullPoints += 0.5; reasons.push('Inclinação da EMA 50 positiva.') }
    else if (slope50 < -0.0003) { bearPoints += 0.5; reasons.push('Inclinação da EMA 50 negativa.') }
  }

  if (linSlope !== null) {
    if (linSlope > 0.0008) { bullPoints += 0.5; reasons.push('Regressão linear dos fechamentos aponta para cima.') }
    else if (linSlope < -0.0008) { bearPoints += 0.5; reasons.push('Regressão linear dos fechamentos aponta para baixo.') }
  }

  // Pullback/continuation hint
  if (price !== null && pricePrev !== null && ema20 !== null && ema50 !== null) {
    if (ema20 > ema50 && price < ema20 && price > ema50) reasons.push('Possível pullback de alta (preço entre EMA 20 e EMA 50 em tendência de alta).')
    if (ema20 < ema50 && price > ema20 && price < ema50) reasons.push('Possível pullback de baixa (preço entre EMA 20 e EMA 50 em tendência de baixa).')
  }

  const total = bullPoints + bearPoints
  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  let trendLabel = 'Lateral/indefinida'
  if (total === 0 || diff < 0.8) {
    direction = 'WAIT'
    trendLabel = 'Lateral / sem direção definida'
    reasons.push('Sem vantagem direcional clara entre compradores e vendedores.')
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
    trendLabel = diff >= 2.5 ? 'Tendência de alta forte' : 'Tendência de alta enfraquecendo/moderada'
  } else {
    direction = 'PUT'
    trendLabel = diff >= 2.5 ? 'Tendência de baixa forte' : 'Tendência de baixa enfraquecendo/moderada'
  }

  // Visual EMA recognition (complementary evidence from color/geometry, same indicator family).
  if (visual) {
    const ema20Line = visual.indicators.find((i) => i.indicator === 'EMA20')
    const ema50Line = visual.indicators.find((i) => i.indicator === 'EMA50')
    const ema100Line = visual.indicators.find((i) => i.indicator === 'EMA100')
    const ema200Line = visual.indicators.find((i) => i.indicator === 'EMA200')
    const visualEmas = [ema20Line, ema50Line, ema100Line, ema200Line].filter((l) => l && l.status !== 'NAO_IDENTIFICADO')
    if (visualEmas.length > 0) {
      evidences.push({ label: 'EMAs reconhecidas visualmente', value: visualEmas.map((l) => `${l!.name} (${l!.status})`).join(', ') })
      reasons.push(`Reconhecimento visual de EMAs: ${visualEmas.map((l) => l!.name).join(', ')}.`)
    } else {
      missing.push('Nenhuma EMA identificada visualmente por cor/posição (análise usa EMAs calculadas pelos candles extraídos).')
    }

    const va = visual.emaAlignment
    if (va.ema20AboveEma50 !== null) {
      if (va.ema20AboveEma50) { bullPoints += 0.6; reasons.push('Visual: EMA 20 acima da EMA 50.') }
      else { bearPoints += 0.6; reasons.push('Visual: EMA 20 abaixo da EMA 50.') }
      evidences.push({ label: 'Visual EMA20 vs EMA50', value: va.ema20AboveEma50 ? 'EMA 20 acima' : 'EMA 20 abaixo' })
    }
    if (va.ema50AboveEma100 !== null) {
      if (va.ema50AboveEma100) { bullPoints += 0.3; reasons.push('Visual: EMA 50 acima da EMA 100.') }
      else { bearPoints += 0.3; reasons.push('Visual: EMA 50 abaixo da EMA 100.') }
      evidences.push({ label: 'Visual EMA50 vs EMA100', value: va.ema50AboveEma100 ? 'EMA 50 acima' : 'EMA 50 abaixo' })
    }
    if (va.priceAboveEma20 !== null) {
      if (va.priceAboveEma20) { bullPoints += 0.4; reasons.push('Visual: preço acima da EMA 20.') }
      else { bearPoints += 0.4; reasons.push('Visual: preço abaixo da EMA 20.') }
    }
    if (va.priceAboveEma50 !== null) {
      if (va.priceAboveEma50) { bullPoints += 0.3; reasons.push('Visual: preço acima da EMA 50.') }
      else { bearPoints += 0.3; reasons.push('Visual: preço abaixo da EMA 50.') }
    }
    if (va.ema20Slope === 'up') { bullPoints += 0.3; reasons.push('Visual: inclinação da EMA 20 para cima.') }
    if (va.ema20Slope === 'down') { bearPoints += 0.3; reasons.push('Visual: inclinação da EMA 20 para baixo.') }
    if (va.ema50Slope === 'up') { bullPoints += 0.2; reasons.push('Visual: inclinação da EMA 50 para cima.') }
    if (va.ema50Slope === 'down') { bearPoints += 0.2; reasons.push('Visual: inclinação da EMA 50 para baixo.') }
    if (va.cross20_50 === 'bullish') { bullPoints += 0.8; reasons.push('Visual: cruzamento bullish EMA 20 x EMA 50.') }
    if (va.cross20_50 === 'bearish') { bearPoints += 0.8; reasons.push('Visual: cruzamento bearish EMA 20 x EMA 50.') }
    if (va.cross50_100 === 'bullish') { bullPoints += 0.5; reasons.push('Visual: cruzamento bullish EMA 50 x EMA 100.') }
    if (va.cross50_100 === 'bearish') { bearPoints += 0.5; reasons.push('Visual: cruzamento bearish EMA 50 x EMA 100.') }
    if (va.separation) evidences.push({ label: 'Separação visual das EMAs', value: va.separation === 'wide' ? 'Ampla' : va.separation === 'moderate' ? 'Moderada' : 'Apertada' })
    if (va.cross20_50 && va.cross20_50 !== 'none') evidences.push({ label: 'Cruzamento EMA20/50 (visual)', value: va.cross20_50 === 'bullish' ? 'Bullish' : 'Bearish' })
    if (va.cross50_100 && va.cross50_100 !== 'none') evidences.push({ label: 'Cruzamento EMA50/100 (visual)', value: va.cross50_100 === 'bullish' ? 'Bullish' : 'Bearish' })
  }

  const dataQuality = clamp(Math.round((candles.length >= 60 ? 100 : candles.length >= 50 ? 85 : candles.length >= 20 ? 60 : 30) - missing.length * 10), 0, 100)
  const technicalConfidence = clamp(Math.round(45 + diff * 12 + (dataQuality - 50) * 0.2), 0, 95)

  // Recompute direction after visual evidence
  const diff2 = Math.abs(bullPoints - bearPoints)
  let direction2: SpecialistResult['direction'] = 'WAIT'
  let trendLabel2 = 'Lateral / sem direção definida'
  if (bullPoints + bearPoints === 0 || diff2 < 0.8) {
    direction2 = 'WAIT'
    trendLabel2 = 'Lateral / sem direção definida'
  } else if (bullPoints > bearPoints) {
    direction2 = 'CALL'
    trendLabel2 = diff2 >= 2.5 ? 'Tendência de alta forte' : 'Tendência de alta enfraquecendo/moderada'
  } else {
    direction2 = 'PUT'
    trendLabel2 = diff2 >= 2.5 ? 'Tendência de baixa forte' : 'Tendência de baixa enfraquecendo/moderada'
  }

  evidences.push({ label: 'Leitura de tendência', value: trendLabel2 })
  evidences.push({ label: 'Pontos alta/baixa', value: `${bullPoints.toFixed(1)} / ${bearPoints.toFixed(1)}` })

  return {
    closes,
    ema20Series,
    ema50Series,
    ema100Series,
    result: {
      id: 'trend',
      name: 'IA 02 — Tendência',
      role: 'EMAs (9/20/50/100), inclinação, cruzamentos e contexto direcional',
      status: ema20 === null || ema50 === null ? 'blocked' : 'ok',
      direction: direction2,
      technicalConfidence: clamp(Math.round(45 + diff2 * 12 + (dataQuality - 50) * 0.2), 0, 95),
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { trendLabel: trendLabel2, bullPoints, bearPoints, ema9, ema20, ema50, ema100, slope9, slope20, slope50, visualEmas: visual?.emaAlignment ?? null },
    },
  }
}
