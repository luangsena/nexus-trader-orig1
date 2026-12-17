import type { AnalysisResult, CandlePattern, Direction, EngineStage, Indicator, Signal, SpecialistResult } from './types'
import { extractChartFromImage, buildVisualSpecialist } from './vision'
import { recognizeVisualIndicators } from './colorRecognition'
import { analyzeTrend } from './trend'
import { analyzeMomentum } from './momentum'
import { analyzeBollinger } from './bollinger'
import { analyzePriceAction } from './priceAction'
import { analyzeStructure } from './structure'
import { analyzeRegime } from './regime'
import { analyzeML } from './ml'
import { buildConsensus } from './consensus'
import { analyzeWithSmolVLM, analyzeWithChronos } from './optionalModels'
import { analyzeMacd } from './macd'
import { analyzeStochastic } from './stochastic'
import { analyzeScalper } from './scalper'
import { analyzeMasterDecision } from './masterDecision'
import { analyzeAdvancedMomentum } from './advancedMomentum'
import { analyzeVolumeFlow } from './volumeFlow'
import { getBrasiliaTimeFull, formatNum, clamp } from './utils'
import { analyzeNextCandle } from './nextCandleEngine'

export type StageCallback = (stages: EngineStage[]) => void

function makeStages(): EngineStage[] {
  return [
    { id: 'loading', label: 'CARREGANDO GRÁFICO', status: 'pending' },
    { id: 'visual', label: 'IA VISÃO: LENDO CANDLES', status: 'pending' },
    { id: 'colors', label: 'IA VISÃO: RECONHECENDO INDICADORES', status: 'pending' },
    { id: 'trend', label: 'IA TENDÊNCIA (EMA/ESTRUTURA)', status: 'pending' },
    { id: 'indicators', label: 'IA MOMENTUM (RSI/BOLLINGER/CCI/W%R)', status: 'pending' },
    { id: 'macd', label: 'IA MACD + ESTOCÁSTICO', status: 'pending' },
    { id: 'priceAction', label: 'IA PRICE ACTION + ESTRUTURA + FLUXO', status: 'pending' },
    { id: 'scalper', label: 'IA SCALPER RÁPIDO (MICRO-SINAL)', status: 'pending' },
    { id: 'next-candle', label: 'ANÁLISE DE PRÓXIMO CANDLE', status: 'pending' },
    { id: 'consensus', label: 'IA MASTER: CONFLUÊNCIA FINAL', status: 'pending' },
    { id: 'ml', label: 'IA ESTATÍSTICA (ML/OPCIONAIS)', status: 'pending' },
    { id: 'done', label: 'SINAL PRONTO', status: 'pending' },
  ]
}

function updateStage(stages: EngineStage[], id: string, patch: Partial<EngineStage>): EngineStage[] {
  return stages.map((s) => (s.id === id ? { ...s, ...patch } : s))
}

function dirToSignal(direction: Direction): Signal {
  if (direction === 'CALL') return 'BUY'
  if (direction === 'PUT') return 'SELL'
  return 'HOLD'
}

function signalToTrend(signal: Signal): 'ALTA' | 'BAIXA' | 'LATERAL' {
  if (signal === 'BUY') return 'ALTA'
  if (signal === 'SELL') return 'BAIXA'
  return 'LATERAL'
}

function buildLegacyPatterns(pa: SpecialistResult): CandlePattern[] {
  const meta = pa.meta as any
  const patterns = Array.isArray(meta?.patterns) ? meta.patterns : []
  const names = ['Martelo', 'Martelo invertido', 'Estrela cadente', 'Engolfo de alta', 'Engolfo de baixa', 'Doji', 'Pin Bar comprador', 'Pin Bar vendedor', 'Inside Bar', 'Outside Bar']
  const out: CandlePattern[] = []
  for (const name of names) {
    const hit = patterns.find((p: any) => p.name === name)
    out.push({
      name,
      description: hit?.detail || patternDescription(name),
      detected: !!hit,
      confidence: hit ? Math.round(hit.confidence) : undefined,
    })
  }
  for (const hit of patterns) {
    if (!out.some((p) => p.name === hit.name)) {
      out.push({ name: hit.name, description: hit.detail, detected: true, confidence: Math.round(hit.confidence) })
    }
  }
  return out
}

