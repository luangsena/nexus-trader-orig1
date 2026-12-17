import type { Candle, ChartExtraction, ConsensusResult, Direction, Signal, SpecialistResult } from './types'
import { clamp, formatNum, computeEntryTimeExact } from './utils'

interface ConsensusInput {
  extraction: ChartExtraction
  specialists: SpecialistResult[]
  candles: Candle[]
  support: number | null
  resistance: number | null
  analysisTime?: Date
}

function dirToSignal(direction: Direction): Signal {
  if (direction === 'CALL') return 'BUY'
  if (direction === 'PUT') return 'SELL'
  return 'HOLD'
}

function weightFor(r: SpecialistResult): number {
  const base: Record<string, number> = {
    trend: 1.2,
    momentum: 1.0,
    bollinger: 0.9,
    priceAction: 1.25,
    structure: 1.0,
    regime: 0.7,
    ml: 0.7,
    smolvlm: 0.35,
    chronos: 0.35,
    visual: 0.25,
    macd: 1.15,
    stochastic: 1.1,
    scalper: 1.25,
    master: 1.6,
    advancedMomentum: 1.1,
    volumeFlow: 1.0,
    externalAi: 1.3,
  }
  const b = base[r.id] ?? 0.5
  const qualityFactor = clamp(r.dataQuality / 100, 0.25, 1)
  const confFactor = clamp(r.technicalConfidence / 100, 0.2, 1)
  if (r.status !== 'ok') return 0
  return b * qualityFactor * (0.55 + confFactor * 0.45)
}

function get(name: string, specialists: SpecialistResult[]): SpecialistResult | undefined {
  return specialists.find((s) => s.id === name)
}

function getMeta(meta: unknown): Record<string, unknown> {
  if (!meta || typeof meta !== 'object') return {}
  return meta as Record<string, unknown>
}

