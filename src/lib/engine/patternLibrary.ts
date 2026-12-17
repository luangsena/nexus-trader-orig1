import type { Candle, Direction, Evidence } from './types'
import { clamp, formatNum } from './utils'

export interface PatternValidation {
  patternComplete: boolean
  trendContext: 'ALIGNED' | 'OPPOSING' | 'NEUTRAL' | 'UNKNOWN'
  volumeConfirmation: 'YES' | 'NO' | 'NAO_IDENTIFICADO'
  zoneConfirmation: 'SUPPORT' | 'RESISTANCE' | 'NEUTRAL' | 'UNKNOWN'
  candlePosition: 'EXTREME_TOP' | 'EXTREME_BOTTOM' | 'MIDDLE' | 'UNKNOWN'
  confirmationCandle: 'BULL' | 'BEAR' | 'DOJI' | 'UNKNOWN'
  invalidation: string
  riskPoints: string[]
  qualityScore: number
}

export interface PatternHit {
  name: string
  direction: Direction
  confidence: number
  confirmed: boolean
  detail: string
  validation: PatternValidation
}

function range(c: Candle): number { return Math.max(0.0001, c.range) }
function bodyPct(c: Candle): number { return c.body / range(c) }
function upperPct(c: Candle): number { return c.upperWick / range(c) }
function lowerPct(c: Candle): number { return c.lowerWick / range(c) }
function isBull(c: Candle): boolean { return c.close > c.open }
function isBear(c: Candle): boolean { return c.close < c.open }

export function isDoji(c: Candle): boolean { return bodyPct(c) <= 0.12 }
export function isHammer(c: Candle): boolean { return lowerPct(c) >= 0.55 && upperPct(c) <= 0.2 && bodyPct(c) <= 0.35 && c.close >= c.open - c.range * 0.1 }
export function isInvertedHammer(c: Candle): boolean { return upperPct(c) >= 0.55 && lowerPct(c) <= 0.2 && bodyPct(c) <= 0.35 }
export function isShootingStar(c: Candle): boolean { return upperPct(c) >= 0.55 && lowerPct(c) <= 0.2 && bodyPct(c) <= 0.35 && c.close <= c.open + c.range * 0.1 }
export function isMarubozuBull(c: Candle): boolean { return isBull(c) && bodyPct(c) >= 0.72 && upperPct(c) <= 0.12 && lowerPct(c) <= 0.12 }
export function isMarubozuBear(c: Candle): boolean { return isBear(c) && bodyPct(c) >= 0.72 && upperPct(c) <= 0.12 && lowerPct(c) <= 0.12 }
export function isSpinningTop(c: Candle): boolean { return bodyPct(c) <= 0.3 && upperPct(c) >= 0.25 && lowerPct(c) >= 0.25 }

function recentTrend(candles: Candle[], lookback = 6): 'UP' | 'DOWN' | 'SIDEWAYS' {
  const slice = candles.slice(-Math.max(3, lookback))
  if (slice.length < 3) return 'SIDEWAYS'
  const first = slice[0].close
  const last = slice[slice.length - 1].close
  const delta = (last - first) / Math.max(0.0001, first)
  if (delta > 0.0015) return 'UP'
  if (delta < -0.0015) return 'DOWN'
  return 'SIDEWAYS'
}

function candlePosition(c: Candle, candles: Candle[]): 'EXTREME_TOP' | 'EXTREME_BOTTOM' | 'MIDDLE' | 'UNKNOWN' {
  const slice = candles.slice(-20)
  if (slice.length < 5) return 'UNKNOWN'
  const highs = slice.map(x => x.high)
  const lows = slice.map(x => x.low)
  const maxH = Math.max(...highs)
  const minL = Math.min(...lows)
  const pos = (c.close - minL) / Math.max(0.0001, maxH - minL)
  if (pos >= 0.85) return 'EXTREME_TOP'
  if (pos <= 0.15) return 'EXTREME_BOTTOM'
  return 'MIDDLE'
}

