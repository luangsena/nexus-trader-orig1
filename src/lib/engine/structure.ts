import type { Candle, SpecialistResult, Evidence, VisualIndicatorRecognition } from './types'
import { clamp, formatNum } from './utils'

interface Pivot {
  index: number
  price: number
  type: 'high' | 'low'
}

function findPivots(candles: Candle[], left = 2, right = 2): Pivot[] {
  const pivots: Pivot[] = []
  for (let i = left; i < candles.length - right; i++) {
    const c = candles[i]
    let isHigh = true
    let isLow = true
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue
      if (candles[j].high >= c.high) isHigh = false
      if (candles[j].low <= c.low) isLow = false
    }
    if (isHigh && isLow) {
      // rare; pick dominant
      if (c.close >= c.open) pivots.push({ index: i, price: c.high, type: 'high' })
      else pivots.push({ index: i, price: c.low, type: 'low' })
    } else if (isHigh) {
      pivots.push({ index: i, price: c.high, type: 'high' })
    } else if (isLow) {
      pivots.push({ index: i, price: c.low, type: 'low' })
    }
  }
  // dedupe close pivots of same type
  const filtered: Pivot[] = []
  for (const p of pivots) {
    const last = filtered[filtered.length - 1]
    if (!last) { filtered.push(p); continue }
    if (last.type === p.type) {
      // keep more extreme
      if ((p.type === 'high' && p.price > last.price) || (p.type === 'low' && p.price < last.price)) {
        filtered[filtered.length - 1] = p
      }
    } else {
      filtered.push(p)
    }
  }
  return filtered
}

function clusterLevels(levels: number[], tolerance: number): number[] {
  const sorted = [...levels].sort((a, b) => a - b)
  const clusters: number[][] = []
  for (const lvl of sorted) {
    const last = clusters[clusters.length - 1]
    if (!last || Math.abs(lvl - last[last.length - 1]) > tolerance) clusters.push([lvl])
    else last.push(lvl)
  }
  return clusters.map((c) => c.reduce((a, b) => a + b, 0) / c.length)
}

export interface StructureAnalysis {
  result: SpecialistResult
  support: number | null
  resistance: number | null
  pivots: Pivot[]
}