function patternDescription(name: string): string {
  const map: Record<string, string> = {
    'Martelo': 'Rejeição inferior com corpo pequeno próximo ao topo do candle.',
    'Martelo invertido': 'Sombra superior longa após queda; requer confirmação.',
    'Estrela cadente': 'Rejeição superior após alta; possível reversão baixista.',
    'Engolfo de alta': 'Candle de alta engolfa o corpo do candle de baixa anterior.',
    'Engolfo de baixa': 'Candle de baixa engolfa o corpo do candle de alta anterior.',
    'Doji': 'Indecisão: abertura e fechamento próximos.',
    'Pin Bar comprador': 'Longa sombra inferior com rejeição de preços baixos.',
    'Pin Bar vendedor': 'Longa sombra superior com rejeição de preços altos.',
    'Inside Bar': 'Compressão dentro do candle anterior.',
    'Outside Bar': 'Expansão que rompe máxima/mínima do candle anterior.',
  }
  return map[name] || 'Padrão monitorado pelo motor de price action.'
}

function buildLegacyIndicators(
  trend: SpecialistResult,
  momentum: SpecialistResult,
  boll: SpecialistResult,
  regime: SpecialistResult,
  visualRecognition?: import('./types').VisualIndicatorRecognition | null,
  macdR?: SpecialistResult | null,
  stochR?: SpecialistResult | null,
): Indicator[] {
  const tMeta = trend.meta as any
  const mMeta = momentum.meta as any
  const bMeta = boll.meta as any
  const rMeta = regime.meta as any
  const macdMeta = (macdR?.meta as any) || {}
  const stochMeta = (stochR?.meta as any) || {}

  const ema20 = typeof tMeta?.ema20 === 'number' ? tMeta.ema20 : null
  const ema50 = typeof tMeta?.ema50 === 'number' ? tMeta.ema50 : null
  const slope20 = typeof tMeta?.slope20 === 'number' ? tMeta.slope20 : null
  const rsi14 = typeof mMeta?.rsi14 === 'number' ? mMeta.rsi14 : null
  const rsi7 = typeof mMeta?.rsi7 === 'number' ? mMeta.rsi7 : null
  const percentB = typeof bMeta?.percentB === 'number' ? bMeta.percentB : null
  const bandwidth = typeof bMeta?.bandwidth === 'number' ? bMeta.bandwidth : null

  const trendSignal: Indicator['signal'] = trend.direction === 'CALL' ? 'ALTA' : trend.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const momSignal: Indicator['signal'] = momentum.direction === 'CALL' ? 'ALTA' : momentum.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const bbSignal: Indicator['signal'] = boll.direction === 'CALL' ? 'ALTA' : boll.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const macdSignal: Indicator['signal'] = macdR?.direction === 'CALL' ? 'ALTA' : macdR?.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'
  const stochSignal: Indicator['signal'] = stochR?.direction === 'CALL' ? 'ALTA' : stochR?.direction === 'PUT' ? 'BAIXA' : 'NEUTRO'

  const base: Indicator[] = [
    {
      name: 'RSI (14)',
      signal: momSignal,
      description: momentum.justification.split('. ').slice(0, 2).join('. ') || 'Leitura de momentum RSI 14.',
      value: rsi14 !== null ? formatNum(rsi14, 2) : 'N/D',
    },
    {
      name: 'RSI (7)',
      signal: rsi7 !== null ? (rsi7 > 55 ? 'ALTA' : rsi7 < 45 ? 'BAIXA' : 'NEUTRO') : 'NEUTRO',
      description: 'RSI rápido para confirmação de momentum.',
      value: rsi7 !== null ? formatNum(rsi7, 2) : 'N/D',
    },
    {
      name: 'EMA 20',
      signal: trendSignal,
      description: ema20 !== null ? `EMA 20 ${slope20 !== null && slope20 > 0 ? 'subindo' : slope20 !== null && slope20 < 0 ? 'caindo' : 'estável'}.` : 'EMA 20 indisponível.',
      value: ema20 !== null ? formatNum(ema20, 4) : 'N/D',
    },
    {
      name: 'EMA 50',
      signal: trendSignal,
      description: ema50 !== null ? (ema20 !== null && ema20 > ema50 ? 'EMA 20 acima da EMA 50.' : ema20 !== null && ema20 < ema50 ? 'EMA 20 abaixo da EMA 50.' : 'EMAs próximas.') : 'EMA 50 indisponível.',
      value: ema50 !== null ? formatNum(ema50, 4) : 'N/D',
    },
    {
      name: 'MACD (12,26,9)',
      signal: macdSignal,
      description: macdR?.justification?.split('. ').slice(0, 2).join('. ') || 'Convergência/divergência de médias.',
      value: typeof macdMeta?.histogram === 'number' ? formatNum(macdMeta.histogram, 5) : 'N/D',
    },
    {
      name: 'Estocástico (14,3,3)',
      signal: stochSignal,
      description: stochR?.justification?.split('. ').slice(0, 2).join('. ') || 'Oscilador estocástico para entradas rápidas.',
      value: typeof stochMeta?.k === 'number' ? `K ${formatNum(stochMeta.k, 1)} / D ${formatNum(stochMeta.d, 1)}` : 'N/D',
    },
    {
      name: 'Bollinger %B (20,2)',
      signal: bbSignal,
      description: boll.justification.split('. ').slice(0, 2).join('. ') || 'Posição relativa às bandas.',
      value: percentB !== null ? formatNum(percentB, 3) : 'N/D',
    },
    {
      name: 'Volatilidade (BB Bandwidth)',
      signal: 'NEUTRO',
      description: rMeta?.regimeLabel ? `Regime: ${rMeta.regimeLabel}` : 'Leitura de volatilidade por bandwidth.',
      value: bandwidth !== null ? formatNum(bandwidth, 4) : 'N/D',
    },
  ]

  if (visualRecognition) {
    const vr = visualRecognition
    const ema20v = vr.indicators.find((i) => i.indicator === 'EMA20')
    const ema50v = vr.indicators.find((i) => i.indicator === 'EMA50')
    const ema100v = vr.indicators.find((i) => i.indicator === 'EMA100')
    const bbU = vr.indicators.find((i) => i.indicator === 'BB_UPPER')
    const bbM = vr.indicators.find((i) => i.indicator === 'BB_MIDDLE')
    const bbL = vr.indicators.find((i) => i.indicator === 'BB_LOWER')
    const rsiV = vr.indicators.find((i) => i.indicator === 'RSI')
    const mapStatus = (s?: string) => s === 'IDENTIFICADO' ? 'ALTA' : s === 'PARCIAL' ? 'NEUTRO' : 'BAIXA'
    base.push({ name: 'Visual EMA 20 (cor)', signal: mapStatus(ema20v?.status) as any, description: `Reconhecimento visual por cor/posição (${ema20v?.expectedColor ?? '#FFD700'}).`, value: ema20v?.status ?? 'N/D' })
    base.push({ name: 'Visual EMA 50 (cor)', signal: mapStatus(ema50v?.status) as any, description: `Reconhecimento visual por cor/posição (${ema50v?.expectedColor ?? '#00BFFF'}).`, value: ema50v?.status ?? 'N/D' })
    base.push({ name: 'Visual EMA 100 (cor)', signal: mapStatus(ema100v?.status) as any, description: `Reconhecimento visual por cor/posição (${ema100v?.expectedColor ?? '#FF8C00'}).`, value: ema100v?.status ?? 'N/D' })
    base.push({ name: 'Visual BB Superior', signal: mapStatus(bbU?.status) as any, description: 'Banda superior identificada por cor/posição/continuidade.', value: bbU?.status ?? 'N/D' })
    base.push({ name: 'Visual BB Média', signal: mapStatus(bbM?.status) as any, description: 'Banda média identificada por cor/posição/continuidade.', value: bbM?.status ?? 'N/D' })
    base.push({ name: 'Visual BB Inferior', signal: mapStatus(bbL?.status) as any, description: 'Banda inferior identificada por cor/posição/continuidade.', value: bbL?.status ?? 'N/D' })
    base.push({ name: 'Visual RSI (linha)', signal: mapStatus(rsiV?.status) as any, description: `Posição visual: ${vr.rsiVisual.position}. Direção: ${vr.rsiVisual.direction}. Sem valor numérico fabricado.`, value: rsiV?.status ?? 'N/D' })
  }

  return base
}

