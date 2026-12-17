import { useEffect, useState } from 'react'
import { TickerBar } from './components/TickerBar'
import { Header } from './components/Header'
import { WelcomeModal } from './components/WelcomeModal'
import { UploadView } from './components/UploadView'
import { AnalysisResultView } from './components/AnalysisResultView'
import { HistoryDrawer } from './components/HistoryDrawer'
import type { AnalysisResult, EngineStage, HistoryEntry } from './types'
import { fileToDataUrl } from './lib/analysis'
import { analyzeChartImage } from './lib/engine'
import { appendAuditRecord } from './lib/engine/backtest'
import { analyzeWithGateway } from './lib/aiGateway'
import { computeEntryTimeExact } from './lib/engine/utils'
import {
  addHistoryEntry,
  clearHistory,
  deleteHistoryEntry,
  getWelcomeSeen,
  loadHistory,
  setWelcomeSeen,
  updateHistoryEntry,
} from './lib/history'

const INITIAL_STAGES: EngineStage[] = [
  { id: 'loading', label: 'CARREGANDO GRÁFICO', status: 'pending' },
  { id: 'visual', label: 'IA VISÃO: LENDO CANDLES', status: 'pending' },
  { id: 'colors', label: 'IA VISÃO: RECONHECENDO INDICADORES', status: 'pending' },
  { id: 'trend', label: 'IA TENDÊNCIA (EMA/ESTRUTURA)', status: 'pending' },
  { id: 'indicators', label: 'IA MOMENTUM (RSI/BOLLINGER/CCI/W%R)', status: 'pending' },
  { id: 'macd', label: 'IA MACD + ESTOCÁSTICO', status: 'pending' },
  { id: 'priceAction', label: 'IA PRICE ACTION + ESTRUTURA + FLUXO', status: 'pending' },
  { id: 'scalper', label: 'IA SCALPER RÁPIDO (MICRO-SINAL)', status: 'pending' },
  { id: 'consensus', label: 'IA MASTER: CONFLUÊNCIA FINAL', status: 'pending' },
  { id: 'ml', label: 'IA ESTATÍSTICA (ML/OPCIONAIS)', status: 'pending' },
  { id: 'gateway', label: 'IA EXTERNA (GATEWAY / FALLBACK AUTO)', status: 'pending' },
  { id: 'done', label: 'SINAL PRONTO', status: 'pending' },
]

function withGatewayStage(stages: EngineStage[]): EngineStage[] {
  const hasGateway = stages.some((s) => s.id === 'gateway')
  if (hasGateway) return stages
  const doneIdx = stages.findIndex((s) => s.id === 'done')
  const gateway: EngineStage = { id: 'gateway', label: 'IA EXTERNA (GATEWAY / FALLBACK AUTO)', status: 'pending' }
  if (doneIdx === -1) return [...stages, gateway]
  return [...stages.slice(0, doneIdx), gateway, ...stages.slice(doneIdx)]
}