export function analyzeStructure(candles: Candle[], visual?: VisualIndicatorRecognition | null): StructureAnalysis {
  const evidences: Evidence[] = []
  const missing: string[] = []
  const reasons: string[] = []

  if (candles.length < 10) {
    return {
      support: null,
      resistance: null,
      pivots: [],
      result: {
        id: 'structure',
        name: 'IA 06 — Estrutura de Mercado',
        role: 'HH/HL/LH/LL, BOS/CHoCH, suportes e resistências',
        status: 'blocked',
        direction: 'WAIT',
        technicalConfidence: 0,
        dataQuality: 15,
        evidences,
        missing: ['Poucos candles para mapear estrutura de mercado.'],
        justification: 'Estrutura de mercado não confiável com menos de 10 candles.',
      },
    }
  }

  const pivots = findPivots(candles, 2, 2)
  const highs = pivots.filter((p) => p.type === 'high')
  const lows = pivots.filter((p) => p.type === 'low')

  const lastHigh = highs[highs.length - 1]
  const prevHigh = highs[highs.length - 2]
  const lastLow = lows[lows.length - 1]
  const prevLow = lows[lows.length - 2]

  let bullPoints = 0
  let bearPoints = 0

  // HH/HL/LH/LL
  if (lastHigh && prevHigh) {
    if (lastHigh.price > prevHigh.price) {
      bullPoints += 1
      reasons.push('Higher High (HH) detectado.')
      evidences.push({ label: 'Topo', value: 'HH (topo mais alto)' })
    } else if (lastHigh.price < prevHigh.price) {
      bearPoints += 1
      reasons.push('Lower High (LH) detectado.')
      evidences.push({ label: 'Topo', value: 'LH (topo mais baixo)' })
    } else {
      evidences.push({ label: 'Topo', value: 'Topo igual (range)' })
    }
  } else {
    missing.push('Topos pivô insuficientes para classificar HH/LH.')
  }

  if (lastLow && prevLow) {
    if (lastLow.price > prevLow.price) {
      bullPoints += 1
      reasons.push('Higher Low (HL) detectado.')
      evidences.push({ label: 'Fundo', value: 'HL (fundo mais alto)' })
    } else if (lastLow.price < prevLow.price) {
      bearPoints += 1
      reasons.push('Lower Low (LL) detectado.')
      evidences.push({ label: 'Fundo', value: 'LL (fundo mais baixo)' })
    } else {
      evidences.push({ label: 'Fundo', value: 'Fundo igual (range)' })
    }
  } else {
    missing.push('Fundos pivô insuficientes para classificar HL/LL.')
  }

  // Support/resistance clustering
  const priceRange = Math.max(0.0001, Math.max(...candles.map((c) => c.high)) - Math.min(...candles.map((c) => c.low)))
  const tol = priceRange * 0.015
  const supportLevels = clusterLevels(lows.map((p) => p.price), tol)
  const resistanceLevels = clusterLevels(highs.map((p) => p.price), tol)

  const current = candles[candles.length - 1]
  const currentClose = current.close

  const supportsBelow = supportLevels.filter((l) => l <= currentClose).sort((a, b) => b - a)
  const resistancesAbove = resistanceLevels.filter((l) => l >= currentClose).sort((a, b) => a - b)
  // Prefer nearest levels on the correct side of price. Fall back to nearest known level.
  const support = supportsBelow[0] ?? supportLevels.sort((a, b) => Math.abs(a - currentClose) - Math.abs(b - currentClose))[0] ?? null
  const resistance = resistancesAbove[0] ?? resistanceLevels.sort((a, b) => Math.abs(a - currentClose) - Math.abs(b - currentClose))[0] ?? null

  if (support !== null) evidences.push({ label: 'Suporte (pivot)', value: formatNum(support, 4) })
  if (resistance !== null) evidences.push({ label: 'Resistência (pivot)', value: formatNum(resistance, 4) })
  if (support === null) missing.push('Suporte não identificado com clareza.')
  if (resistance === null) missing.push('Resistência não identificada com clareza.')

  // BOS / CHoCH (using last confirmed pivots, not forming candle)
  const lastClosed = candles[candles.length - 1]
  const lastIsForming = lastClosed.possiblyForming
  const referenceCandles = lastIsForming ? candles.slice(0, -1) : candles
  const refClose = referenceCandles[referenceCandles.length - 1]?.close

  if (refClose !== undefined && lastHigh && prevHigh) {
    // Bullish BOS: breaks above previous high
    if (refClose > lastHigh.price && lastLow && prevLow && lastLow.price > prevLow.price) {
      bullPoints += 1.5
      reasons.push('Possível Break of Structure (BOS) de alta: fechamento acima do topo anterior com estrutura de fundos ascendentes.')
      evidences.push({ label: 'BOS', value: 'BOS de alta (possível)' })
    }
    // Bearish CHoCH/BOS
    if (refClose < lastLow?.price && lastHigh && prevHigh && lastHigh.price < prevHigh.price) {
      bearPoints += 1.5
      reasons.push('Possível Break of Structure (BOS) de baixa: fechamento abaixo do fundo anterior com estrutura de topos descendentes.')
      evidences.push({ label: 'BOS', value: 'BOS de baixa (possível)' })
    }
  }

  // CHoCH: break against previous bias
  if (refClose !== undefined && lastHigh && lastLow && prevHigh && prevLow) {
    const wasBull = prevLow.price < lastLow.price && prevHigh.price <= lastHigh.price
    const wasBear = prevHigh.price > lastHigh.price && prevLow.price >= lastLow.price
    if (wasBull && refClose < prevLow.price) {
      bearPoints += 1.5
      reasons.push('Possível Change of Character (CHoCH) para baixa: perda de fundo estrutural anterior.')
      evidences.push({ label: 'CHoCH', value: 'CHoCH para baixa (possível)' })
    }
    if (wasBear && refClose > prevHigh.price) {
      bullPoints += 1.5
      reasons.push('Possível Change of Character (CHoCH) para alta: rompimento de topo estrutural anterior.')
      evidences.push({ label: 'CHoCH', value: 'CHoCH para alta (possível)' })
    }
  }

  // False breakout check on last closed candle
  if (referenceCandles.length >= 3 && lastHigh) {
    const c = referenceCandles[referenceCandles.length - 1]
    const p = referenceCandles[referenceCandles.length - 2]
    if (p.high > lastHigh.price && c.close < lastHigh.price) {
      bearPoints += 0.8
      reasons.push('Possível falso rompimento acima da resistência (fechou de volta abaixo).')
      evidences.push({ label: 'Falso rompimento', value: 'Acima da resistência' })
    }
  }
  if (referenceCandles.length >= 3 && lastLow) {
    const c = referenceCandles[referenceCandles.length - 1]
    const p = referenceCandles[referenceCandles.length - 2]
    if (p.low < lastLow.price && c.close > lastLow.price) {
      bullPoints += 0.8
      reasons.push('Possível falso rompimento abaixo do suporte (fechou de volta acima).')
      evidences.push({ label: 'Falso rompimento', value: 'Abaixo do suporte' })
    }
  }

  // Retest heuristic
  if (support !== null) {
    const dist = Math.abs(currentClose - support) / Math.max(priceRange, 0.0001)
    if (dist < 0.03) {
      reasons.push('Preço próximo ao suporte (possível reteste/região de reação).')
      evidences.push({ label: 'Proximidade do suporte', value: `${formatNum(dist * 100, 2)}% do range` })
    }
  }
  if (resistance !== null) {
    const dist = Math.abs(currentClose - resistance) / Math.max(priceRange, 0.0001)
    if (dist < 0.03) {
      reasons.push('Preço próximo à resistência (possível reteste/região de reação).')
      evidences.push({ label: 'Proximidade da resistência', value: `${formatNum(dist * 100, 2)}% do range` })
    }
  }

  if (lastIsForming) {
    reasons.push('Último candle possivelmente em formação: rompimentos não foram tratados como confirmação definitiva.')
    missing.push('Confirmação do candle atual (possível candle em formação).')
  }

  // Visual indicator positions as complementary structural context (not a separate confirmation)
  if (visual) {
    const va = visual.emaAlignment
    const vb = visual.bollingerVisual
    const recognized = visual.indicators.filter(i => i.status !== 'NAO_IDENTIFICADO').length
    evidences.push({ label: 'Contexto visual de indicadores', value: `${recognized} indicador(es) reconhecido(s)` })
    if (va.priceAboveEma20 === true && va.priceAboveEma50 === true) {
      reasons.push('Visual: preço sustentado acima das EMAs (contexto estrutural comprador).')
      bullPoints += 0.2
    } else if (va.priceAboveEma20 === false && va.priceAboveEma50 === false) {
      reasons.push('Visual: preço sustentado abaixo das EMAs (contexto estrutural vendedor).')
      bearPoints += 0.2
    }
    if (vb.rejectionLower) { reasons.push('Visual: rejeição na banda inferior reforça zona de suporte/reação.'); bullPoints += 0.2 }
    if (vb.rejectionUpper) { reasons.push('Visual: rejeição na banda superior reforça zona de resistência/reação.'); bearPoints += 0.2 }
  }

  const diff = Math.abs(bullPoints - bearPoints)
  let direction: SpecialistResult['direction'] = 'WAIT'
  if (diff < 0.8) {
    direction = 'WAIT'
    reasons.push('Estrutura sem viés direcional claro.')
  } else if (bullPoints > bearPoints) {
    direction = 'CALL'
  } else {
    direction = 'PUT'
  }

  const dataQuality = clamp(Math.round((pivots.length >= 6 ? 90 : pivots.length >= 4 ? 70 : 45) - missing.length * 5), 0, 100)
  const technicalConfidence = clamp(Math.round(43 + diff * 13 + (dataQuality - 50) * 0.15), 0, 90)

  return {
    support,
    resistance,
    pivots,
    result: {
      id: 'structure',
      name: 'IA 06 — Estrutura de Mercado',
      role: 'Pivôs, HH/HL/LH/LL, BOS/CHoCH e zonas de S/R',
      status: pivots.length < 3 ? 'blocked' : 'ok',
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(' '),
      meta: { bullPoints, bearPoints, pivotCount: pivots.length, support, resistance, visualContext: visual?.emaAlignment ?? null },
    },
  }
}