function buildRecommendation(direction: Direction, consensusReason: string, entryWindow: string | null, expirationSuggestion: string | null, setupQuality: number): string {
  if (direction === 'WAIT') {
    return `AGUARDAR: sem confluência suficiente para entrada. ${consensusReason}`
  }
  const action = direction === 'CALL' ? 'CALL (compra)' : 'PUT (venda)'
  const window = entryWindow ?? 'Aguardar confirmação do próximo candle fechado.'
  const exp = expirationSuggestion ? ` Expiração recomendada: ${expirationSuggestion}.` : ''
  return `${action} identificado. Qualidade do setup: ${setupQuality}/100. ${window}${exp}`
}

function buildSummary(direction: Direction, specialists: SpecialistResult[], consensusBlockReasons: string[]): string {
  const trend = specialists.find((s) => s.id === 'trend')
  const mom = specialists.find((s) => s.id === 'momentum')
  const pa = specialists.find((s) => s.id === 'priceAction')
  const macd = specialists.find((s) => s.id === 'macd')
  const stoch = specialists.find((s) => s.id === 'stochastic')
  const scalper = specialists.find((s) => s.id === 'scalper')
  const master = specialists.find((s) => s.id === 'master')
  const parts: string[] = []
  parts.push(`Decisão: ${direction}.`)
  if (master) parts.push(`Master: ${master.direction} (${master.technicalConfidence}% confiança técnica).`)
  if (trend) parts.push(`Tendência: ${trend.direction}.`)
  if (mom) parts.push(`Momentum RSI: ${mom.direction}.`)
  if (macd) parts.push(`MACD: ${macd.direction}.`)
  if (stoch) parts.push(`Estocástico: ${stoch.direction}.`)
  if (scalper) parts.push(`Scalper: ${scalper.direction}.`)
  if (pa) parts.push(`Price Action: ${priceActionSummary(pa)}.`)
  if (consensusBlockReasons.length > 0) parts.push(`Avisos: ${consensusBlockReasons.slice(0, 2).join(' ')}`)
  return parts.join(' ')
}