function mergeGatewayResult(local: AnalysisResult, gateway: Awaited<ReturnType<typeof analyzeWithGateway>>): AnalysisResult {
  const next = structuredClone(local) as AnalysisResult
  next.stages = withGatewayStage(next.stages)

  if (!gateway.ok || !gateway.result) {
    next.stages = next.stages.map((s) => s.id === 'gateway' ? { ...s, status: 'error', detail: gateway.error || 'Gateway indisponível (fallback local).' } : s)
    next.consensus.reasons.push(`IA externa (gateway): indisponível/falhou. ${gateway.error || 'Sem resposta.'} Usando apenas motor local.`)
    next.summary += ' | IA externa: fallback local (gateway indisponível).'
    next.specialists.push({
      id: 'externalAi',
      name: 'IA Externa (Gateway)',
      role: 'Consulta a IAs externas (Claude/GPT/Gemini/OpenRouter) com fallback automático por token/quota',
      status: 'unavailable',
      direction: 'WAIT',
      technicalConfidence: 0,
      dataQuality: 0,
      evidences: (gateway.attempts || []).map((a) => ({ label: a.name || a.provider, value: a.ok ? 'OK' : `Falha (${a.status || 'erro'})${a.quotaOrTokenError ? ' [quota/token]' : ''}`, detail: a.error })),
      missing: [gateway.error || 'Gateway não configurado/disponível.'],
      justification: 'Gateway de IA não respondeu. O resultado mostrado usa apenas o motor local.',
      meta: { gateway },
    } as any)
    return next
  }

  const g = gateway.result
  const gDirection = g.direction
  const gConf = Math.max(0, Math.min(100, Number(g.confidence || 0)))
  const gConfluence = typeof g.confluenceScore === 'number' ? Math.max(0, Math.min(100, Number(g.confluenceScore))) : null
  const providerLabel = `${gateway.providerName || gateway.provider || 'Gateway'}${gateway.model ? ` (${gateway.model})` : ''}`

  const gatewayEvidences: any[] = [
    { label: 'Provedor', value: providerLabel },
    { label: 'Direção IA externa', value: gDirection },
    { label: 'Confiança IA externa', value: `${gConf}%` },
    { label: 'Confluência IA externa', value: gConfluence != null ? `${gConfluence}%` : 'N/D' },
    { label: 'Expiração IA externa', value: g.expirationSeconds ? `${g.expirationSeconds}s` : (g.expirationMinutes ? `${g.expirationMinutes} min` : 'N/D') },
    ...(g.marketCondition ? [{ label: 'Condição de mercado', value: String(g.marketCondition) }] : []),
    ...(g.trend ? [{ label: 'Tendência (IA)', value: String(g.trend) }] : []),
    ...(g.support ? [{ label: 'Suporte (IA)', value: String(g.support) }] : []),
    ...(g.resistance ? [{ label: 'Resistência (IA)', value: String(g.resistance) }] : []),
    ...(g.entryTiming ? [{ label: 'Timing de entrada (IA)', value: String(g.entryTiming) }] : []),
    ...(g.invalidation ? [{ label: 'Invalidação (IA)', value: String(g.invalidation).slice(0, 180) }] : []),
    ...(g.summary ? [{ label: 'Resumo IA externa', value: g.summary.slice(0, 220) }] : []),
  ]
  if (g.indicators && typeof g.indicators === 'object') {
    for (const [k, v] of Object.entries(g.indicators).slice(0, 8)) {
      if (v == null || String(v).trim() === '') continue
      gatewayEvidences.push({ label: `Indicador IA: ${k}`, value: String(v).slice(0, 160) })
    }
  }
  if (Array.isArray(g.patterns) && g.patterns.length) {
    gatewayEvidences.push({ label: 'Padrões (IA)', value: g.patterns.slice(0, 6).join(', ') })
  }

  next.specialists.push({
    id: 'externalAi',
    name: `IA Externa (${gateway.providerName || gateway.provider || 'Gateway'})`,
    role: 'Análise externa multimodal (Claude/GPT/Gemini etc.) com fallback automático e saída estruturada',
    status: 'ok',
    direction: gDirection,
    technicalConfidence: gConf,
    dataQuality: 100,
    evidences: gatewayEvidences,
    missing: [],
    justification: (g.reasons && g.reasons.length ? g.reasons.join(' | ') : (g.summary || 'Sem justificativa textual.')).slice(0, 1600),
    meta: { gateway: { provider: gateway.provider, model: gateway.model, latencyMs: gateway.latencyMs }, result: g, attempts: gateway.attempts || [] },
  } as any)

  // Combine local + external (smarter merge)
  const localDir = next.consensus.direction
  const localQuality = next.consensus.setupQuality
  let finalDir = localDir
  let combinedNote = ''
  const gStrong = gConf >= 75 && (gConfluence == null || gConfluence >= 60)
  const gModerate = gConf >= 60
  const localStrong = localQuality >= 65
  const localModerate = localQuality >= 50

  if (localDir === 'WAIT' && (gDirection === 'CALL' || gDirection === 'PUT') && gModerate && (g.shouldEnter !== false)) {
    // Only promote WAIT when local wasn't blocked by hard data issues
    const hardBlocks = next.consensus.blockReasons.filter((r) => /insuficiente|muito baixa|Poucos candles|Especialistas essenciais/i.test(r))
    if (hardBlocks.length === 0 && gStrong) {
      finalDir = gDirection
      combinedNote = `IA externa (${providerLabel}) identificou ${gDirection} com ${gConf}%${gConfluence != null ? ` (confluência ${gConfluence}%)` : ''} enquanto o motor local estava em WAIT. Resultado combinado promovido para ${gDirection} (cautela).`
      next.consensus.setupQuality = Math.max(next.consensus.setupQuality, Math.min(72, Math.round(gConf * 0.72)))
      next.confidence = next.consensus.setupQuality
    } else {
      combinedNote = `IA externa (${providerLabel}) sugeriu ${gDirection} (${gConf}%), mas o motor local manteve WAIT por segurança (bloqueios locais ou confiança externa insuficiente para promoção).`
      next.consensus.reasons.push(combinedNote)
    }
  } else if ((localDir === 'CALL' || localDir === 'PUT') && gDirection === localDir) {
    combinedNote = `IA externa (${providerLabel}) confirmou ${gDirection} (confiança ${gConf}%${gConfluence != null ? `, confluência ${gConfluence}%` : ''}).`
    const boost = gStrong ? 12 : gModerate ? 7 : 3
    next.consensus.setupQuality = Math.min(99, Math.round(next.consensus.setupQuality + boost))
    next.confidence = next.consensus.setupQuality
  } else if ((localDir === 'CALL' || localDir === 'PUT') && (gDirection === 'CALL' || gDirection === 'PUT') && gDirection !== localDir) {
    combinedNote = `Conflito: motor local ${localDir} (${localQuality}%) x IA externa ${gDirection} (${providerLabel}, ${gConf}%).`
    next.consensus.conflicts.push(combinedNote)
    if (gStrong && !localStrong) {
      finalDir = 'WAIT'
      next.consensus.setupQuality = Math.max(0, Math.round(Math.min(localQuality, gConf) - 10))
      next.consensus.blockReasons.push('Conflito forte entre motor local e IA externa; resultado ajustado para WAIT por segurança.')
      next.consensus.blocked = true
      next.consensus.signal = 'HOLD'
    } else if (gStrong && localStrong) {
      finalDir = 'WAIT'
      next.consensus.setupQuality = Math.max(0, Math.round(next.consensus.setupQuality - 18))
      next.consensus.blockReasons.push('Conflito forte entre dois sinais de alta confiança; melhor aguardar.')
      next.consensus.blocked = true
      next.consensus.signal = 'HOLD'
    } else {
      next.consensus.setupQuality = Math.max(0, Math.round(next.consensus.setupQuality - 10))
      next.confidence = next.consensus.setupQuality
      next.consensus.reasons.push('Conflito moderado com IA externa: reduzir risco e aguardar confirmação extra.')
      if (next.consensus.setupQuality < 55) {
        finalDir = 'WAIT'
        next.consensus.blocked = true
        next.consensus.signal = 'HOLD'
        next.consensus.blockReasons.push('Qualidade caiu abaixo do mínimo seguro após conflito com IA externa.')
      }
    }
  } else {
    combinedNote = `IA externa (${providerLabel}) retornou ${gDirection} (confiança ${gConf}%${gConfluence != null ? `, confluência ${gConfluence}%` : ''}).`
    if (localDir !== 'WAIT' && gDirection === 'WAIT' && gConf >= 60) {
      next.consensus.setupQuality = Math.max(0, Math.round(next.consensus.setupQuality - 6))
      next.confidence = next.consensus.setupQuality
      next.consensus.reasons.push('IA externa recomendou WAIT; reduzir exposição.')
    }
  }

  if (finalDir !== next.consensus.direction) {
    next.consensus.direction = finalDir
    next.consensus.signal = finalDir === 'CALL' ? 'BUY' : finalDir === 'PUT' ? 'SELL' : 'HOLD'
    next.direction = finalDir
    next.signal = next.consensus.signal
    next.trend = finalDir === 'CALL' ? 'ALTA' : finalDir === 'PUT' ? 'BAIXA' : (g.trend === 'alta' ? 'ALTA' : g.trend === 'baixa' ? 'BAIXA' : 'LATERAL')
  }

  // Enrich with gateway fields
  if (g.expirationSeconds && !next.consensus.expirationSeconds) {
    next.consensus.expirationSeconds = g.expirationSeconds
    if (!next.consensus.expirationMinutes) next.consensus.expirationMinutes = Math.round(g.expirationSeconds / 60)
  }
  if (g.expirationMinutes && !next.consensus.expirationMinutes) {
    next.consensus.expirationMinutes = g.expirationMinutes
    next.consensus.expirationSuggestion = `${g.expirationMinutes} minuto(s) (sugerido pela IA externa)`
    next.duration = `${g.expirationMinutes} min`
  }
  if (g.support && (!next.support || next.support === 'N/D (escala visual)')) next.support = String(g.support)
  if (g.resistance && (!next.resistance || next.resistance === 'N/D (escala visual)')) next.resistance = String(g.resistance)
  if (g.marketCondition) next.consensus.reasons.push(`Contexto IA externa: ${g.marketCondition}${g.trend ? ` / tendência ${g.trend}` : ''}.`)
  if (g.invalidation) next.consensus.reasons.push(`Invalidação (IA externa): ${String(g.invalidation).slice(0, 220)}`)
  if (Array.isArray(g.patterns) && g.patterns.length) next.consensus.reasons.push(`Padrões IA externa: ${g.patterns.slice(0, 5).join(', ')}.`)

  next.consensus.reasons.push(combinedNote)
  if (g.reasons?.length) {
    next.consensus.reasons.push(`Razões IA externa: ${g.reasons.slice(0, 4).join(' | ')}`)
  }
  next.consensus.aiSummary = `${next.consensus.aiSummary} | Externa: ${gDirection} ${gConf}% (${providerLabel})`;
  next.summary = `${next.summary} | IA externa: ${gDirection} ${gConf}% (${providerLabel}).`
  next.recommendation = `${next.recommendation} Confirmação externa: ${gDirection} ${gConf}% via ${providerLabel}.`
  next.stages = next.stages.map((s) => s.id === 'gateway' ? { ...s, status: 'done', detail: `${gDirection} ${gConf}% • ${providerLabel}` } : s)

  // Ajusta horário de entrada conforme direção final combinada
  if (next.consensus.direction === 'WAIT') {
    next.consensus.entryTimeExact = null
    next.consensus.entryTimeBasis = null
  } else if (!next.consensus.entryTimeExact) {
    const entry = computeEntryTimeExact({
      now: new Date(),
      timeframe: next.timeframe,
      signalSpeed: next.consensus.signalSpeed,
    })
    next.consensus.entryTimeExact = entry.entryTimeExact
    next.consensus.entryTimeBasis = entry.basis
  }

  // mark done
  next.stages = next.stages.map((s) => s.id === 'done' ? { ...s, status: 'done', detail: `${next.consensus.direction} • Local + IA externa` } : s)
  return next
}

