import { useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  Clock,
  History,
  RefreshCw,
  Shield,
  Target,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react'
import type { AnalysisResult, HistoryEntry, SpecialistResult } from '../types'
import { createId } from '../lib/history'

interface Props {
  result: AnalysisResult
  imageUrl: string
  onReset: () => void
  onSaved: (entry: HistoryEntry) => void
  alreadySaved: boolean
  revealCountdown?: number
  signalRevealed?: boolean
}

type Tab = 'resumo' | 'reconhecimento' | 'especialistas' | 'padroes' | 'indicadores'

function signalText(direction: AnalysisResult['direction']) {
  if (direction === 'CALL') return 'CALL'
  if (direction === 'PUT') return 'PUT'
  return 'WAIT'
}

function signalSubtext(direction: AnalysisResult['direction']) {
  if (direction === 'CALL') return 'COMPRA'
  if (direction === 'PUT') return 'VENDA'
  return 'AGUARDAR'
}

function signalTheme(direction: AnalysisResult['direction']) {
  if (direction === 'CALL') {
    return {
      text: 'text-secondary',
      border: 'border-secondary/40',
      bg: 'bg-secondary/10',
      softBg: 'bg-secondary/10',
      softBorder: 'border-secondary/40',
      bar: 'bg-secondary',
      glow: '0 0 30px oklch(0.78 0.135 88 / 0.18)',
      Icon: TrendingUp,
    }
  }
  if (direction === 'PUT') {
    return {
      text: 'text-destructive',
      border: 'border-destructive/40',
      bg: 'bg-destructive/10',
      softBg: 'bg-destructive/10',
      softBorder: 'border-destructive/40',
      bar: 'bg-destructive',
      glow: '0 0 30px oklch(0.58 0.17 25 / 0.15)',
      Icon: TrendingDown,
    }
  }
  return {
    text: 'text-foreground/80',
    border: 'border-foreground/20',
    bg: 'bg-foreground/5',
    softBg: 'bg-foreground/5',
    softBorder: 'border-foreground/20',
    bar: 'bg-foreground/50',
    glow: '0 0 30px oklch(0.85 0.01 90 / 0.08)',
    Icon: CircleMinus,
  }
}

function indicatorBadge(signal: 'ALTA' | 'BAIXA' | 'NEUTRO') {
  if (signal === 'ALTA') return 'bg-secondary/15 text-secondary border-secondary/40'
  if (signal === 'BAIXA') return 'bg-destructive/15 text-destructive border-destructive/40'
  return 'bg-muted text-muted-foreground border-border'
}

function directionBadge(direction: SpecialistResult['direction']) {
  if (direction === 'CALL') return 'bg-secondary/15 text-secondary border-secondary/40'
  if (direction === 'PUT') return 'bg-destructive/15 text-destructive border-destructive/40'
  return 'bg-muted text-muted-foreground border-border'
}

function statusBadge(status: SpecialistResult['status']) {
  if (status === 'ok') return { label: 'OK', cls: 'bg-secondary/10 text-secondary border-secondary/30' }
  if (status === 'blocked') return { label: 'BLOQUEADO', cls: 'bg-destructive/10 text-destructive border-destructive/30' }
  if (status === 'not_trained') return { label: 'NÃO TREINADO', cls: 'bg-primary/10 text-primary border-primary/30' }
  if (status === 'unavailable') return { label: 'INDISPONÍVEL', cls: 'bg-muted text-muted-foreground border-border' }
  return { label: 'PULADO', cls: 'bg-muted text-muted-foreground border-border' }
}

function qualityColor(score: number) {
  if (score >= 70) return 'text-secondary'
  if (score >= 40) return 'text-primary'
  return 'text-destructive'
}

export function AnalysisResultView({ result, imageUrl, onReset, onSaved, alreadySaved, revealCountdown = 0, signalRevealed = true }: Props) {
  const [tab, setTab] = useState<Tab>('resumo')
  const [saveOpen, setSaveOpen] = useState(false)
  const [assetName, setAssetName] = useState('')
  const [saved, setSaved] = useState(alreadySaved)
  const [expandedSpecialist, setExpandedSpecialist] = useState<string | null>(null)

  const theme = signalTheme(result.direction)
  const SignalIcon = theme.Icon

  const trendSpecialist = result.specialists.find((s) => s.id === 'trend')
  const momentumSpecialist = result.specialists.find((s) => s.id === 'momentum')
  const bollSpecialist = result.specialists.find((s) => s.id === 'bollinger')
  const structureSpecialist = result.specialists.find((s) => s.id === 'structure')
  const paSpecialist = result.specialists.find((s) => s.id === 'priceAction')

  const rsiValue = (momentumSpecialist?.meta as any)?.rsi14
  const ema20 = (trendSpecialist?.meta as any)?.ema20
  const ema50 = (trendSpecialist?.meta as any)?.ema50
  const trendLabel = (trendSpecialist?.meta as any)?.trendLabel ?? result.trend
  const bbPercentB = (bollSpecialist?.meta as any)?.percentB

  function handleSave() {
    const entry: HistoryEntry = {
      id: createId(),
      createdAt: new Date().toISOString(),
      asset: assetName.trim(),
      signal: result.signal,
      confidence: result.confidence,
      trend: result.trend,
      support: result.support,
      resistance: result.resistance,
      riskReward: result.riskReward,
      outcome: 'pending',
      profitLossValue: '',
      notes: '',
      imageUrl,
      direction: result.direction,
      timeframe: result.timeframe,
      setupQuality: result.consensus.setupQuality,
      statisticalProbability: result.consensus.statisticalProbability,
      marketType: result.marketType,
      imageQuality: result.imageQuality,
      candlesDetected: result.extraction.candlesDetected,
      blockReasons: result.consensus.blockReasons,
      engineVersion: result.engineVersion,
    }
    onSaved(entry)
    setSaved(true)
    setSaveOpen(false)
  }

  const emaCondition = ema20 != null && ema50 != null
    ? (ema20 > ema50 ? 'EMA 20 acima da EMA 50' : ema20 < ema50 ? 'EMA 20 abaixo da EMA 50' : 'EMA 20 próxima da EMA 50')
    : 'EMAs indisponíveis'

  return (
    <div className="space-y-4">
      <div className="rounded-2xl overflow-hidden border border-border shadow-md">
        <div className="relative">
          <img alt="Gráfico analisado" className="w-full h-32 object-cover" src={imageUrl} />
          <div className="absolute inset-0 bg-background/30 flex items-end justify-between p-3 gap-2">
            <div className="flex items-center gap-1.5 bg-background/80 rounded-full px-2.5 py-1 backdrop-blur-sm border border-border">
              <span className="text-[10px] font-semibold text-muted-foreground">Mega IA v{result.engineVersion} • {result.specialists.filter(s => s.status === 'ok').length} IAs ativas</span>
            </div>
            <div className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 backdrop-blur-sm ${result.consensus.blocked ? 'bg-destructive/90' : 'bg-secondary/90'}`}>
              {result.consensus.blocked ? <AlertTriangle className="w-3 h-3 text-destructive-foreground" aria-hidden="true" /> : <CircleCheck className="w-3 h-3 text-secondary-foreground" aria-hidden="true" />}
              <span className={`text-[11px] font-semibold ${result.consensus.blocked ? 'text-destructive-foreground' : 'text-secondary-foreground'}`}>
                {result.consensus.blocked ? 'Sem confluência (WAIT)' : 'Análise concluída'}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="w-full space-y-4 animate-fade-in-up">
        {/* Main signal */}
        <div className={`rounded-2xl border-2 p-6 ${theme.border} ${theme.bg}`} style={{ boxShadow: theme.glow }}>
          {!signalRevealed && (
            <div className="mb-4 rounded-xl border border-primary/40 bg-primary/10 p-4 text-center">
              <p className="text-xs font-bold tracking-wider text-primary uppercase">Análise concluída • confirmação final</p>
              <p className="text-4xl font-black text-foreground mt-2">{revealCountdown}s</p>
              <p className="text-[11px] text-muted-foreground mt-2">Aguardando contagem para revelar o sinal (base: motor local + gateway IA)...</p>
            </div>
          )}
          <div className="flex items-center justify-between mb-4 gap-3">
            <div className="flex items-center gap-3">
              <div className={`p-3 rounded-xl border ${theme.softBg} ${theme.softBorder}`}>
                <SignalIcon className={`w-7 h-7 ${theme.text}`} aria-hidden="true" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground font-medium tracking-wider uppercase">Sinal do motor (consenso)</p>
                <h2 className={`text-3xl font-black tracking-wide leading-none ${theme.text}`}>{signalRevealed ? signalText(result.direction) : '...'}</h2>
                <p className="text-[11px] text-muted-foreground mt-1 tracking-wider">{signalRevealed ? signalSubtext(result.direction) : 'AGUARDANDO CONFIRMAÇÃO'}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground mb-1">Qualidade do setup</p>
              <div className="flex items-center gap-1.5 justify-end">
                <div className="w-16 h-2 bg-muted rounded-full overflow-hidden">
                  <div className={`h-full rounded-full transition-all ${theme.bar}`} style={{ width: `${result.consensus.setupQuality}%` }} />
                </div>
                <span className={`text-lg font-black ${theme.text}`}>{result.consensus.setupQuality}</span>
                <span className="text-[11px] text-muted-foreground">/100</span>
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">Não é probabilidade de acerto</p>
            </div>
          </div>

          {result.consensus.statisticalProbability !== null && (
            <div className="mb-3 rounded-xl border border-border bg-background/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">Probabilidade estatística (modelo local):</span>{' '}
                {(result.consensus.statisticalProbability * 100).toFixed(1)}% — depende de treino/dados históricos e não garante resultado.
              </p>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div className="bg-background/50 rounded-xl p-3 border border-border text-center">
              <Activity className="w-4 h-4 mx-auto mb-1 text-muted-foreground" aria-hidden="true" />
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Tendência</p>
              <p className="text-sm font-bold text-foreground mt-0.5">{result.trend}</p>
            </div>
            <div className="bg-background/50 rounded-xl p-3 border border-border text-center">
              <Shield className="w-4 h-4 mx-auto mb-1 text-muted-foreground" aria-hidden="true" />
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Suporte</p>
              <p className="text-sm font-bold text-foreground mt-0.5 truncate" title={result.support}>{result.support}</p>
            </div>
            <div className="bg-background/50 rounded-xl p-3 border border-border text-center">
              <Target className="w-4 h-4 mx-auto mb-1 text-muted-foreground" aria-hidden="true" />
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Resistência</p>
              <p className="text-sm font-bold text-foreground mt-0.5 truncate" title={result.resistance}>{result.resistance}</p>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs">
              {result.breakout ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                  <span className="text-primary font-semibold">Rompimento/falso rompimento detectado</span>
                </>
              ) : (
                <>
                  <Activity className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="text-muted-foreground font-semibold">Sem rompimento confirmado</span>
                </>
              )}
            </div>
            <div className="ml-auto flex items-center gap-1.5 text-xs">
              <BarChart3 className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
              <span className="text-muted-foreground">Risco/Retorno:</span>
              <span className="font-bold text-foreground">{result.riskReward}</span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Velocidade</p>
              <p className={`text-sm font-bold mt-0.5 ${result.consensus.signalSpeed === 'RAPIDO' ? 'text-secondary' : result.consensus.signalSpeed === 'MODERADO' ? 'text-primary' : 'text-muted-foreground'}`}>{result.consensus.signalSpeed}</p>
            </div>
            <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Oportunidade</p>
              <p className={`text-sm font-bold mt-0.5 ${qualityColor(result.consensus.opportunityScore)}`}>{result.consensus.opportunityScore}/100</p>
            </div>
            <div className="bg-background/50 rounded-xl p-2.5 border border-border text-center">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Expiração</p>
              <p className="text-sm font-bold mt-0.5 text-foreground">{result.consensus.expirationSeconds ? (result.consensus.expirationSeconds === 60 ? '1 min' : `${result.consensus.expirationSeconds} seg`) : (result.consensus.expirationMinutes ? `${result.consensus.expirationMinutes} min` : 'N/D')}</p>
            </div>
          </div>

          {signalRevealed && result.direction !== 'WAIT' && result.consensus.entryTimeExact && (
            <div className={`mt-3 rounded-xl border px-3 py-2 ${theme.softBorder} ${theme.softBg}`}>
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Horário de entrada recomendado ({result.direction})</p>
              <p className={`text-xl font-black ${theme.text}`}>{result.consensus.entryTimeExact} <span className="text-xs font-semibold text-muted-foreground">(Brasília)</span></p>
            </div>
          )}

          <div className="mt-3 rounded-xl border border-border bg-background/40 px-3 py-2">
            <p className="text-[11px] text-muted-foreground"><span className="font-semibold text-foreground">Resumo IA:</span> {result.consensus.aiSummary}</p>
          </div>
        </div>

        {/* Key metrics */}
        <div className="bg-card rounded-2xl border border-border p-4">
          <div className="flex items-center gap-2 mb-3">
            <Brain className="w-4 h-4 text-primary" aria-hidden="true" />
            <h3 className="text-sm font-bold text-foreground">Leitura do motor</h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Metric label="Qualidade da imagem" value={`${result.imageQuality}%`} tone={qualityColor(result.imageQuality)} />
            <Metric label="Timeframe" value={result.timeframe === 'UNKNOWN' ? 'Não identificado' : result.timeframe} />
            <Metric label="Candles detectados" value={String(result.extraction.candlesDetected)} />
            <Metric label="Escala" value={result.extraction.scale === 'pixel-normalized' ? 'Normalizada (visual)' : 'Eixo estimado'} />
            <Metric label="Tendência (IA)" value={String(trendLabel)} />
            <Metric label="Condição EMAs" value={emaCondition} />
            <Metric label="RSI (14)" value={typeof rsiValue === 'number' ? rsiValue.toFixed(2) : 'N/D'} />
            <Metric label="Bollinger %B" value={typeof bbPercentB === 'number' ? bbPercentB.toFixed(3) : 'N/D'} />
            <Metric label="Price Action" value={paSpecialist?.direction ?? 'N/D'} />
            <Metric label="Estrutura" value={structureSpecialist?.direction ?? 'N/D'} />
          </div>
        </div>

        {/* Entry/expiration */}
        <div className="bg-card rounded-2xl border border-border p-4">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-primary" aria-hidden="true" />
            <h3 className="text-sm font-bold text-foreground">Entrada e Expiração (IA)</h3>
          </div>
          {signalRevealed && result.direction !== 'WAIT' && result.consensus.entryTimeExact && (
            <div className={`p-4 rounded-xl border-2 mb-3 ${theme.softBorder} ${theme.softBg}`}>
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Horário recomendado de entrada ({result.direction})</p>
              <p className={`text-3xl font-black mt-1 tracking-wide ${theme.text}`}>{result.consensus.entryTimeExact}</p>
              <p className="text-[11px] text-muted-foreground mt-1">Horário de Brasília (após confirmação de 10 segundos)</p>
              {result.consensus.entryTimeBasis && <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{result.consensus.entryTimeBasis}</p>}
            </div>
          )}

          <div className={`p-3 rounded-xl border-2 mb-3 ${theme.softBorder} ${theme.softBg}`}>
            <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Janela de entrada</p>
            <p className={`text-sm font-semibold mt-1 ${theme.text}`}>
              {result.consensus.entryWindow ?? 'Sem janela de entrada validada (WAIT).'}
            </p>
          </div>
                    <div className="grid grid-cols-2 gap-2 mb-3">
            <div className="rounded-xl border border-border bg-background/40 p-3">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Expiração recomendada</p>
              <p className="text-lg font-black text-foreground mt-1">{result.consensus.expirationSeconds ? (result.consensus.expirationSeconds === 60 ? '1 min' : `${result.consensus.expirationSeconds} seg`) : (result.consensus.expirationMinutes ? `${result.consensus.expirationMinutes} min` : '—')}</p>
              <p className="text-[11px] text-muted-foreground mt-1">{result.consensus.expirationSuggestion ?? 'Não sugerida'}</p>
            </div>
            <div className="rounded-xl border border-border bg-background/40 p-3">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Alternativa</p>
              <p className="text-sm font-bold text-foreground mt-1">{result.consensus.expirationAlt ?? '—'}</p>
              <p className="text-[11px] text-muted-foreground mt-1">Ajuste conforme confirmação</p>
            </div>
          </div>
          <div className="space-y-2 text-xs text-muted-foreground">
            <p><span className="font-semibold text-foreground">Horário da análise (Brasília):</span> {result.entryTime}</p>
            <p className="leading-relaxed">{result.consensus.expirationBasis ?? 'Sem base histórica validada para sugerir expiração automaticamente.'}</p>
          </div>
        </div>

        {/* Gateway / External AI attempts */}
        {(() => {
          const ext = result.specialists.find((s: any) => s.id === 'externalAi');
          const attempts = (ext?.meta as any)?.gateway?.attempts || (ext?.meta as any)?.attempts || [];
          if (!ext) return null;
          return (
            <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Brain className="w-4 h-4 text-primary" aria-hidden="true" />
                <h3 className="text-sm font-bold text-foreground">Gateway de IA (fallback automático)</h3>
                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${ext.status === 'ok' ? 'bg-secondary/10 text-secondary border-secondary/30' : 'bg-muted text-muted-foreground border-border'}`}>{ext.status === 'ok' ? 'OK' : 'FALLBACK'}</span>
              </div>
              <p className="text-xs text-muted-foreground">{ext.justification}</p>
              {Array.isArray(attempts) && attempts.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-foreground">Tentativas (ordem / fallback)</p>
                  {attempts.map((a: any, i: number) => (
                    <div key={i} className="flex items-start justify-between gap-3 text-xs border-b border-border/50 pb-1.5 last:border-0 last:pb-0">
                      <span className="text-muted-foreground">{a.name || a.provider} {a.model ? `(${a.model})` : ''}</span>
                      <span className={a.ok ? 'text-secondary font-medium' : 'text-destructive font-medium'}>
                        {a.ok ? 'OK' : `Falhou${a.quotaOrTokenError ? ' (token/quota)' : ''}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {ext.evidences?.length > 0 && (
                <div className="space-y-1">
                  {ext.evidences.slice(0,6).map((e: any, i: number) => (
                    <div key={i} className="flex items-start justify-between gap-3 text-xs">
                      <span className="text-muted-foreground">{e.label}</span>
                      <span className="text-foreground font-medium text-right">{e.value}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Block reasons */}
        {result.consensus.blockReasons.length > 0 && (
          <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Motivos de bloqueio / cautela</h3>
            </div>
            <ul className="space-y-1.5">
              {result.consensus.blockReasons.map((reason, i) => (
                <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                  <span className="text-primary mt-0.5">•</span>
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 bg-muted/50 rounded-xl p-1 border border-border overflow-x-auto">
          {([
            { key: 'resumo', label: 'Resumo' },
            { key: 'reconhecimento', label: 'Cores/Indicadores' },
            { key: 'especialistas', label: 'Especialistas' },
            { key: 'padroes', label: 'Padrões' },
            { key: 'indicadores', label: 'Indicadores' },
          ] as { key: Tab; label: string }[]).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex-1 min-w-[88px] text-xs font-semibold py-2 rounded-lg transition-all ${
                tab === t.key
                  ? 'bg-card text-foreground shadow-sm border border-border'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'resumo' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-2">
              <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Resumo da decisão</h3>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">{result.summary}</p>
            <div className={`flex items-start gap-2 mt-2 p-3 rounded-xl border ${theme.softBorder} ${theme.softBg}`}>
              <CircleCheck className={`w-4 h-4 mt-0.5 shrink-0 ${theme.text}`} aria-hidden="true" />
              <p className={`text-xs font-medium ${theme.text}`}>{result.summaryNote}</p>
            </div>

            <div className="pt-2 space-y-2">
              <p className="text-[11px] font-semibold text-foreground">Motivo do consenso (IA Master + especialistas)</p>
              <ul className="space-y-1.5">
                {result.consensus.reasons.slice(0, 8).map((r, i) => (
                  <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                    <span className="text-primary mt-0.5">•</span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>

            {result.consensus.conflicts.length > 0 && (
              <div className="pt-2 space-y-2">
                <p className="text-[11px] font-semibold text-foreground">Conflitos detectados</p>
                {result.consensus.conflicts.map((c, i) => (
                  <p key={i} className="text-xs text-muted-foreground">{c}</p>
                ))}
              </div>
            )}

            <div className="pt-2 space-y-1.5">
              <p className="text-[11px] font-semibold text-foreground">Notas da extração visual</p>
              {result.extraction.notes.map((n, i) => (
                <p key={i} className="text-xs text-muted-foreground leading-relaxed">{n}</p>
              ))}
              {result.imageQualityIssues.map((n, i) => (
                <p key={`q-${i}`} className="text-xs text-destructive/90 leading-relaxed">{n}</p>
              ))}
            </div>
          </div>
        )}

        {tab === 'reconhecimento' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-4 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-1">
              <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">NEXUS COLOR RECOGNITION ENGINE</h3>
            </div>
            <p className="text-xs text-muted-foreground">
              Reconhecimento visual por cor + posição + continuidade + geometria. A qualidade visual não é probabilidade de acerto da operação.
            </p>

            <div className="grid grid-cols-2 gap-2">
              <Metric label="Status do reconhecimento" value={result.visualRecognition.status.toUpperCase()} />
              <Metric label="Qualidade visual geral" value={`${result.visualRecognition.overallQuality}%`} tone={qualityColor(result.visualRecognition.overallQuality)} />
            </div>

            {result.visualRecognition.warnings.length > 0 && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-foreground">Avisos</p>
                {result.visualRecognition.warnings.map((w, i) => (
                  <p key={i} className="text-xs text-muted-foreground">{w}</p>
                ))}
              </div>
            )}

            <div className="space-y-2">
              {result.visualRecognition.indicators.map((ind) => {
                const statusCls = ind.status === 'IDENTIFICADO'
                  ? 'bg-secondary/10 text-secondary border-secondary/30'
                  : ind.status === 'PARCIAL'
                    ? 'bg-primary/10 text-primary border-primary/30'
                    : 'bg-muted text-muted-foreground border-border'
                return (
                  <div key={ind.name} className="rounded-xl border border-border bg-muted/20 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-foreground">{ind.name}</p>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${statusCls}`}>{ind.status}</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5">Região: {ind.region === 'main_chart' ? 'Gráfico principal' : ind.region === 'rsi_panel' ? 'Painel RSI' : 'Desconhecida'}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[10px] text-muted-foreground">Qualidade</p>
                        <p className={`text-sm font-bold ${qualityColor(ind.quality)}`}>{ind.quality}%</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 mt-2 text-[11px]">
                      <div><span className="text-muted-foreground">Cor esperada: </span><span className="text-foreground font-medium">{ind.expectedColor}</span></div>
                      <div><span className="text-muted-foreground">Cor detectada: </span><span className="text-foreground font-medium">{ind.detectedColor ?? 'N/D'}</span></div>
                      <div><span className="text-muted-foreground">Continuidade: </span><span className="text-foreground font-medium">{ind.continuity}%</span></div>
                      <div><span className="text-muted-foreground">Pontos: </span><span className="text-foreground font-medium">{ind.pointsCount}</span></div>
                    </div>
                    {ind.notes.length > 0 && (
                      <p className="text-[11px] text-muted-foreground mt-2 leading-relaxed">{ind.notes[0]}</p>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
              <p className="text-[11px] font-semibold text-foreground">Leitura geométrica (EMAs)</p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div><span className="text-muted-foreground">EMA20 acima EMA50: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.emaAlignment.ema20AboveEma50)}</span></div>
                <div><span className="text-muted-foreground">EMA20 acima EMA100: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.emaAlignment.ema20AboveEma100)}</span></div>
                <div><span className="text-muted-foreground">Inclinação EMA20: </span><span className="text-foreground font-medium">{fmtSlope(result.visualRecognition.emaAlignment.ema20Slope)}</span></div>
                <div><span className="text-muted-foreground">Inclinação EMA50: </span><span className="text-foreground font-medium">{fmtSlope(result.visualRecognition.emaAlignment.ema50Slope)}</span></div>
                <div><span className="text-muted-foreground">Cruzamento 20/50: </span><span className="text-foreground font-medium">{fmtCross(result.visualRecognition.emaAlignment.cross20_50)}</span></div>
                <div><span className="text-muted-foreground">Separação: </span><span className="text-foreground font-medium">{fmtSep(result.visualRecognition.emaAlignment.separation)}</span></div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
              <p className="text-[11px] font-semibold text-foreground">Leitura geométrica (Bollinger)</p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div><span className="text-muted-foreground">Preço perto superior: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.bollingerVisual.priceNearUpper)}</span></div>
                <div><span className="text-muted-foreground">Preço perto inferior: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.bollingerVisual.priceNearLower)}</span></div>
                <div><span className="text-muted-foreground">Rejeição superior: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.bollingerVisual.rejectionUpper)}</span></div>
                <div><span className="text-muted-foreground">Rejeição inferior: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.bollingerVisual.rejectionLower)}</span></div>
                <div><span className="text-muted-foreground">Squeeze: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.bollingerVisual.squeeze)}</span></div>
                <div><span className="text-muted-foreground">Expansão: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.bollingerVisual.expansion)}</span></div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-background/40 p-3 space-y-2">
              <p className="text-[11px] font-semibold text-foreground">Leitura geométrica (RSI visual)</p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div><span className="text-muted-foreground">Linha RSI detectada: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.rsiVisual.rsiLineDetected)}</span></div>
                <div><span className="text-muted-foreground">Posição: </span><span className="text-foreground font-medium">{fmtRsiPos(result.visualRecognition.rsiVisual.position)}</span></div>
                <div><span className="text-muted-foreground">Direção: </span><span className="text-foreground font-medium">{fmtSlope(result.visualRecognition.rsiVisual.direction === 'unknown' ? null : result.visualRecognition.rsiVisual.direction)}</span></div>
                <div><span className="text-muted-foreground">Saindo de sobrevenda: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.rsiVisual.leavingOversold)}</span></div>
                <div><span className="text-muted-foreground">Saindo de sobrecompra: </span><span className="text-foreground font-medium">{fmtBool(result.visualRecognition.rsiVisual.leavingOverbought)}</span></div>
                <div><span className="text-muted-foreground">Valor numérico por pixel: </span><span className="text-foreground font-medium">Não permitido</span></div>
              </div>
            </div>
          </div>
        )}

        {tab === 'especialistas' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-1">
              <Brain className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Especialistas (Mega IA Ensemble)</h3>
            </div>
            <p className="text-xs text-muted-foreground mb-2">
              Concordância: {result.consensus.agreementCount}/{result.consensus.totalEvaluated} na direção dominante. Conflitos reduzem a qualidade do setup.
            </p>

            {result.specialists.map((s) => {
              const expanded = expandedSpecialist === s.id
              const st = statusBadge(s.status)
              return (
                <div key={s.id} className="rounded-xl border border-border bg-muted/20 overflow-hidden">
                  <button
                    onClick={() => setExpandedSpecialist(expanded ? null : s.id)}
                    className="w-full p-3 flex items-start gap-3 text-left"
                  >
                    <div className="mt-0.5">
                      {s.status === 'ok' ? <CheckCircle2 className="w-4 h-4 text-secondary" /> : s.status === 'blocked' ? <XCircle className="w-4 h-4 text-destructive" /> : <CircleAlert className="w-4 h-4 text-primary" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-foreground">{s.name}</p>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${st.cls}`}>{st.label}</span>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${directionBadge(s.direction)}`}>{s.direction}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">{s.role}</p>
                      <div className="flex items-center gap-3 mt-1.5 text-[10px] text-muted-foreground flex-wrap">
                        <span>Conf. técnica: <span className="font-semibold text-foreground">{s.technicalConfidence}/100</span></span>
                        <span>Qualidade dados: <span className="font-semibold text-foreground">{s.dataQuality}%</span></span>
                      </div>
                    </div>
                    <div className="shrink-0 text-muted-foreground mt-1">
                      {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </button>

                  {expanded && (
                    <div className="px-3 pb-3 border-t border-border/60 pt-3 space-y-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">Justificativa</p>
                        <p className="text-xs text-muted-foreground leading-relaxed">{s.justification || 'Sem justificativa.'}</p>
                      </div>

                      {s.evidences.length > 0 && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">Evidências</p>
                          <div className="space-y-1">
                            {s.evidences.map((e, i) => (
                              <div key={i} className="flex items-start justify-between gap-3 text-xs">
                                <span className="text-muted-foreground">{e.label}</span>
                                <span className="text-foreground font-medium text-right">{e.value}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {s.missing.length > 0 && (
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1">Não confirmado / limitações</p>
                          <ul className="space-y-1">
                            {s.missing.map((m, i) => (
                              <li key={i} className="text-xs text-muted-foreground flex items-start gap-2">
                                <span className="text-primary mt-0.5">•</span>
                                <span>{m}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {tab === 'padroes' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-3">
              <BarChart3 className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Padrões de Candles (Price Action)</h3>
            </div>
            {result.patterns.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum padrão avaliado.</p>
            )}
            {result.patterns.map((p) => (
              <div
                key={p.name}
                className={`flex items-start gap-3 p-3 rounded-xl border transition-all ${
                  p.detected ? 'border-primary/40 bg-primary/8' : 'border-border bg-muted/20 opacity-60'
                }`}
              >
                <div className="mt-0.5">
                  {p.detected ? (
                    <CircleCheck className="w-4 h-4 text-primary" aria-hidden="true" />
                  ) : (
                    <CircleAlert className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <p className="text-sm font-semibold text-foreground">{p.name}</p>
                    {p.detected && p.confidence && (
                      <span className="text-xs font-bold text-primary">{p.confidence}%</span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-snug">{p.description}</p>
                </div>
                {p.detected && <ChevronRight className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />}
              </div>
            ))}
          </div>
        )}

        {tab === 'indicadores' && (
          <div className="bg-card rounded-2xl border border-border p-5 space-y-3 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-3">
              <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">Indicadores Técnicos</h3>
            </div>
            {result.indicators.map((ind) => (
              <div key={ind.name} className="flex items-start gap-3 p-3 rounded-xl border border-border bg-muted/20">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-1 gap-2">
                    <p className="text-sm font-semibold text-foreground">{ind.name}</p>
                    <span className={`text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded border ${indicatorBadge(ind.signal)}`}>
                      {ind.signal}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-snug">{ind.description}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-bold text-foreground">{ind.value}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Save / Saved */}
        {saved && !saveOpen ? (
          <div className="flex items-center justify-center gap-2 py-3 rounded-xl border border-secondary/40 bg-secondary/10 text-secondary text-sm font-semibold">
            <CircleCheck className="w-4 h-4" aria-hidden="true" />
            Salvo no histórico!
          </div>
        ) : saveOpen ? (
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-foreground">Salvar operação</p>
              <button onClick={() => setSaveOpen(false)} className="text-muted-foreground hover:text-foreground transition-colors">
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-muted-foreground uppercase tracking-wider font-medium">
                Nome do ativo (opcional)
              </label>
              <input
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="Ex: EUR/USD, OTC, BTC/USD..."
                className="w-full px-3 py-2 rounded-lg bg-input border border-border text-sm text-foreground placeholder:text-muted-foreground/50 outline-none focus:border-primary transition-colors"
                type="text"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setSaveOpen(false)}
                className="flex-1 py-2 rounded-lg border border-border text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={handleSave}
                className="flex-1 py-2 rounded-lg nexus-gradient-btn text-primary-foreground text-sm font-bold hover:opacity-90 transition-all"
              >
                Salvar
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setSaveOpen(true)}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 transition-all text-sm font-semibold"
          >
            <History className="w-4 h-4" aria-hidden="true" />
            Salvar no Histórico
          </button>
        )}

        <button
          onClick={onReset}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-all text-sm font-medium"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          Analisar outro gráfico
        </button>
      </div>
    </div>
  )
}

function fmtBool(v: boolean | null | undefined): string {
  if (v === null || v === undefined) return 'N/D'
  return v ? 'Sim' : 'Não'
}
function fmtSlope(v: 'up' | 'down' | 'flat' | null | undefined): string {
  if (!v) return 'N/D'
  if (v === 'up') return 'Subindo'
  if (v === 'down') return 'Caindo'
  return 'Estável'
}
function fmtCross(v: 'bullish' | 'bearish' | 'none' | null | undefined): string {
  if (!v) return 'N/D'
  if (v === 'bullish') return 'Bullish'
  if (v === 'bearish') return 'Bearish'
  return 'Nenhum'
}
function fmtSep(v: 'wide' | 'moderate' | 'tight' | null | undefined): string {
  if (!v) return 'N/D'
  if (v === 'wide') return 'Ampla'
  if (v === 'moderate') return 'Moderada'
  return 'Apertada'
}
function fmtRsiPos(v: string | null | undefined): string {
  const map: Record<string, string> = { above_70: 'Acima de 70', near_70: 'Próximo de 70', between: 'Entre 30 e 70', near_30: 'Próximo de 30', below_30: 'Abaixo de 30', unknown: 'Indeterminada' }
  return v ? (map[v] ?? v) : 'N/D'
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="bg-background/50 rounded-xl p-2.5 border border-border">
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className={`text-sm font-bold mt-0.5 ${tone ?? 'text-foreground'}`}>{value}</p>
    </div>
  )
}