export function buildConsensus(input: ConsensusInput): ConsensusResult {
  const { extraction, specialists, candles } = input
  const blockReasons: string[] = []
  const reasons: string[] = []
  const conflicts: string[] = []

  // Hard blocks (only truly critical)
  if (!extraction.ok || extraction.candles.length < 5) {
    blockReasons.push('Imagem/gráfico insuficiente: não foi possível extrair candles suficientes para análise confiável.')
  }
  if (extraction.qualityScore < 20) {
    blockReasons.push(`Qualidade da imagem muito baixa (${extraction.qualityScore}%).`)
  }

  // Soft warnings (do not hard-block by themselves)
  const softWarnings: string[] = []
  if (extraction.qualityScore < 35) softWarnings.push(`Qualidade da imagem baixa (${extraction.qualityScore}%).`)
  if (extraction.candles.length < 20) softWarnings.push(`Poucos candles detectados (${extraction.candles.length}) — análise mais agressiva/rápida, com menor confirmação histórica.`)
  if (extraction.marketType === 'otc') softWarnings.push('Mercado OTC: maior imprevisibilidade/manipulação possível. Operar com cautela redobrada.')
  if (extraction.timeframe === 'UNKNOWN') softWarnings.push('Timeframe não identificado automaticamente; confirme o tempo gráfico antes de executar.')

  const lastCandle = candles[candles.length - 1]
  if (lastCandle?.possiblyForming) {
    softWarnings.push('Último candle possivelmente em formação; priorize confirmação no fechamento.')
  }

  // Data sufficiency by indicators
  const trend = get('trend', specialists)
  const momentum = get('momentum', specialists)
  const boll = get('bollinger', specialists)
  const pa = get('priceAction', specialists)
  const structure = get('structure', specialists)
  const regime = get('regime', specialists)
  const ml = get('ml', specialists)
  const macdSpec = get('macd', specialists)
  const stochSpec = get('stochastic', specialists)
  const scalperSpec = get('scalper', specialists)
  const masterSpec = get('master', specialists)
  const advSpec = get('advancedMomentum', specialists)
  const flowSpec = get('volumeFlow', specialists)
  const externalSpec = get('externalAi', specialists)

  const essentialOk = [trend, momentum, boll, pa, structure, regime, macdSpec, stochSpec, scalperSpec, masterSpec, advSpec, flowSpec]
    .filter((s) => s && s.status === 'ok').length
  if (essentialOk < 3) {
    blockReasons.push('Especialistas essenciais insuficientes com dados válidos para formar consenso.')
  }

  // Regime caution (soft, not hard block by itself)
  const regimeMeta = getMeta(regime?.meta)
  const regimeAvoid = !!regimeMeta?.avoid
  if (regimeAvoid) {
    softWarnings.push(`Regime desfavorável: ${String(regimeMeta?.avoidReason ?? regimeMeta?.regimeLabel ?? 'condição de mercado não ideal')}.`)
  }

  // Evaluate directional agreement
  const evaluable = specialists.filter((s) => s.status === 'ok' && s.id !== 'visual')
  const callVotes = evaluable.filter((s) => s.direction === 'CALL')
  const putVotes = evaluable.filter((s) => s.direction === 'PUT')
  const waitVotes = evaluable.filter((s) => s.direction === 'WAIT')

  let supportScore = 0
  let opposeScore = 0
  let neutralScore = 0

  const scoreDirection = (dir: Direction) => {
    let score = 0
    for (const s of evaluable) {
      const w = weightFor(s)
      if (s.direction === dir) score += w
      else if (s.direction === 'WAIT') score += w * 0.1
      else score -= w * 0.18 // penalty for opposite
    }
    // bonus: confidence-weighted direction strength
    for (const s of evaluable) {
      if (s.direction === dir) score += (s.technicalConfidence / 100) * 0.45
      else if (s.direction !== 'WAIT') score -= (s.technicalConfidence / 100) * 0.08
    }
    return score
  }
  const callScore = scoreDirection('CALL')
  const putScore = scoreDirection('PUT')

  // Determine leading direction (small margin to avoid random flips)
  let direction: Direction = 'WAIT'
  if (callScore > putScore + 0.35) direction = 'CALL'
  else if (putScore > callScore + 0.35) direction = 'PUT'

  for (const s of callVotes) {
    if (direction === 'CALL') supportScore += weightFor(s)
    else if (direction === 'PUT') opposeScore += weightFor(s)
  }
  for (const s of putVotes) {
    if (direction === 'PUT') supportScore += weightFor(s)
    else if (direction === 'CALL') opposeScore += weightFor(s)
  }
  for (const s of waitVotes) neutralScore += weightFor(s)

  const dominantCount = direction === 'CALL' ? callVotes.length : direction === 'PUT' ? putVotes.length : 0
  const oppositeCount = direction === 'CALL' ? putVotes.length : direction === 'PUT' ? callVotes.length : 0

  if (oppositeCount > 0 && dominantCount > 0) {
    conflicts.push(`Conflito direcional: ${callVotes.length} especialista(s) apontam CALL, ${putVotes.length} apontam PUT, ${waitVotes.length} aguardam.`)
  }

  const supportingIds = evaluable.filter((s) => s.direction === direction && direction !== 'WAIT').map((s) => s.id)
  const hasTrend = supportingIds.includes('trend')
  const hasMomentum = supportingIds.includes('momentum')
  const hasBB = supportingIds.includes('bollinger')
  const hasPA = supportingIds.includes('priceAction')
  const hasStructure = supportingIds.includes('structure')
  const hasMacd = supportingIds.includes('macd')
  const hasStoch = supportingIds.includes('stochastic')
  const hasScalper = supportingIds.includes('scalper')
  const hasMaster = supportingIds.includes('master')
  const hasAdv = supportingIds.includes('advancedMomentum')
  const hasFlow = supportingIds.includes('volumeFlow')
  const hasExternal = supportingIds.includes('externalAi')
  const independentSupportCount = [hasTrend, hasMomentum, hasBB, hasPA, hasStructure, hasMacd, hasStoch, hasScalper, hasAdv, hasFlow].filter(Boolean).length

  // Context indicators
  const trendMeta = getMeta(trend?.meta)
  const momMeta = getMeta(momentum?.meta)
  const bbMeta = getMeta(boll?.meta)
  const paMeta = getMeta(pa?.meta)
  const masterMeta = getMeta(masterSpec?.meta)

  const ema20 = typeof trendMeta.ema20 === 'number' ? trendMeta.ema20 : null
  const ema50 = typeof trendMeta.ema50 === 'number' ? trendMeta.ema50 : null
  const rsi14 = typeof momMeta.rsi14 === 'number' ? momMeta.rsi14 : null
  const rsi14Prev = typeof momMeta.rsi14Prev === 'number' ? momMeta.rsi14Prev : null
  const price = candles[candles.length - 1]?.close ?? null

  const callTrendOk = price !== null && ema20 !== null && ema50 !== null ? (price > ema20 && ema20 >= ema50 * 0.999) : false
  const putTrendOk = price !== null && ema20 !== null && ema50 !== null ? (price < ema20 && ema20 <= ema50 * 1.001) : false

  // More permissive momentum triggers (faster)
  const callMomentumOk = rsi14 !== null && rsi14Prev !== null ? (rsi14 > rsi14Prev && rsi14 < 72 && rsi14 > 28) : false
  const putMomentumOk = rsi14 !== null && rsi14Prev !== null ? (rsi14 < rsi14Prev && rsi14 > 28 && rsi14 < 72) : false

  const lastClose = candles[candles.length - 1]?.close ?? null
  const bbLower = typeof bbMeta.lower === 'number' ? bbMeta.lower : null
  const bbUpper = typeof bbMeta.upper === 'number' ? bbMeta.upper : null
  const bbPercentB = typeof bbMeta.percentB === 'number' ? bbMeta.percentB : null
  const callBBok = !!bbMeta.lowerRejection || (!!bbMeta.touchedLower && lastClose !== null && bbLower !== null && lastClose >= bbLower) || (bbPercentB !== null && bbPercentB <= 0.25)
  const putBBok = !!bbMeta.upperRejection || (!!bbMeta.touchedUpper && lastClose !== null && bbUpper !== null && lastClose <= bbUpper) || (bbPercentB !== null && bbPercentB >= 0.75)

  const paPatterns = Array.isArray(paMeta.patterns) ? paMeta.patterns : []
  const callPAok = paPatterns.some((p: any) => p.direction === 'CALL')
  const putPAok = paPatterns.some((p: any) => p.direction === 'PUT')
  const callPAConfirmed = paPatterns.some((p: any) => p.direction === 'CALL' && p.confirmed)
  const putPAConfirmed = paPatterns.some((p: any) => p.direction === 'PUT' && p.confirmed)

  const macdBull = macdSpec?.direction === 'CALL'
  const macdBear = macdSpec?.direction === 'PUT'
  const stochBull = stochSpec?.direction === 'CALL'
  const stochBear = stochSpec?.direction === 'PUT'
  const scalperBull = scalperSpec?.direction === 'CALL'
  const scalperBear = scalperSpec?.direction === 'PUT'
  const masterBull = masterSpec?.direction === 'CALL'
  const masterBear = masterSpec?.direction === 'PUT'
  const advBull = advSpec?.direction === 'CALL'
  const advBear = advSpec?.direction === 'PUT'
  const flowBull = flowSpec?.direction === 'CALL'
  const flowBear = flowSpec?.direction === 'PUT'
  const externalBull = externalSpec?.direction === 'CALL'
  const externalBear = externalSpec?.direction === 'PUT'

  // ---------- Strategy playbooks (web-researched confluence rules) ----------
  // 1) Trend Following (EMA alignment + price above/below EMA + momentum)
  const trendFollowCall = callTrendOk && (macdBull || callMomentumOk || hasFlow) && (hasStructure || callBBok || callPAok)
  const trendFollowPut = putTrendOk && (macdBear || putMomentumOk || hasFlow) && (hasStructure || putBBok || putPAok)

  // 2) RSI + Bollinger Reversal (oversold/overbought + BB touch/rejection)
  const rsi = rsi14
  const rsiOversold = rsi !== null && rsi <= 35
  const rsiOverbought = rsi !== null && rsi >= 65
  const rsiBbCall = (callBBok && (rsiOversold || callMomentumOk)) || (!!bbMeta.lowerRejection && (rsiOversold || (rsi !== null && rsi < 50)))
  const rsiBbPut = (putBBok && (rsiOverbought || putMomentumOk)) || (!!bbMeta.upperRejection && (rsiOverbought || (rsi !== null && rsi > 50)))

  // 3) MACD + RSI + SMA/EMA Confluence (Trinity-style)
  const trinityCall = callTrendOk && macdBull && (rsi !== null ? rsi >= 45 && rsi <= 75 : callMomentumOk)
  const trinityPut = putTrendOk && macdBear && (rsi !== null ? rsi <= 55 && rsi >= 25 : putMomentumOk)

  // 4) Breakout/Pullback continuation with structure + flow
  const breakoutCall = callPAok && (hasStructure || hasFlow) && (macdBull || scalperBull || advBull)
  const breakoutPut = putPAok && (hasStructure || hasFlow) && (macdBear || scalperBear || advBear)

  // 5) Price Action at Support/Resistance + rejection
  const srRejectCall = callPAConfirmed && (callBBok || callTrendOk || hasStructure)
  const srRejectPut = putPAConfirmed && (putBBok || putTrendOk || hasStructure)

  const playbooksCall = [
    trendFollowCall && 'Trend Following',
    rsiBbCall && 'RSI+BB Reversal',
    trinityCall && 'EMA+RSI+MACD Confluence',
    breakoutCall && 'Breakout/Pullback',
    srRejectCall && 'Price Action Rejection',
  ].filter(Boolean) as string[]
  const playbooksPut = [
    trendFollowPut && 'Trend Following',
    rsiBbPut && 'RSI+BB Reversal',
    trinityPut && 'EMA+RSI+MACD Confluence',
    breakoutPut && 'Breakout/Pullback',
    srRejectPut && 'Price Action Rejection',
  ].filter(Boolean) as string[]

  // Build reasons
  reasons.push(`Especialistas avaliáveis: ${evaluable.length}. CALL: ${callVotes.length}, PUT: ${putVotes.length}, WAIT: ${waitVotes.length}.`)
  reasons.push(`Suporte independente (${direction || 'WAIT'}): ${independentSupportCount}/10 categorias.`)
  reasons.push(`Score ponderado: CALL ${formatNum(callScore, 2)} x PUT ${formatNum(putScore, 2)} (gap ${formatNum(Math.abs(callScore - putScore), 2)}).`)
  reasons.push('Calendário econômico: não verificado (sem integração de notícias nesta análise). Não assumir ausência de evento de alto impacto.')

  if (direction === 'CALL') {
    reasons.push(`Confluência CALL: tendência=${callTrendOk ? 'ok' : 'fraca'}, momentum=${callMomentumOk ? 'ok' : 'fraco'}, BB=${callBBok ? 'ok' : 'neutra'}, PA=${callPAok ? (callPAConfirmed ? 'confirmada' : 'sinal') : 'sem gatilho'}, MACD=${macdBull ? 'ok' : 'neutro'}, Estocástico=${stochBull ? 'ok' : 'neutro'}, ADV=${advBull ? 'ok' : 'neutro'}, Fluxo=${flowBull ? 'ok' : 'neutro'}, Scalper=${scalperBull ? 'ok' : 'neutro'}, Master=${masterBull ? 'ok' : 'neutro'}, Externa=${externalBull ? 'ok' : 'neutro'}.`)
  } else if (direction === 'PUT') {
    reasons.push(`Confluência PUT: tendência=${putTrendOk ? 'ok' : 'fraca'}, momentum=${putMomentumOk ? 'ok' : 'fraco'}, BB=${putBBok ? 'ok' : 'neutra'}, PA=${putPAok ? (putPAConfirmed ? 'confirmada' : 'sinal') : 'sem gatilho'}, MACD=${macdBear ? 'ok' : 'neutro'}, Estocástico=${stochBear ? 'ok' : 'neutro'}, ADV=${advBear ? 'ok' : 'neutro'}, Fluxo=${flowBear ? 'ok' : 'neutro'}, Scalper=${scalperBear ? 'ok' : 'neutro'}, Master=${masterBear ? 'ok' : 'neutro'}, Externa=${externalBear ? 'ok' : 'neutro'}.`)
  }
  if (playbooksCall.length > 0) reasons.push(`Playbooks CALL detectados: ${playbooksCall.join(', ')}.`)
  if (playbooksPut.length > 0) reasons.push(`Playbooks PUT detectados: ${playbooksPut.join(', ')}.`)

  // Fast decision logic
  let blocked = blockReasons.length > 0
  let finalDirection: Direction = 'WAIT'

  if (!blocked) {
    const callFast = [callMomentumOk, callBBok, callPAok, macdBull, stochBull, scalperBull, masterBull, advBull, flowBull, externalBull].filter(Boolean).length
    const putFast = [putMomentumOk, putBBok, putPAok, macdBear, stochBear, scalperBear, masterBear, advBear, flowBear, externalBear].filter(Boolean).length
    const callContext = [callTrendOk, hasStructure, hasBB, hasMacd, hasAdv, hasFlow].filter(Boolean).length
    const putContext = [putTrendOk, hasStructure, hasBB, hasMacd, hasAdv, hasFlow].filter(Boolean).length

    // extra no-trade checks
    const noTradeChop = bbPercentB !== null && bbPercentB > 0.4 && bbPercentB < 0.6 && !callPAConfirmed && !putPAConfirmed && !macdBull && !macdBear
    const weakConsensus = Math.abs(callScore - putScore) < 0.35

    if (direction === 'CALL') {
      const hasFastTrigger = callFast >= 2
      const hasContext = callContext >= 1 || independentSupportCount >= 2
      const hasPlaybook = playbooksCall.length >= 1
      const strongContradiction = putTrendOk && putPAConfirmed && putBBok && oppositeCount >= 3
      const softContradiction = oppositeCount >= Math.max(3, dominantCount)

      if (!hasFastTrigger && !hasPlaybook) blockReasons.push('CALL sem gatilho rápido suficiente (precisa de pelo menos 2 confirmações entre momentum/BB/PA/MACD/Estocástico/Scalper/Master/ADV/Fluxo/Externa) ou playbook válido.')
      if (!hasContext) blockReasons.push('CALL sem contexto mínimo (tendência/estrutura/BB/MACD).')
      if (independentSupportCount < 2) blockReasons.push('Confluência independente insuficiente para CALL (mínimo 2 categorias).')
      if (strongContradiction) blockReasons.push('Contradição forte contra CALL (tendência/PA/BB opostos).')
      if (softContradiction) blockReasons.push('Muitos especialistas em direção oposta para CALL.')
      if (regimeAvoid && !hasFastTrigger && playbooksCall.length < 2) blockReasons.push('Regime desfavorável e sem gatilho rápido forte para CALL.')
      if (noTradeChop && weakConsensus && playbooksCall.length === 0) blockReasons.push('Zona de indecisão (meio da Bollinger + sem gatilho claro).')
      if (playbooksCall.length === 0 && callFast < 3) blockReasons.push('Nenhum playbook CALL forte detectado (ex.: tendência+momentum, RSI+BB, EMA+RSI+MACD, breakout, rejeição).')
      if (blockReasons.length === 0) finalDirection = 'CALL'
    } else if (direction === 'PUT') {
      const hasFastTrigger = putFast >= 2
      const hasContext = putContext >= 1 || independentSupportCount >= 2
      const hasPlaybook = playbooksPut.length >= 1
      const strongContradiction = callTrendOk && callPAConfirmed && callBBok && oppositeCount >= 3
      const softContradiction = oppositeCount >= Math.max(3, dominantCount)

      if (!hasFastTrigger && !hasPlaybook) blockReasons.push('PUT sem gatilho rápido suficiente (precisa de pelo menos 2 confirmações entre momentum/BB/PA/MACD/Estocástico/Scalper/Master/ADV/Fluxo/Externa) ou playbook válido.')
      if (!hasContext) blockReasons.push('PUT sem contexto mínimo (tendência/estrutura/BB/MACD).')
      if (independentSupportCount < 2) blockReasons.push('Confluência independente insuficiente para PUT (mínimo 2 categorias).')
      if (strongContradiction) blockReasons.push('Contradição forte contra PUT (tendência/PA/BB opostos).')
      if (softContradiction) blockReasons.push('Muitos especialistas em direção oposta para PUT.')
      if (regimeAvoid && !hasFastTrigger && playbooksPut.length < 2) blockReasons.push('Regime desfavorável e sem gatilho rápido forte para PUT.')
      if (noTradeChop && weakConsensus && playbooksPut.length === 0) blockReasons.push('Zona de indecisão (meio da Bollinger + sem gatilho claro).')
      if (playbooksPut.length === 0 && putFast < 3) blockReasons.push('Nenhum playbook PUT forte detectado (ex.: tendência+momentum, RSI+BB, EMA+RSI+MACD, breakout, rejeição).')
      if (blockReasons.length === 0) finalDirection = 'PUT'
    } else {
      // No dominant direction - but try fast tie-break with master+scalper
      const masterDir = masterSpec?.direction
      const scalperDir = scalperSpec?.direction
      if (masterDir && masterDir !== 'WAIT' && scalperDir === masterDir) {
        const fastCount = masterDir === 'CALL' ? callFast : putFast
        const ctxCount = masterDir === 'CALL' ? callContext : putContext
        if (fastCount >= 3 && ctxCount >= 1 && oppositeCount <= 2) {
          finalDirection = masterDir
          reasons.push(`Desempate rápido: Master + Scalper concordam em ${masterDir} com ${fastCount} gatilhos.`)
        } else {
          blockReasons.push('Sem direção dominante entre os especialistas.')
        }
      } else {
        blockReasons.push('Sem direção dominante entre os especialistas.')
      }
    }
  }

  blocked = blockReasons.length > 0 || finalDirection === 'WAIT'
  if (finalDirection === 'WAIT' && !reasons.some((r) => r.includes('WAIT'))) {
    reasons.push('Decisão final: WAIT (aguardar). Melhor não operar sem confluência validada.')
  }

  // Setup quality (NOT win probability)
  const supportTotal = supportScore + opposeScore + neutralScore
  const agreementRatio = supportTotal > 0 ? supportScore / supportTotal : 0
  const conflictPenalty = oppositeCount * 6 + conflicts.length * 4 + (regimeAvoid ? 6 : 0)
  const qualityPenalty = clamp((40 - extraction.qualityScore) * 0.5, 0, 18) + (extraction.candles.length < 20 ? 6 : 0) + (extraction.marketType === 'otc' ? 8 : 0)

  // Alignment bonuses (make strong signals more confident, weak/choppy less)
  const alignmentBonus =
    (hasMaster ? 3 : 0) +
    (hasScalper ? 2 : 0) +
    (hasTrend ? 2 : 0) +
    (hasMomentum ? 1.5 : 0) +
    (hasPA ? 1.5 : 0) +
    (hasMacd ? 1 : 0) +
    (hasStoch ? 1 : 0) +
    (hasBB ? 1 : 0) +
    (hasFlow ? 1 : 0) +
    (hasExternal ? 2 : 0)

  const scoreGap = Math.abs(callScore - putScore)
  const gapBonus = clamp(scoreGap * 4, 0, 12)
  const playbookBonus = finalDirection === 'CALL'
    ? Math.min(15, playbooksCall.length * 6)
    : finalDirection === 'PUT'
      ? Math.min(15, playbooksPut.length * 6)
      : 0
  const noPlaybookPenalty = (finalDirection !== 'WAIT' && ((finalDirection === 'CALL' && playbooksCall.length === 0) || (finalDirection === 'PUT' && playbooksPut.length === 0))) ? 6 : 0

  const adx14 = typeof regimeMeta.adx14 === 'number' ? regimeMeta.adx14 : null
  const chopPenalty = (adx14 !== null && adx14 < 18 && independentSupportCount <= 3) ? 8 : 0
  const weakGapPenalty = scoreGap < 0.6 ? 8 : scoreGap < 1.0 ? 4 : 0

  let setupQuality = Math.round(
    22 +
      agreementRatio * 28 +
      independentSupportCount * 4.2 +
      alignmentBonus +
      gapBonus +
      playbookBonus +
      (finalDirection !== 'WAIT' ? 10 : 0) -
      conflictPenalty -
      qualityPenalty -
      chopPenalty -
      weakGapPenalty -
      noPlaybookPenalty,
  )
  setupQuality = clamp(setupQuality, 0, 99)
  if (blocked) setupQuality = Math.min(setupQuality, 55)

  // If direction survived but confidence is too weak, downgrade to WAIT for safety.
  if (!blocked && finalDirection !== 'WAIT') {
    const minQuality = regimeAvoid ? 60 : 52
    const minGap = regimeAvoid ? 1.0 : 0.75
    if (setupQuality < minQuality || scoreGap < minGap) {
      blockReasons.push(`Sinal ${finalDirection} fraco após calibração (qualidade ${setupQuality}/100, gap ${formatNum(scoreGap, 2)}). WAIT recomendado.`)
      finalDirection = 'WAIT'
      blocked = true
      setupQuality = Math.min(setupQuality, 50)
    }
  }

  // Statistical probability only from ML when trained
  const mlMeta = getMeta(ml?.meta)
  const pUp = typeof mlMeta.pUp === 'number' ? mlMeta.pUp : null
  const statisticalProbability = ml && ml.status === 'ok' && pUp != null
    ? (finalDirection === 'CALL' ? pUp : finalDirection === 'PUT' ? 1 - pUp : null)
    : null

  const confidenceLabel = statisticalProbability != null
    ? `Qualidade do setup ${setupQuality}/100; probabilidade estatística do modelo local ${(statisticalProbability * 100).toFixed(1)}% (não é garantia).`
    : `Qualidade do setup ${setupQuality}/100 (sem probabilidade estatística validada).`

  // Opportunity / speed / expiration from master
  const masterOpportunity = typeof masterMeta.opportunityScore === 'number' ? masterMeta.opportunityScore : null
  let opportunityScore = masterOpportunity ?? clamp(Math.round(30 + setupQuality * 0.5 + independentSupportCount * 4 + (dominantCount * 2)), 0, 98)
  if (blocked) opportunityScore = Math.min(opportunityScore, 45)

  let signalSpeed: 'RAPIDO' | 'MODERADO' | 'LENTO' = 'LENTO'
  const hasFastTriggerSignal = (finalDirection === 'CALL' && [macdBull, stochBull, scalperBull, callPAok, callMomentumOk].filter(Boolean).length >= 2)
    || (finalDirection === 'PUT' && [macdBear, stochBear, scalperBear, putPAok, putMomentumOk].filter(Boolean).length >= 2)
  if (finalDirection !== 'WAIT' && hasFastTriggerSignal && setupQuality >= 55) signalSpeed = 'RAPIDO'
  else if (finalDirection !== 'WAIT' && setupQuality >= 45) signalSpeed = 'MODERADO'
  else signalSpeed = 'LENTO'

  // Entry/expiration
  let entryWindow: string | null = null
  let expirationSuggestion: string | null = null
  let expirationBasis: string | null = null
  let expirationMinutes: number | null = null
  let expirationSeconds: number | null = null
  let expirationAlt: string | null = null
  let entryTimeExact: string | null = null
  let entryTimeBasis: string | null = null

  if (!blocked && finalDirection !== 'WAIT') {
    entryWindow = extraction.timeframe === 'M1'
      ? 'Entrar na confirmação do próximo candle (M1). Evite entrar no candle em formação.'
      : extraction.timeframe === 'M5'
        ? 'Entrar na confirmação do próximo candle (M5). Evite entrar no candle em formação.'
        : 'Entrar na confirmação do próximo candle fechado. Confirme o timeframe do gráfico antes da execução.';

    // Smart expiration (30s / 45s / 1min) com base na análise das IAs
    const atr14 = typeof regimeMeta.atr14 === 'number' ? regimeMeta.atr14 : null
    const atrPct = (atr14 !== null && price) ? (atr14 / Math.max(Math.abs(price), 0.0001)) * 100 : null
    const strong = setupQuality >= 70 && independentSupportCount >= 3
    const medium = setupQuality >= 55 && independentSupportCount >= 2

    if (strong && signalSpeed === 'RAPIDO') {
      expirationSeconds = 30
      expirationSuggestion = '30 segundos — sinal forte e rápido (confluência alta)'
      expirationAlt = '45 segundos (mais conservadora)'
    } else if (strong || (medium && signalSpeed !== 'LENTO')) {
      expirationSeconds = 45
      expirationSuggestion = '45 segundos — sinal bom com confirmação moderada'
      expirationAlt = '1 minuto (mais conservadora)'
    } else {
      expirationSeconds = 60
      expirationSuggestion = '1 minuto — sinal moderado, melhor dar tempo para confirmação'
      expirationAlt = '45 segundos (mais agressiva)'
    }

    expirationMinutes = expirationSeconds ? (expirationSeconds / 60) : null
    expirationBasis = `Base: análise das IAs (qualidade ${setupQuality}/100, confluência ${independentSupportCount}/10, velocidade ${signalSpeed}, volatilidade ${atrPct !== null ? formatNum(atrPct, 3) + '%' : 'N/D'}).`

    const entry = computeEntryTimeExact({
      now: input.analysisTime ?? new Date(),
      timeframe: extraction.timeframe,
      signalSpeed,
    })
    entryTimeExact = entry.entryTimeExact
    entryTimeBasis = entry.basis
    reasons.push(`Horário de entrada sugerido (${finalDirection}): ${entryTimeExact} (Brasília). ${entryTimeBasis}`)
  }

  // If master provided explicit expiration and we don't have a better one, use it
  const masterExpMin = typeof masterMeta.expirationMinutes === 'number' ? masterMeta.expirationMinutes : null
  const masterExpAlt = typeof masterMeta.expirationAlt === 'string' ? masterMeta.expirationAlt : null
  if (!blocked && finalDirection !== 'WAIT' && masterExpMin && !expirationMinutes) {
    expirationMinutes = masterExpMin
    expirationSuggestion = `${masterExpMin} minuto(s) (sugestão da IA Master)`
    expirationAlt = masterExpAlt
  }

  const matchedPlaybooks = finalDirection === 'CALL' ? playbooksCall : finalDirection === 'PUT' ? playbooksPut : []
  if (matchedPlaybooks.length > 0) {
    reasons.push(`Playbooks confirmados (${finalDirection}): ${matchedPlaybooks.join(', ')}.`)
  } else if (finalDirection !== 'WAIT') {
    reasons.push(`Nenhum playbook clássico totalmente confirmado para ${finalDirection} (sinal baseado em confluência parcial).`)
  }

  const aiSummary = finalDirection === 'WAIT'
    ? `Sem entrada clara agora. Melhor aguardar nova confirmação (${independentSupportCount}/10 confluências).`
    : `${finalDirection} detectado com ${independentSupportCount}/10 confluências, qualidade ${setupQuality}/100, modo ${signalSpeed}${matchedPlaybooks.length ? `, playbooks: ${matchedPlaybooks.join('+')}` : ''}. Entrada: ${entryTimeExact || 'N/D'}.`

  // attach soft warnings to reasons for transparency
  for (const w of softWarnings) reasons.push(`Aviso: ${w}`)

  const consensus: ConsensusResult = {
    signal: dirToSignal(finalDirection),
    direction: finalDirection,
    setupQuality,
    statisticalProbability,
    confidenceLabel,
    blocked,
    blockReasons: blocked ? Array.from(new Set(blockReasons)) : [],
    reasons,
    conflicts,
    agreementCount: dominantCount,
    totalEvaluated: evaluable.length,
    supportScore: Number(supportScore.toFixed(2)),
    opposeScore: Number(opposeScore.toFixed(2)),
    neutralScore: Number(neutralScore.toFixed(2)),
    entryWindow,
    expirationSuggestion,
    expirationBasis,
    opportunityScore,
    signalSpeed,
    expirationMinutes,
    expirationSeconds,
    expirationAlt,
    aiSummary,
    entryTimeExact,
    entryTimeBasis,
  }

  return consensus
}