export default function App() {
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([])
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [savedCurrent, setSavedCurrent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stages, setStages] = useState<EngineStage[]>(INITIAL_STAGES)
  const [revealCountdown, setRevealCountdown] = useState<number>(0)
  const [signalRevealed, setSignalRevealed] = useState(false)

  useEffect(() => {
    setHistoryEntries(loadHistory())
    setWelcomeOpen(!getWelcomeSeen())
  }, [])

  useEffect(() => {
    if (!analysis || signalRevealed) return
    if (revealCountdown <= 0) {
      // momento da revelação: atualiza horário recomendado
      setAnalysis((prev) => {
        if (!prev) return prev
        if (prev.consensus.direction === 'WAIT') return prev
        const hh = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false })
        return {
          ...prev,
          consensus: {
            ...prev.consensus,
            entryTimeExact: hh,
            entryTimeBasis: 'Horário recomendado: confirmação 10s concluída (motor local + gateway IA).',
          },
        }
      })
      setSignalRevealed(true)
      return
    }
    const t = setTimeout(() => setRevealCountdown((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [analysis, revealCountdown, signalRevealed])

  function closeWelcome() {
    setWelcomeSeen()
    setWelcomeOpen(false)
  }

  async function handleAnalyze(file: File) {
    setError(null)
    setIsAnalyzing(true)
    setSavedCurrent(false)
    setStages(INITIAL_STAGES)
    try {
      const dataUrl = await fileToDataUrl(file)
      setImageUrl(dataUrl)
      const localResult = await analyzeChartImage(dataUrl, (nextStages) => {
        setStages(withGatewayStage(nextStages).map((s) => s.id === 'gateway' && s.status === 'pending' ? s : s))
      })

      // Gateway IA externa (fallback automático entre provedores)
      setStages((prev) => {
        const base = withGatewayStage(prev.length ? prev : localResult.stages)
        return base.map((s) => {
          if (s.id === 'gateway') return { ...s, status: 'running', detail: 'Consultando IAs externas (fallback automático por token/quota)...' }
          if (s.id === 'done') return { ...s, status: 'pending' }
          return s
        })
      })

      const gateway = await analyzeWithGateway({
        imageDataUrl: dataUrl,
        timeframe: localResult.timeframe,
        asset: undefined,
        mode: 'deep',
        context: [
          `Sinal local: ${localResult.direction}`,
          `Qualidade local: ${localResult.consensus.setupQuality}`,
          `Confluência: ${localResult.consensus.agreementCount}/${localResult.consensus.totalEvaluated}`,
          `Velocidade: ${localResult.consensus.signalSpeed}`,
          `Expiração local: ${localResult.consensus.expirationSuggestion || 'N/D'}`,
          `Tendência: ${localResult.trend}`,
          `Suporte: ${localResult.support}`,
          `Resistência: ${localResult.resistance}`,
          `Motivos locais: ${localResult.consensus.reasons.slice(0, 4).join(' || ')}`,
        ].join(' | '),
      })

      const merged = mergeGatewayResult(localResult, gateway)
      // horário recomendado = momento da revelação (10s após conclusão)
      const revealAt = new Date(Date.now() + 10000)
      const hh = revealAt.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false })
      if (merged.consensus.direction !== 'WAIT') {
        merged.consensus.entryTimeExact = hh
        merged.consensus.entryTimeBasis = 'Horário recomendado: 10 segundos após a conclusão da análise (motor local + gateway IA).'
        merged.entryTime = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false })
      } else {
        merged.consensus.entryTimeExact = null
        merged.consensus.entryTimeBasis = null
      }
      merged.consensus.aiSummary = `${merged.consensus.aiSummary} | Confirmação final em 10s.`

      setStages(withGatewayStage(merged.stages))
      setAnalysis(merged)
      setSignalRevealed(false)
      setRevealCountdown(10)
    } catch (err) {
      console.error(err)
      setError('Não foi possível analisar a imagem. Verifique se o arquivo é um gráfico válido e tente novamente.')
    } finally {
      setIsAnalyzing(false)
    }
  }

  function handleReset() {
    setAnalysis(null)
    setImageUrl(null)
    setSavedCurrent(false)
    setError(null)
    setStages(INITIAL_STAGES)
    setRevealCountdown(0)
    setSignalRevealed(false)
  }

  function handleSaved(entry: HistoryEntry) {
    const next = addHistoryEntry(entry)
    setHistoryEntries(next)
    setSavedCurrent(true)
    if (analysis) {
      try {
        appendAuditRecord(analysis, entry.asset)
      } catch (e) {
        console.warn('Falha ao registrar auditoria da análise:', e)
      }
    }
  }

  function handleDelete(id: string) {
    const next = deleteHistoryEntry(id)
    setHistoryEntries(next)
  }

  function handleClear() {
    const next = clearHistory()
    setHistoryEntries(next)
  }

  function handleUpdate(id: string, patch: Partial<Pick<HistoryEntry, 'outcome' | 'profitLossValue' | 'notes'>>) {
    const next = updateHistoryEntry(id, patch)
    setHistoryEntries(next)
  }

  return (
    <div className="min-h-screen bg-background">
      <TickerBar />

      <Header onOpenHistory={() => setHistoryOpen(true)} />

      <main className="max-w-lg mx-auto px-4 py-6 pb-10">
        {error && (
          <div className="mb-4 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {analysis && imageUrl ? (
          <AnalysisResultView
            result={analysis}
            imageUrl={imageUrl}
            onReset={handleReset}
            onSaved={handleSaved}
            alreadySaved={savedCurrent}
            revealCountdown={revealCountdown}
            signalRevealed={signalRevealed}
          />
        ) : (
          <UploadView onAnalyze={handleAnalyze} isAnalyzing={isAnalyzing} stages={stages} />
        )}
      </main>

      <WelcomeModal open={welcomeOpen} onClose={closeWelcome} />

      <HistoryDrawer
        open={historyOpen}
        entries={historyEntries}
        onClose={() => setHistoryOpen(false)}
        onDelete={handleDelete}
        onClear={handleClear}
        onUpdate={handleUpdate}
      />
    </div>
  )
}