function zoneConfirmation(direction: Direction, candles: Candle[]): 'SUPPORT' | 'RESISTANCE' | 'NEUTRAL' | 'UNKNOWN' {
  const slice = candles.slice(-30)
  if (slice.length < 10) return 'UNKNOWN'
  const last = slice[slice.length - 1]
  const highs = slice.map(c => c.high).sort((a,b)=>a-b)
  const lows = slice.map(c => c.low).sort((a,b)=>a-b)
  const p10 = lows[Math.floor(lows.length * 0.1)]
  const p90 = highs[Math.floor(highs.length * 0.9)]
  const nearSupport = last.low <= p10 * 1.0015
  const nearResistance = last.high >= p90 * 0.9985
  if (direction === 'CALL' && nearSupport) return 'SUPPORT'
  if (direction === 'PUT' && nearResistance) return 'RESISTANCE'
  if (nearSupport || nearResistance) return nearSupport ? 'SUPPORT' : 'RESISTANCE'
  return 'NEUTRAL'
}

function makeValidation(args: {
  direction: Direction
  candles: Candle[]
  patternComplete: boolean
  confirmationCandle: 'BULL' | 'BEAR' | 'DOJI' | 'UNKNOWN'
  invalidation: string
  riskPoints?: string[]
  needsTrend?: 'UP' | 'DOWN' | 'ANY'
}): PatternValidation {
  const { direction, candles, patternComplete, confirmationCandle, invalidation, riskPoints = [], needsTrend = 'ANY' } = args
  const trend = recentTrend(candles, 6)
  const last = candles[candles.length - 1]
  const pos = candlePosition(last, candles)
  const zone = zoneConfirmation(direction, candles)

  let trendContext: PatternValidation['trendContext'] = 'UNKNOWN'
  if (needsTrend === 'ANY') {
    trendContext = trend === 'SIDEWAYS' ? 'NEUTRAL' : (direction === 'CALL' ? (trend === 'UP' ? 'ALIGNED' : 'OPPOSING') : (trend === 'DOWN' ? 'ALIGNED' : 'OPPOSING'))
  } else if (needsTrend === 'UP') {
    trendContext = trend === 'UP' ? 'ALIGNED' : (trend === 'DOWN' ? 'OPPOSING' : 'NEUTRAL')
  } else if (needsTrend === 'DOWN') {
    trendContext = trend === 'DOWN' ? 'ALIGNED' : (trend === 'UP' ? 'OPPOSING' : 'NEUTRAL')
  }

  let quality = 45
  if (patternComplete) quality += 20
  if (trendContext === 'ALIGNED') quality += 15
  if (trendContext === 'OPPOSING') quality -= 15
  if (zone === 'SUPPORT' && direction === 'CALL') quality += 10
  if (zone === 'RESISTANCE' && direction === 'PUT') quality += 10
  if (pos === 'EXTREME_BOTTOM' && direction === 'CALL') quality += 8
  if (pos === 'EXTREME_TOP' && direction === 'PUT') quality += 8
  if (confirmationCandle === 'BULL' && direction === 'CALL') quality += 6
  if (confirmationCandle === 'BEAR' && direction === 'PUT') quality += 6
  if (confirmationCandle === 'DOJI') quality -= 4
  quality -= Math.min(12, riskPoints.length * 3)

  return {
    patternComplete,
    trendContext,
    volumeConfirmation: 'NAO_IDENTIFICADO',
    zoneConfirmation: zone,
    candlePosition: pos,
    confirmationCandle,
    invalidation,
    riskPoints,
    qualityScore: clamp(Math.round(quality), 0, 100),
  }
}

function hit(name: string, direction: Direction, confidence: number, confirmed: boolean, detail: string, validation: PatternValidation): PatternHit {
  return { name, direction, confidence: clamp(Math.round(confidence), 0, 100), confirmed, detail, validation }
}