function priceActionSummary(pa: SpecialistResult): string {
  const meta = pa.meta as any
  const patterns = Array.isArray(meta?.patterns) ? meta.patterns : []
  if (patterns.length === 0) return 'sem gatilho forte'
  return patterns.slice(0, 2).map((p: any) => p.name).join(', ')
}

function formatLevel(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'N/D (escala visual)'
  return formatNum(value, 4)
}

function computeRiskReward(direction: Direction, price: number | null, support: number | null, resistance: number | null): string {
  if (price === null || support === null || resistance === null) return 'N/D'
  if (direction === 'CALL') {
    const reward = resistance - price
    const risk = price - support
    if (risk <= 0 || reward <= 0) return 'N/D'
    return `1:${formatNum(reward / risk, 2)}`
  }
  if (direction === 'PUT') {
    const reward = price - support
    const risk = resistance - price
    if (risk <= 0 || reward <= 0) return 'N/D'
    return `1:${formatNum(reward / risk, 2)}`
  }
  return 'N/D'
}

function yieldToUI(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

export async function analyzeChartImage(dataUrl: string, onStage?: StageCallback): Promise<AnalysisResult> {
  const analysisStartedAt = new Date()
  let stages = makeStages()
  const emit = () => onStage?.([...stages])
  emit()

  // 1) Load / prepare image
  stages = updateStage(stages, 'loading', { status: 'running', detail: 'Carregando imagem e preparando análise...' }); emit()
  await yieldToUI()

  // 2) Visual extraction
  stages = updateStage(stages, 'loading', { status: 'done', detail: 'Imagem carregada' })
  stages = updateStage(stages, 'visual', { status: 'running', detail: 'Extraindo candles e estrutura visual...' }); emit()
  const extraction = await extractChartFromImage(dataUrl)
  stages = updateStage(stages, 'visual', { status: extraction.ok ? 'done' : 'error', detail: `${extraction.candles.length} candles detectados` }); emit()
  await yieldToUI()

  // 2b) Color/indicator recognition
  stages = updateStage(stages, 'colors', { status: 'running', detail: 'Reconhecendo cores e linhas de indicadores...' }); emit()
  const visualRecognition = await recognizeVisualIndicators(dataUrl, extraction)
  const visualSpecialist = buildVisualSpecialist(extraction, visualRecognition)
  const recognizedCount = visualRecognition.indicators.filter((i) => i.status === 'IDENTIFICADO').length
  const partialCount = visualRecognition.indicators.filter((i) => i.status === 'PARCIAL').length
  stages = updateStage(stages, 'colors', { status: visualRecognition.status === 'unavailable' ? 'error' : 'done', detail: `${recognizedCount} identificado(s), ${partialCount} parcial(is)` }); emit()
  await yieldToUI()

  const candles = extraction.candles
  const closes = candles.map((c) => c.close)
  const lastClose = closes[closes.length - 1] ?? null

  // 3) Trend
  stages = updateStage(stages, 'trend', { status: 'running', detail: 'Calculando EMA 20/50/100 e contexto de tendência...' }); emit()
  const trend = analyzeTrend(candles, visualRecognition)
  stages = updateStage(stages, 'trend', { status: trend.result.status === 'ok' ? 'done' : 'error', detail: (trend.result.meta as any)?.trendLabel }); emit()
  await yieldToUI()

  // 4) Indicators (RSI + BB + Advanced)
  stages = updateStage(stages, 'indicators', { status: 'running', detail: 'Calculando RSI, Bollinger, CCI, Williams %R e VWAP...' }); emit()
  const momentum = analyzeMomentum(candles, visualRecognition)
  const boll = analyzeBollinger(candles, visualRecognition)
  const advanced = analyzeAdvancedMomentum(candles)
  stages = updateStage(stages, 'indicators', { status: 'done', detail: `RSI ${momentum.result.direction}, BB ${boll.result.direction}, ADV ${advanced.result.direction}` }); emit()
  await yieldToUI()

  // 4b) MACD + Stochastic
  stages = updateStage(stages, 'macd', { status: 'running', detail: 'Calculando MACD e Estocástico...' }); emit()
  const macdRes = analyzeMacd(candles)
  const stochRes = analyzeStochastic(candles)
  stages = updateStage(stages, 'macd', { status: 'done', detail: `MACD ${macdRes.result.direction}, Estocástico ${stochRes.result.direction}` }); emit()
  await yieldToUI()

  // 5) Price action + structure + regime + flow
  stages = updateStage(stages, 'priceAction', { status: 'running', detail: 'Validando padrões, estrutura, regime e fluxo...' }); emit()
  const pa = analyzePriceAction(candles, visualRecognition)
  const structure = analyzeStructure(candles, visualRecognition)
  const regime = analyzeRegime(candles)
  const flow = analyzeVolumeFlow(candles)
  stages = updateStage(stages, 'priceAction', { status: 'done', detail: `PA ${pa.direction}, Estrutura ${structure.result.direction}, Fluxo ${flow.result.direction}` }); emit()
  await yieldToUI()

  // 6) Scalper fast AI
  stages = updateStage(stages, 'scalper', { status: 'running', detail: 'Detectando oportunidade rápida (micro-tendência)...' }); emit()
  const scalper = analyzeScalper(candles)
  const master = analyzeMasterDecision(candles)
  stages = updateStage(stages, 'scalper', { status: 'done', detail: `Scalper ${scalper.result.direction}, Master ${master.result.direction}` }); emit()
  await yieldToUI()

  // 7) ML + optional models
  stages = updateStage(stages, 'ml', { status: 'running', detail: 'Verificando modelo estatístico e adapters opcionais...' }); emit()
  const ml = analyzeML(candles)
  const smolvlm = await analyzeWithSmolVLM(dataUrl)
  const chronos = await analyzeWithChronos(candles)
  stages = updateStage(stages, 'ml', { status: 'done', detail: ml.status === 'not_trained' ? 'ML não treinado (sem dados históricos)' : ml.status }); emit()
  await yieldToUI()

  // 8) Consensus
  stages = updateStage(stages, 'consensus', { status: 'running', detail: 'Combinando 14 IAs para decisão final...' }); emit()
  const specialists: SpecialistResult[] = [
    visualSpecialist,
    trend.result,
    momentum.result,
    boll.result,
    advanced.result,
    macdRes.result,
    stochRes.result,
    pa,
    structure.result,
    regime.result,
    flow.result,
    scalper.result,
    master.result,
    ml,
    smolvlm,
    chronos,
  ]

  const consensus = buildConsensus({
    extraction,
    specialists,
    candles,
    support: structure.support,
    resistance: structure.resistance,
    analysisTime: analysisStartedAt,
  })

  stages = updateStage(stages, 'consensus', { status: 'done', detail: `${consensus.direction} (confluência ${consensus.agreementCount}/${consensus.totalEvaluated}, qualidade ${consensus.setupQuality})` }); emit()
  await yieldToUI()

  // 9) Build result
  const signal = consensus.signal
  const trendLabel = signalToTrend(signal)

  const summary = buildSummary(consensus.direction, specialists, consensus.blockReasons)
  const summaryNote = consensus.blockReasons.length > 0
    ? `Avisos: ${consensus.blockReasons[0]}`
    : (consensus.entryWindow ?? 'Aguardar confirmação de candle fechado.')

  const recommendation = buildRecommendation(consensus.direction, consensus.reasons[0] ?? '', consensus.entryWindow, consensus.expirationSuggestion, consensus.setupQuality)

  const legacyPatterns = buildLegacyPatterns(pa)
  const legacyIndicators = buildLegacyIndicators(trend.result, momentum.result, boll.result, regime.result, visualRecognition, macdRes.result, stochRes.result)

  const supportStr = formatLevel(structure.support)
  const resistanceStr = formatLevel(structure.resistance)

  const riskReward = computeRiskReward(consensus.direction, lastClose, structure.support, structure.resistance)

  stages = updateStage(stages, 'done', { status: 'done', detail: `${consensus.direction} • Expiração: ${consensus.expirationSuggestion ?? 'N/D'}` }); emit()

  const result: AnalysisResult = {
    signal,
    confidence: consensus.setupQuality,
    trend: trendLabel,
    support: supportStr,
    resistance: resistanceStr,
    riskReward,
    breakout: pa.justification.toLowerCase().includes('rompimento') || (structure.result.evidences.some((e) => e.label === 'BOS' || e.label === 'Falso rompimento')),
    entryTime: getBrasiliaTimeFull(analysisStartedAt),
    duration: consensus.expirationSeconds ? (consensus.expirationSeconds === 60 ? '1 min' : `${consensus.expirationSeconds} seg`) : (consensus.expirationMinutes ? `${consensus.expirationMinutes} min` : (extraction.timeframe === 'M5' ? '5 min' : extraction.timeframe === 'M1' ? '1 min' : 'N/D')),
    durationLabel: consensus.expirationSuggestion ?? (extraction.timeframe === 'M5' ? '5 MINUTOS' : extraction.timeframe === 'M1' ? '1 MINUTO' : 'TIMEFRAME N/D'),
    recommendation,
    summary,
    summaryNote,
    patterns: legacyPatterns,
    indicators: legacyIndicators,

    direction: consensus.direction,
    timeframe: extraction.timeframe,
    timeframeReason: extraction.timeframeReason,
    marketType: extraction.marketType,
    imageQuality: extraction.qualityScore,
    imageQualityIssues: extraction.qualityIssues,
    extraction: {
      candlesDetected: extraction.candles.length,
      scale: extraction.scale,
      chartAreaFound: !!extraction.chartArea,
      notes: extraction.notes,
    },
    visualRecognition,
    indicatorsSnapshot: {
      ema20: (trend.result.meta as any)?.ema20 ?? null,
      ema50: (trend.result.meta as any)?.ema50 ?? null,
      ema100: (trend.result.meta as any)?.ema100 ?? null,
      ema20Prev: (trend.result.meta as any)?.ema20Prev ?? null,
      ema50Prev: (trend.result.meta as any)?.ema50Prev ?? null,
      emaSlope20: (trend.result.meta as any)?.slope20 ?? null,
      emaSlope50: (trend.result.meta as any)?.slope50 ?? null,
      rsi14: (momentum.result.meta as any)?.rsi14 ?? null,
      rsi7: (momentum.result.meta as any)?.rsi7 ?? null,
      rsi14Prev: (momentum.result.meta as any)?.rsi14Prev ?? null,
      rsi7Prev: null,
      bb: boll.series[boll.series.length - 1] ? {
        period: 20,
        stdDev: 2,
        upper: (boll.result.meta as any)?.upper ?? boll.series[boll.series.length - 1]!.upper,
        middle: (boll.result.meta as any)?.middle ?? boll.series[boll.series.length - 1]!.middle,
        lower: (boll.result.meta as any)?.lower ?? boll.series[boll.series.length - 1]!.lower,
        bandwidth: (boll.result.meta as any)?.bandwidth ?? boll.series[boll.series.length - 1]!.bandwidth,
        percentB: (boll.result.meta as any)?.percentB ?? boll.series[boll.series.length - 1]!.percentB,
      } : null,
      atr14: regime.atr14,
      adx14: regime.adx14,
    },
    specialists,
    consensus,
    stages: [...stages],
    generatedAt: new Date().toISOString(),
    engineVersion: '3.2.0-mega-ai-pro-playbooks',
    isSimulated: false,
  }

  return result
}

export { signalLabel } from '../analysis'
export { extractChartFromImage, extractChartFromImageData, buildVisualSpecialist } from './vision'
export { recognizeVisualIndicators, recognizeVisualIndicatorsFromPixels } from './colorRecognition'
export { buildDatasetFromCandles, trainModelFromDataset, saveModel, loadModel, loadDataset, saveDataset, clearModelAndDataset } from './ml'
export type { AnalysisResult } from './types'