export function detectPatterns(candles: Candle[]): PatternHit[] {
  const out: PatternHit[] = []
  if (candles.length < 3) return out
  const c1 = candles[candles.length - 3]
  const c2 = candles[candles.length - 2]
  const c3 = candles[candles.length - 1]
  const last = c3
  const prev = c2
  const trend = recentTrend(candles.slice(0, -1), 6)

  // 1-candle
  if (isDoji(last)) {
    const dir: Direction = trend === 'UP' ? 'PUT' : trend === 'DOWN' ? 'CALL' : 'WAIT'
    out.push(hit('Doji', dir, 55, true, `Doji com corpo ${formatNum(bodyPct(last)*100,1)}% do range. Indecisão; só operar com confirmação.`, makeValidation({
      direction: dir, candles, patternComplete: true, confirmationCandle: 'DOJI',
      invalidation: 'Qualquer candle forte seguinte contra o contexto ou perda do extremo do doji.',
      riskPoints: ['Sinal de indecisão, não de direção.', 'Exige confirmação.'],
      needsTrend: 'ANY',
    })))
  }

  if (isHammer(last)) {
    const aligned = trend === 'DOWN'
    out.push(hit('Hammer', 'CALL', aligned ? 76 : 60, true, `Hammer: sombra inferior longa (${formatNum(lowerPct(last)*100,0)}%) e corpo pequeno.`, makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: isBull(last) ? 'BULL' : (isBear(last) ? 'BEAR' : 'DOJI'),
      invalidation: 'Fechamento abaixo da mínima do hammer.',
      riskPoints: aligned ? [] : ['Contra tendência principal.'],
      needsTrend: 'DOWN',
    })))
  }

  if (isInvertedHammer(last) && trend === 'DOWN') {
    out.push(hit('Inverted Hammer', 'CALL', 62, true, 'Inverted hammer após queda; precisa confirmação bullish.', makeValidation({
      direction: 'CALL', candles, patternComplete: false, confirmationCandle: 'UNKNOWN',
      invalidation: 'Perda da mínima do candle.',
      riskPoints: ['Padrão fraco sem confirmação.'],
      needsTrend: 'DOWN',
    })))
  }

  if (isShootingStar(last) && trend === 'UP') {
    out.push(hit('Shooting Star', 'PUT', 74, true, `Shooting star no topo: sombra superior ${formatNum(upperPct(last)*100,0)}%.`, makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: isBear(last) ? 'BEAR' : 'UNKNOWN',
      invalidation: 'Rompimento acima da máxima da shooting star.',
      riskPoints: [],
      needsTrend: 'UP',
    })))
  }

  if (isMarubozuBull(last)) {
    out.push(hit('Bullish Marubozu', 'CALL', 72, true, 'Marubozu de alta: corpo dominante sem pavios relevantes.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: 'Próximo candle fechar abaixo de 50% do marubozu.',
      riskPoints: trend === 'DOWN' ? ['Pode ser pullback contra tendência.'] : [],
      needsTrend: 'ANY',
    })))
  }
  if (isMarubozuBear(last)) {
    out.push(hit('Bearish Marubozu', 'PUT', 72, true, 'Marubozu de baixa: pressão vendedora forte.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: 'Próximo candle fechar acima de 50% do marubozu.',
      riskPoints: trend === 'UP' ? ['Pode ser correção em tendência de alta.'] : [],
      needsTrend: 'ANY',
    })))
  }

  if (isSpinningTop(last)) {
    out.push(hit('Spinning Top', 'WAIT', 48, true, 'Spinning top: indecisão e equilíbrio comprador/vendedor.', makeValidation({
      direction: 'WAIT', candles, patternComplete: true, confirmationCandle: 'DOJI',
      invalidation: 'Quebra clara com corpo forte.',
      riskPoints: ['Não indica direção isoladamente.'],
      needsTrend: 'ANY',
    })))
  }

  // 2-candle patterns
  // Bullish Engulfing
  if (isBear(prev) && isBull(last) && last.close >= prev.open && last.open <= prev.close) {
    const aligned = trend === 'DOWN'
    out.push(hit('Bullish Engulfing', 'CALL', aligned ? 82 : 66, true, 'Engolfo de alta: candle comprador engole o vendedor anterior.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: `Fechamento abaixo da mínima do engulfing (${formatNum(last.low)}).`,
      riskPoints: aligned ? [] : ['Engolfo contra tendência tem menor taxa de acerto.'],
      needsTrend: 'DOWN',
    })))
  }
  // Bearish Engulfing
  if (isBull(prev) && isBear(last) && last.open >= prev.close && last.close <= prev.open) {
    const aligned = trend === 'UP'
    out.push(hit('Bearish Engulfing', 'PUT', aligned ? 82 : 66, true, 'Engolfo de baixa: candle vendedor engole o comprador anterior.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: `Fechamento acima da máxima do engulfing (${formatNum(last.high)}).`,
      riskPoints: aligned ? [] : ['Engolfo contra tendência tem menor taxa de acerto.'],
      needsTrend: 'UP',
    })))
  }

  // Bullish Harami
  if (isBear(prev) && isBull(last) && last.open > prev.close && last.close < prev.open && prev.body > last.body * 1.2) {
    out.push(hit('Bullish Harami', 'CALL', 64, true, 'Harami de alta: corpo comprador dentro do vendedor anterior.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: 'Perda da mínima do harami.',
      riskPoints: ['Sinal moderado; melhor com suporte.'],
      needsTrend: 'DOWN',
    })))
  }
  // Bearish Harami
  if (isBull(prev) && isBear(last) && last.open < prev.close && last.close > prev.open && prev.body > last.body * 1.2) {
    out.push(hit('Bearish Harami', 'PUT', 64, true, 'Harami de baixa: corpo vendedor dentro do comprador anterior.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: 'Rompimento da máxima do harami.',
      riskPoints: ['Sinal moderado; melhor com resistência.'],
      needsTrend: 'UP',
    })))
  }

  // Piercing Line
  if (isBear(prev) && isBull(last) && last.open < prev.low && last.close > (prev.open + prev.close) / 2 && last.close < prev.open) {
    out.push(hit('Piercing Line', 'CALL', trend === 'DOWN' ? 74 : 60, true, 'Piercing line: comprador fecha acima da metade do candle vendedor.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: 'Retorno abaixo de 50% do candle vendedor.',
      riskPoints: trend !== 'DOWN' ? ['Sem tendência de baixa prévia.'] : [],
      needsTrend: 'DOWN',
    })))
  }
  // Dark Cloud Cover
  if (isBull(prev) && isBear(last) && last.open > prev.high && last.close < (prev.open + prev.close) / 2 && last.close > prev.open) {
    out.push(hit('Dark Cloud Cover', 'PUT', trend === 'UP' ? 74 : 60, true, 'Dark cloud cover: vendedor penetra mais de 50% do candle comprador.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: 'Retorno acima de 50% do candle comprador.',
      riskPoints: trend !== 'UP' ? ['Sem tendência de alta prévia.'] : [],
      needsTrend: 'UP',
    })))
  }

  // Tweezer Bottom
  if (Math.abs(prev.low - last.low) / range(last) <= 0.08 && trend === 'DOWN' && isBear(prev) && isBull(last)) {
    out.push(hit('Tweezer Bottom', 'CALL', 68, true, 'Tweezer bottom: duas mínimas alinhadas com rejeição.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: 'Fechamento abaixo das mínimas alinhadas.',
      riskPoints: [],
      needsTrend: 'DOWN',
    })))
  }
  // Tweezer Top
  if (Math.abs(prev.high - last.high) / range(last) <= 0.08 && trend === 'UP' && isBull(prev) && isBear(last)) {
    out.push(hit('Tweezer Top', 'PUT', 68, true, 'Tweezer top: duas máximas alinhadas com rejeição.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: 'Fechamento acima das máximas alinhadas.',
      riskPoints: [],
      needsTrend: 'UP',
    })))
  }

  // 3-candle patterns
  // Morning Star
  if (isBear(c1) && bodyPct(c1) > 0.4 && bodyPct(c2) <= 0.35 && isBull(c3) && c3.close > (c1.open + c1.close) / 2) {
    out.push(hit('Morning Star', 'CALL', 84, true, 'Morning star: reversão bullish em 3 candles com confirmação.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: 'Perda da mínima do candle do meio.',
      riskPoints: trend !== 'DOWN' ? ['Contexto de queda fraco.'] : [],
      needsTrend: 'DOWN',
    })))
  }
  // Evening Star
  if (isBull(c1) && bodyPct(c1) > 0.4 && bodyPct(c2) <= 0.35 && isBear(c3) && c3.close < (c1.open + c1.close) / 2) {
    out.push(hit('Evening Star', 'PUT', 84, true, 'Evening star: reversão bearish em 3 candles com confirmação.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: 'Rompimento da máxima do candle do meio.',
      riskPoints: trend !== 'UP' ? ['Contexto de alta fraco.'] : [],
      needsTrend: 'UP',
    })))
  }

  // Three White Soldiers
  if (isBull(c1) && isBull(c2) && isBull(c3) && c2.close > c1.close && c3.close > c2.close && bodyPct(c1) > 0.4 && bodyPct(c2) > 0.4 && bodyPct(c3) > 0.4) {
    out.push(hit('Three White Soldiers', 'CALL', 78, true, 'Três soldados brancos: continuidade compradora forte.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: 'Fechamento abaixo da mínima do terceiro candle.',
      riskPoints: candlePosition(c3, candles) === 'EXTREME_TOP' ? ['Possível exaustão no topo.'] : [],
      needsTrend: 'ANY',
    })))
  }
  // Three Black Crows
  if (isBear(c1) && isBear(c2) && isBear(c3) && c2.close < c1.close && c3.close < c2.close && bodyPct(c1) > 0.4 && bodyPct(c2) > 0.4 && bodyPct(c3) > 0.4) {
    out.push(hit('Three Black Crows', 'PUT', 78, true, 'Três corvos negros: continuidade vendedora forte.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: 'Fechamento acima da máxima do terceiro candle.',
      riskPoints: candlePosition(c3, candles) === 'EXTREME_BOTTOM' ? ['Possível exaustão no fundo.'] : [],
      needsTrend: 'ANY',
    })))
  }

  // Three Inside Up / Down (simplified)
  if (isBear(c1) && isBull(c2) && c2.close < c1.open && c2.open > c1.close && isBull(c3) && c3.close > c1.open) {
    out.push(hit('Three Inside Up', 'CALL', 72, true, 'Three inside up: harami bullish confirmado pelo 3º candle.', makeValidation({
      direction: 'CALL', candles, patternComplete: true, confirmationCandle: 'BULL',
      invalidation: 'Perda da mínima do padrão.',
      riskPoints: [],
      needsTrend: 'DOWN',
    })))
  }
  if (isBull(c1) && isBear(c2) && c2.open < c1.close && c2.close > c1.open && isBear(c3) && c3.close < c1.open) {
    out.push(hit('Three Inside Down', 'PUT', 72, true, 'Three inside down: harami bearish confirmado pelo 3º candle.', makeValidation({
      direction: 'PUT', candles, patternComplete: true, confirmationCandle: 'BEAR',
      invalidation: 'Rompimento da máxima do padrão.',
      riskPoints: [],
      needsTrend: 'UP',
    })))
  }

  // dedupe by name keep highest confidence
  const byName = new Map<string, PatternHit>()
  for (const p of out) {
    const prevHit = byName.get(p.name)
    if (!prevHit || p.confidence > prevHit.confidence) byName.set(p.name, p)
  }
  return Array.from(byName.values()).sort((a, b) => b.confidence - a.confidence)
}

export function nextCandleDirection(patterns: PatternHit[]): { direction: Direction; confidence: number; reason: string } {
  if (patterns.length === 0) return { direction: 'WAIT', confidence: 0, reason: 'Nenhum padrão válido.' }
  let bull = 0
  let bear = 0
  const used: string[] = []
  for (const p of patterns.slice(0, 4)) {
    const w = (p.confidence / 100) * (p.confirmed ? 1 : 0.6) * (p.validation.patternComplete ? 1 : 0.75) * (p.validation.trendContext === 'ALIGNED' ? 1.1 : p.validation.trendContext === 'OPPOSING' ? 0.75 : 1)
    if (p.direction === 'CALL') bull += w
    if (p.direction === 'PUT') bear += w
    used.push(p.name)
  }
  const total = bull + bear
  if (total <= 0.05) return { direction: 'WAIT', confidence: 35, reason: `Padrões sem direção líquida (${used.join(', ')}).` }
  if (bull > bear * 1.2) {
    const conf = clamp(Math.round(55 + (bull / (total)) * 35), 0, 95)
    return { direction: 'CALL', confidence: conf, reason: `Padrões favorecem alta: ${used.join(', ')}.` }
  }
  if (bear > bull * 1.2) {
    const conf = clamp(Math.round(55 + (bear / (total)) * 35), 0, 95)
    return { direction: 'PUT', confidence: conf, reason: `Padrões favorecem baixa: ${used.join(', ')}.` }
  }
  return { direction: 'WAIT', confidence: 45, reason: `Padrões conflitantes: ${used.join(', ')}.` }
}
