import type { Candle, ChartExtraction, RecognizedIndicatorLine, VisualIndicatorRecognition, IndicatorRecognitionStatus } from './types'
import { clamp } from './utils'

/**
 * NEXUS COLOR RECOGNITION ENGINE
 *
 * Real pixel-based indicator recognition (Canvas + RGB/HSV heuristics).
 * - Uses color + position + continuity + geometry (not color alone).
 * - Marks indicators as IDENTIFICADO / PARCIAL / NAO_IDENTIFICADO.
 * - Does NOT fabricate numeric indicator values from pixels.
 */

interface RGB { r: number; g: number; b: number }
interface HSV { h: number; s: number; v: number }
interface Pt { x: number; y: number }

interface LineSample {
  points: Pt[]
  minX: number
  maxX: number
  meanY: number
  lastY: number | null
  slope: number | null
  continuity: number
  colorSample: RGB | null
}

const EMA20_COLOR: RGB = { r: 255, g: 215, b: 0 }    // #FFD700
const EMA50_COLOR: RGB = { r: 0, g: 191, b: 255 }     // #00BFFF
const EMA100_COLOR: RGB = { r: 255, g: 140, b: 0 }    // #FF8C00
const EMA200_COLOR: RGB = { r: 255, g: 255, b: 255 }  // #FFFFFF
const BB_CYAN: RGB = { r: 0, g: 229, b: 255 }         // #00E5FF
const BB_MIDDLE: RGB = { r: 160, g: 160, b: 160 }     // #A0A0A0
const RSI_PURPLE: RGB = { r: 192, g: 132, b: 252 }    // #C084FC
const RSI_OB: RGB = { r: 255, g: 82, b: 82 }          // #FF5252
const RSI_OS: RGB = { r: 0, g: 200, b: 83 }           // #00C853

function rgbToHsv(r: number, g: number, b: number): HSV {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  if (d !== 0) {
    switch (max) {
      case rn: h = ((gn - bn) / d) % 6; break
      case gn: h = (bn - rn) / d + 2; break
      default: h = (rn - gn) / d + 4; break
    }
    h *= 60
    if (h < 0) h += 360
  }
  const s = max === 0 ? 0 : d / max
  return { h, s, v: max }
}

function colorDistance(a: RGB, b: RGB): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2)
}

function matchesTarget(rgb: RGB, target: RGB, opts?: { maxDist?: number; hueTol?: number; minS?: number; minV?: number; maxV?: number; sRange?: [number, number] }): boolean {
  const maxDist = opts?.maxDist ?? 90
  const dist = colorDistance(rgb, target)
  if (dist <= maxDist) return true

  // HSV fallback for hue-based colors (handles brightness/saturation variation)
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  const th = rgbToHsv(target.r, target.g, target.b)
  const minS = opts?.minS ?? 0.25
  const minV = opts?.minV ?? 0.2
  const maxV = opts?.maxV ?? 1
  if (hsv.s < minS || hsv.v < minV || hsv.v > maxV) return false

  // White/gray special case (low saturation)
  if (th.s < 0.1) {
    return hsv.s <= (opts?.sRange?.[1] ?? 0.2) && hsv.v >= (opts?.minV ?? 0.55)
  }

  const hueTol = opts?.hueTol ?? 18
  const hueDiff = Math.min(Math.abs(hsv.h - th.h), 360 - Math.abs(hsv.h - th.h))
  if (hueDiff > hueTol) return false
  if (opts?.sRange && (hsv.s < opts.sRange[0] || hsv.s > opts.sRange[1])) return false
  return dist <= maxDist * 1.8
}

function isEma20(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return matchesTarget(rgb, EMA20_COLOR, { maxDist: 110, hueTol: 18, minS: 0.35, minV: 0.35 }) && hsv.h >= 35 && hsv.h <= 65
}
function isEma50(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return matchesTarget(rgb, EMA50_COLOR, { maxDist: 110, hueTol: 20, minS: 0.35, minV: 0.35 }) && hsv.h >= 185 && hsv.h <= 215
}
function isEma100(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return matchesTarget(rgb, EMA100_COLOR, { maxDist: 110, hueTol: 18, minS: 0.35, minV: 0.35 }) && hsv.h >= 15 && hsv.h <= 45
}
function isEma200(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  // White line: low saturation, high value. Avoid UI text by requiring continuity later.
  return hsv.s <= 0.12 && hsv.v >= 0.78 && rgb.r >= 180 && rgb.g >= 180 && rgb.b >= 180
}
function isBbCyan(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return matchesTarget(rgb, BB_CYAN, { maxDist: 110, hueTol: 20, minS: 0.30, minV: 0.35 }) && hsv.h >= 175 && hsv.h <= 205
}
function isBbMiddle(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return hsv.s <= 0.15 && hsv.v >= 0.35 && hsv.v <= 0.85 && Math.abs(rgb.r - rgb.g) < 18 && Math.abs(rgb.g - rgb.b) < 18
}
function isRsiPurple(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return matchesTarget(rgb, RSI_PURPLE, { maxDist: 120, hueTol: 25, minS: 0.20, minV: 0.30 }) && hsv.h >= 255 && hsv.h <= 295
}
function isRsiOverbought(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return matchesTarget(rgb, RSI_OB, { maxDist: 120, hueTol: 20, minS: 0.30, minV: 0.30 }) && (hsv.h <= 15 || hsv.h >= 345)
}
function isRsiOversold(rgb: RGB): boolean {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b)
  return matchesTarget(rgb, RSI_OS, { maxDist: 120, hueTol: 25, minS: 0.30, minV: 0.25 }) && hsv.h >= 110 && hsv.h <= 155
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao carregar imagem para reconhecimento de cores.'))
    img.src = dataUrl
  })
}

function averageColor(colors: RGB[]): RGB | null {
  if (colors.length === 0) return null
  const sum = colors.reduce((acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b }), { r: 0, g: 0, b: 0 })
  return { r: Math.round(sum.r / colors.length), g: Math.round(sum.g / colors.length), b: Math.round(sum.b / colors.length) }
}

function rgbToHex(c: RGB | null): string | null {
  if (!c) return null
  const h = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()
  return `#${h(clamp(c.r, 0, 255))}${h(clamp(c.g, 0, 255))}${h(clamp(c.b, 0, 255))}`
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const m = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[m - 1] + sorted[m]) / 2 : sorted[m]
}

function linearSlope(points: Pt[]): number | null {
  if (points.length < 5) return null
  // use y as value (pixel space). negative slope means line going up on chart.
  const n = points.length
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0
  for (const p of points) { sumX += p.x; sumY += p.y; sumXY += p.x * p.y; sumXX += p.x * p.x }
  const den = n * sumXX - sumX * sumX
  if (den === 0) return 0
  return (n * sumXY - sumX * sumY) / den
}

function sampleLineFromMask(
  mask: Uint8Array,
  width: number,
  height: number,
  area: { x: number; y: number; width: number; height: number },
  opts?: { xStep?: number; minPixelsPerColumn?: number; maxJump?: number; band?: { yMin: number; yMax: number } }
): LineSample {
  const xStep = opts?.xStep ?? 2
  const minPixelsPerColumn = opts?.minPixelsPerColumn ?? 1
  const maxJump = opts?.maxJump ?? Math.max(12, Math.round(area.height * 0.08))
  const yMinBand = opts?.band?.yMin ?? 0
  const yMaxBand = opts?.band?.yMax ?? (height - 1)
  const points: Pt[] = []
  const colors: RGB[] = []
  let prevY: number | null = null

  for (let x = area.x; x < area.x + area.width; x += xStep) {
    const ys: number[] = []
    for (let y = Math.max(area.y, yMinBand); y < Math.min(area.y + area.height, yMaxBand + 1); y++) {
      const idx = y * width + x
      if (mask[idx]) ys.push(y)
    }
    if (ys.length < minPixelsPerColumn) continue
    const y = median(ys)
    if (prevY !== null && Math.abs(y - prevY) > maxJump) {
      // try to pick y closest to previous to follow same line
      const closest = ys.reduce((best, cur) => Math.abs(cur - prevY!) < Math.abs(best - prevY!) ? cur : best, ys[0])
      if (Math.abs(closest - prevY) <= maxJump) {
        points.push({ x, y: closest })
        prevY = closest
      }
      continue
    }
    points.push({ x, y })
    prevY = y
  }

  // continuity relative to scanned columns
  const scannedCols = Math.max(1, Math.floor(area.width / xStep))
  const continuity = clamp((points.length / scannedCols) * 100, 0, 100)
  const meanY = points.length ? points.reduce((a, p) => a + p.y, 0) / points.length : 0
  const lastY = points.length ? points[points.length - 1].y : null
  const slope = linearSlope(points)

  // sample representative color from first few points (approx) - caller can pass actual color
  void colors
  return { points, minX: points[0]?.x ?? 0, maxX: points[points.length - 1]?.x ?? 0, meanY, lastY, slope, continuity, colorSample: null }
}

function sampleLineFromMaskWithColor(
  imgData: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
  area: { x: number; y: number; width: number; height: number },
  opts?: { xStep?: number; minPixelsPerColumn?: number; maxJump?: number; band?: { yMin: number; yMax: number } }
): LineSample {
  const base = sampleLineFromMask(mask, width, height, area, opts)
  const colors: RGB[] = []
  for (let i = 0; i < base.points.length; i += Math.max(1, Math.floor(base.points.length / 30))) {
    const p = base.points[i]
    const off = (Math.round(p.y) * width + Math.round(p.x)) * 4
    colors.push({ r: imgData[off], g: imgData[off + 1], b: imgData[off + 2] })
  }
  base.colorSample = averageColor(colors)
  return base
}

function splitMaskByHorizontalBands(
  mask: Uint8Array,
  width: number,
  height: number,
  area: { x: number; y: number; width: number; height: number },
  maxBands = 3
): { yMin: number; yMax: number; pixelCount: number }[] {
  // histogram of y positions
  const hist = new Array(area.height).fill(0)
  for (let y = area.y; y < area.y + area.height; y++) {
    let row = 0
    for (let x = area.x; x < area.x + area.width; x++) {
      if (mask[y * width + x]) row++
    }
    hist[y - area.y] = row
  }
  // smooth histogram
  const smooth: number[] = hist.map((_, i) => {
    let s = 0, n = 0
    for (let k = i - 2; k <= i + 2; k++) { if (k >= 0 && k < hist.length) { s += hist[k]; n++ } }
    return n ? s / n : 0
  })
  const maxVal = Math.max(1, ...smooth)
  const threshold = Math.max(3, maxVal * 0.2)

  const bands: { yMin: number; yMax: number; pixelCount: number }[] = []
  let inBand = false
  let start = 0
  let sum = 0
  for (let i = 0; i < smooth.length; i++) {
    const on = smooth[i] >= threshold
    if (on && !inBand) { inBand = true; start = i; sum = smooth[i] }
    else if (on && inBand) { sum += smooth[i] }
    else if (!on && inBand) {
      inBand = false
      const end = i - 1
      if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum })
      sum = 0
    }
  }
  if (inBand) {
    const end = smooth.length - 1
    if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum })
  }
  // merge close bands (small gap only; BB upper/lower should remain separate)
  const merged: typeof bands = []
  for (const b of bands) {
    const last = merged[merged.length - 1]
    if (last && b.yMin - last.yMax < Math.max(4, area.height * 0.01)) {
      last.yMax = b.yMax
      last.pixelCount += b.pixelCount
    } else merged.push({ ...b })
  }
  merged.sort((a, b) => a.yMin - b.yMin) // top to bottom
  return merged.slice(0, maxBands)
}

function statusFromQuality(quality: number, continuity: number, pointsCount: number): IndicatorRecognitionStatus {
  if (quality >= 65 && continuity >= 35 && pointsCount >= 20) return 'IDENTIFICADO'
  if (quality >= 35 && continuity >= 15 && pointsCount >= 8) return 'PARCIAL'
  return 'NAO_IDENTIFICADO'
}

function slopeLabel(slope: number | null): 'up' | 'down' | 'flat' | null {
  if (slope === null) return null
  // y grows downward in image coords; negative slope means going up
  if (slope < -0.02) return 'up'
  if (slope > 0.02) return 'down'
  return 'flat'
}

function buildIndicatorLine(args: {
  name: string
  indicator: RecognizedIndicatorLine['indicator']
  expectedColor: string
  detectedColor: string | null
  region: RecognizedIndicatorLine['region']
  sample: LineSample | null
  minPoints?: number
  extraNotes?: string[]
  forceStatus?: IndicatorRecognitionStatus
}): RecognizedIndicatorLine {
  const sample = args.sample
  const pointsCount = sample?.points.length ?? 0
  const continuity = sample?.continuity ?? 0
  const baseQuality = pointsCount === 0 ? 0 : clamp(Math.round(continuity * 0.7 + Math.min(pointsCount, 80) * 0.3), 0, 100)
  const status = args.forceStatus ?? statusFromQuality(baseQuality, continuity, pointsCount)
  const notes = [...(args.extraNotes ?? [])]
  if (pointsCount === 0) notes.push('Nenhuma linha contínua detectada para esta cor/região.')

  return {
    name: args.name,
    indicator: args.indicator,
    expectedColor: args.expectedColor,
    detectedColor: args.detectedColor,
    region: args.region,
    continuity: Math.round(continuity),
    quality: baseQuality,
    status,
    pointsCount,
    slope: sample?.slope ?? null,
    yMean: sample ? Number(sample.meanY.toFixed(2)) : null,
    yLast: sample?.lastY != null ? Number(sample.lastY.toFixed(2)) : null,
    notes,
  }
}

function detectCross(a: LineSample | null, b: LineSample | null): 'bullish' | 'bearish' | 'none' | null {
  if (!a || !b || a.points.length < 10 || b.points.length < 10) return null
  // align by x using nearest points (simple)
  const mapB = new Map<number, number>()
  for (const p of b.points) mapB.set(p.x, p.y)
  const diffs: { x: number; d: number }[] = []
  for (const p of a.points) {
    // nearest x in b
    let yb: number | undefined = mapB.get(p.x)
    if (yb === undefined) {
      // approximate nearest
      let best: Pt | null = null
      for (const pb of b.points) { if (!best || Math.abs(pb.x - p.x) < Math.abs(best.x - p.x)) best = pb }
      if (best && Math.abs(best.x - p.x) <= 3) yb = best.y
    }
    if (yb !== undefined) diffs.push({ x: p.x, d: p.y - yb }) // d < 0 means A is above B in image
  }
  if (diffs.length < 10) return null
  const tail = diffs.slice(-12)
  const prev = tail.slice(0, Math.max(2, Math.floor(tail.length / 2)))
  const curr = tail.slice(Math.max(2, Math.floor(tail.length / 2)))
  const prevAvg = prev.reduce((s, p) => s + p.d, 0) / prev.length
  const currAvg = curr.reduce((s, p) => s + p.d, 0) / curr.length
  if (prevAvg >= 0 && currAvg < -1) return 'bullish' // A crossed above B
  if (prevAvg <= 0 && currAvg > 1) return 'bearish'
  return 'none'
}

function makeMask(width: number, height: number, image: Uint8ClampedArray, predicate: (rgb: RGB, x: number, y: number) => boolean, area: { x: number; y: number; width: number; height: number }): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      if (predicate(rgb, x, y)) mask[y * width + x] = 1
    }
  }
  return mask
}

function yFromPrice(price: number, priceMin: number, priceMax: number, area: { y: number; height: number }): number {
  const range = Math.max(0.0001, priceMax - priceMin)
  const norm = (price - priceMin) / range
  return area.y + (1 - norm) * (area.height - 1)
}

function detectRsiPanelArea(width: number, height: number, image: Uint8ClampedArray, mainArea: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } | null {
  // Heuristic: search below/around lower portion for purple/red/green RSI colors.
  const yStart = Math.min(height - 20, mainArea.y + Math.floor(mainArea.height * 0.65))
  const yEnd = height - 5
  let minY = height, maxY = 0, minX = width, maxX = 0, count = 0
  for (let y = yStart; y < yEnd; y += 2) {
    for (let x = mainArea.x; x < mainArea.x + mainArea.width; x += 2) {
      const off = (y * width + x) * 4
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] }
      if (isRsiPurple(rgb) || isRsiOverbought(rgb) || isRsiOversold(rgb)) {
        count++
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        if (x < minX) minX = x
        if (x > maxX) maxX = x
      }
    }
  }
  if (count < 30) return null
  const padY = 12
  const padX = 8
  const ay = clamp(minY - padY, 0, height - 10)
  const by = clamp(maxY + padY, ay + 10, height - 1)
  const ax = clamp(minX - padX, 0, width - 10)
  const bx = clamp(maxX + padX, ax + 10, width - 1)
  const area = { x: ax, y: ay, width: bx - ax, height: by - ay }
  // RSI panel should be reasonably short (not whole chart)
  if (area.height > mainArea.height * 0.7) return null
  return area
}

export function recognizeVisualIndicatorsFromPixels(
  width: number,
  height: number,
  data: Uint8ClampedArray,
  extraction: ChartExtraction
): VisualIndicatorRecognition {

  const mainArea = extraction.chartArea ?? { x: Math.round(width * 0.04), y: Math.round(height * 0.1), width: Math.round(width * 0.9), height: Math.round(height * 0.72) }
  const rsiArea = detectRsiPanelArea(width, height, data, mainArea) ?? {
    x: mainArea.x,
    y: clamp(mainArea.y + Math.floor(mainArea.height * 0.72), 0, height - 40),
    width: mainArea.width,
    height: clamp(Math.floor(mainArea.height * 0.22), 30, Math.max(30, height - (mainArea.y + Math.floor(mainArea.height * 0.72)) - 2)),
  }

  const warnings: string[] = []
  const notes: string[] = []
  notes.push('Reconhecimento baseado em cor + posição + continuidade + geometria (não apenas cor).')
  notes.push('Sem OCR de legenda: classificação usa heurísticas visuais e pode ser parcial em gráficos não padronizados.')

  // EMA masks in main chart
  const ema20Mask = makeMask(width, height, data, (rgb) => isEma20(rgb), mainArea)
  const ema50Mask = makeMask(width, height, data, (rgb) => isEma50(rgb), mainArea)
  const ema100Mask = makeMask(width, height, data, (rgb) => isEma100(rgb), mainArea)
  const ema200Mask = makeMask(width, height, data, (rgb) => isEma200(rgb), mainArea)

  const ema20Sample = sampleLineFromMaskWithColor(data, ema20Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) })
  const ema50Sample = sampleLineFromMaskWithColor(data, ema50Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) })
  const ema100Sample = sampleLineFromMaskWithColor(data, ema100Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) })
  const ema200Sample = sampleLineFromMaskWithColor(data, ema200Mask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.04)), minPixelsPerColumn: 1 })

  // Bollinger cyan bands (upper/lower by y clusters) + gray middle
  const bbCyanMask = makeMask(width, height, data, (rgb) => isBbCyan(rgb), mainArea)
  const bbGrayMask = makeMask(width, height, data, (rgb) => isBbMiddle(rgb), mainArea)
  const cyanBands = splitMaskByHorizontalBands(bbCyanMask, width, height, mainArea, 4)
  // Choose two strongest bands (top/bottom) if >=2
  let upperBand: { yMin: number; yMax: number } | null = null
  let lowerBand: { yMin: number; yMax: number } | null = null
  if (cyanBands.length >= 2) {
    const sortedByStrength = [...cyanBands].sort((a, b) => b.pixelCount - a.pixelCount).slice(0, 3)
    const sortedByPos = [...sortedByStrength].sort((a, b) => a.yMin - b.yMin)
    upperBand = { yMin: sortedByPos[0].yMin, yMax: sortedByPos[0].yMax }
    lowerBand = { yMin: sortedByPos[sortedByPos.length - 1].yMin, yMax: sortedByPos[sortedByPos.length - 1].yMax }
  } else if (cyanBands.length === 1) {
    // ambiguous single cyan line
    upperBand = { yMin: cyanBands[0].yMin, yMax: cyanBands[0].yMax }
  }

  const bbUpperSample = upperBand ? sampleLineFromMaskWithColor(data, bbCyanMask, width, height, mainArea, { band: upperBand, maxJump: 10 }) : null
  const bbLowerSample = lowerBand ? sampleLineFromMaskWithColor(data, bbCyanMask, width, height, mainArea, { band: lowerBand, maxJump: 10 }) : null
  // middle gray: constrain to between upper/lower when possible
  const middleBandArea = upperBand && lowerBand
    ? { yMin: upperBand.yMax + 2, yMax: Math.max(upperBand.yMax + 3, lowerBand.yMin - 2) }
    : undefined
  const bbMiddleSample = sampleLineFromMaskWithColor(data, bbGrayMask, width, height, mainArea, { band: middleBandArea, maxJump: 10, minPixelsPerColumn: 1 })

  // RSI panel lines
  const rsiMask = makeMask(width, height, data, (rgb) => isRsiPurple(rgb), rsiArea)
  const rsiObMask = makeMask(width, height, data, (rgb) => isRsiOverbought(rgb), rsiArea)
  const rsiOsMask = makeMask(width, height, data, (rgb) => isRsiOversold(rgb), rsiArea)

  const rsiSample = sampleLineFromMaskWithColor(data, rsiMask, width, height, rsiArea, { maxJump: Math.max(10, Math.round(rsiArea.height * 0.25)), minPixelsPerColumn: 1 })
  const rsiObSample = sampleLineFromMaskWithColor(data, rsiObMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 })
  const rsiOsSample = sampleLineFromMaskWithColor(data, rsiOsMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 })

  // Build indicator results
  const indicators: RecognizedIndicatorLine[] = []
  indicators.push(buildIndicatorLine({ name: 'EMA 20', indicator: 'EMA20', expectedColor: '#FFD700', detectedColor: rgbToHex(ema20Sample.colorSample), region: 'main_chart', sample: ema20Sample.points.length ? ema20Sample : null, extraNotes: ['Cor alvo amarelo-dourado + linha contínua no gráfico principal.'] }))
  indicators.push(buildIndicatorLine({ name: 'EMA 50', indicator: 'EMA50', expectedColor: '#00BFFF', detectedColor: rgbToHex(ema50Sample.colorSample), region: 'main_chart', sample: ema50Sample.points.length ? ema50Sample : null, extraNotes: ['Cor alvo azul-celeste + linha contínua no gráfico principal.'] }))
  indicators.push(buildIndicatorLine({ name: 'EMA 100', indicator: 'EMA100', expectedColor: '#FF8C00', detectedColor: rgbToHex(ema100Sample.colorSample), region: 'main_chart', sample: ema100Sample.points.length ? ema100Sample : null, extraNotes: ['Cor alvo laranja + linha contínua no gráfico principal.'] }))
  indicators.push(buildIndicatorLine({
    name: 'EMA 200', indicator: 'EMA200', expectedColor: '#FFFFFF', detectedColor: rgbToHex(ema200Sample.colorSample), region: 'main_chart',
    sample: ema200Sample.points.length ? ema200Sample : null,
    extraNotes: ['Linha branca é ambígua (pode confundir com grade/eixo). Só marcada como identificada com continuidade alta.'],
    forceStatus: ema200Sample.points.length ? statusFromQuality(clamp(Math.round(ema200Sample.continuity * 0.6 + Math.min(ema200Sample.points.length, 80) * 0.25), 0, 100), ema200Sample.continuity, ema200Sample.points.length) : 'NAO_IDENTIFICADO'
  }))

  // BB classification quality depends on band separation
  const bbUpperOk = !!bbUpperSample && bbUpperSample.points.length >= 10
  const bbLowerOk = !!bbLowerSample && bbLowerSample.points.length >= 10 && lowerBand !== upperBand
  const bbMiddleOk = !!bbMiddleSample && bbMiddleSample.points.length >= 10
  if (cyanBands.length === 1) warnings.push('Apenas uma faixa ciano detectada para Bollinger; bandas superior/inferior podem estar parciais/ambíguas.')
  if (cyanBands.length === 0) warnings.push('Nenhuma banda ciano de Bollinger detectada.')

  indicators.push(buildIndicatorLine({ name: 'Bollinger Superior', indicator: 'BB_UPPER', expectedColor: '#00E5FF', detectedColor: rgbToHex(bbUpperSample?.colorSample ?? null), region: 'main_chart', sample: bbUpperOk ? bbUpperSample : null, extraNotes: ['Linha ciano superior (posição geométrica + continuidade).'] }))
  indicators.push(buildIndicatorLine({ name: 'Bollinger Média', indicator: 'BB_MIDDLE', expectedColor: '#A0A0A0', detectedColor: rgbToHex(bbMiddleSample?.colorSample ?? null), region: 'main_chart', sample: bbMiddleOk ? bbMiddleSample : null, extraNotes: ['Linha média cinza (posição entre bandas quando disponível).'] }))
  indicators.push(buildIndicatorLine({ name: 'Bollinger Inferior', indicator: 'BB_LOWER', expectedColor: '#00E5FF', detectedColor: rgbToHex(bbLowerSample?.colorSample ?? null), region: 'main_chart', sample: bbLowerOk ? bbLowerSample : null, extraNotes: ['Linha ciano inferior (posição geométrica + continuidade).'] }))

  // RSI line/levels
  const rsiDetected = rsiSample.points.length >= 10
  const rsiObDetected = rsiObSample.points.length >= 10
  const rsiOsDetected = rsiOsSample.points.length >= 10
  indicators.push(buildIndicatorLine({ name: 'RSI (linha)', indicator: 'RSI', expectedColor: '#C084FC', detectedColor: rgbToHex(rsiSample.colorSample), region: 'rsi_panel', sample: rsiDetected ? rsiSample : null, extraNotes: ['Linha roxa do RSI no painel inferior (quando detectado).'] }))
  indicators.push(buildIndicatorLine({ name: 'RSI Sobrecompra (70)', indicator: 'RSI_OB', expectedColor: '#FF5252', detectedColor: rgbToHex(rsiObSample.colorSample), region: 'rsi_panel', sample: rsiObDetected ? rsiObSample : null, extraNotes: ['Linha de referência 70 (vermelha).'] }))
  indicators.push(buildIndicatorLine({ name: 'RSI Sobrevenda (30)', indicator: 'RSI_OS', expectedColor: '#00C853', detectedColor: rgbToHex(rsiOsSample.colorSample), region: 'rsi_panel', sample: rsiOsDetected ? rsiOsSample : null, extraNotes: ['Linha de referência 30 (verde).'] }))

  // EMA relations
  const ema20 = indicators.find(i => i.indicator === 'EMA20')
  const ema50 = indicators.find(i => i.indicator === 'EMA50')
  const ema100 = indicators.find(i => i.indicator === 'EMA100')
  const lastCandle = extraction.candles[extraction.candles.length - 1]
  const lastCandleY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null

  const emaAlignment = {
    ema20AboveEma50: (ema20?.yLast != null && ema50?.yLast != null) ? ema20.yLast < ema50.yLast : null,
    ema20AboveEma100: (ema20?.yLast != null && ema100?.yLast != null) ? ema20.yLast < ema100.yLast : null,
    ema50AboveEma100: (ema50?.yLast != null && ema100?.yLast != null) ? ema50.yLast < ema100.yLast : null,
    priceAboveEma20: (lastCandleY != null && ema20?.yLast != null) ? lastCandleY < ema20.yLast : null,
    priceAboveEma50: (lastCandleY != null && ema50?.yLast != null) ? lastCandleY < ema50.yLast : null,
    ema20Slope: slopeLabel(ema20Sample.slope),
    ema50Slope: slopeLabel(ema50Sample.slope),
    ema100Slope: slopeLabel(ema100Sample.slope),
    separation: computeEmaSeparation(ema20?.yLast ?? null, ema50?.yLast ?? null, ema100?.yLast ?? null, mainArea.height),
    cross20_50: detectCross(ema20Sample.points.length ? ema20Sample : null, ema50Sample.points.length ? ema50Sample : null),
    cross50_100: detectCross(ema50Sample.points.length ? ema50Sample : null, ema100Sample.points.length ? ema100Sample : null),
  }

  // BB visual relations
  const bbUpperY = bbUpperSample?.lastY ?? null
  const bbLowerY = bbLowerSample?.lastY ?? null
  const lastHighY = lastCandle ? yFromPrice(lastCandle.high, extraction.priceMin, extraction.priceMax, mainArea) : null
  const lastLowY = lastCandle ? yFromPrice(lastCandle.low, extraction.priceMin, extraction.priceMax, mainArea) : null
  const lastCloseY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null
  const bbRange = (bbUpperY != null && bbLowerY != null) ? Math.abs(bbLowerY - bbUpperY) : null
  const nearTol = bbRange != null ? bbRange * 0.12 : mainArea.height * 0.03

  const rejectionUpper = !!(bbUpperY != null && lastHighY != null && lastCloseY != null && lastHighY <= bbUpperY + nearTol && lastCloseY > bbUpperY + nearTol * 0.6)
  const rejectionLower = !!(bbLowerY != null && lastLowY != null && lastCloseY != null && lastLowY >= bbLowerY - nearTol && lastCloseY < bbLowerY - nearTol * 0.6)
  const priceOutsideUpper = bbUpperY != null && lastCloseY != null ? lastCloseY < bbUpperY - nearTol * 0.2 : null
  const priceOutsideLower = bbLowerY != null && lastCloseY != null ? lastCloseY > bbLowerY + nearTol * 0.2 : null

  // squeeze/expansion by comparing recent band width (pixel distance) sampled over last points
  const bbWidthSeries = getBandWidthSeries(bbUpperSample, bbLowerSample)
  const squeezeExpansion = classifyBandWidth(bbWidthSeries)

  const bollingerVisual = {
    upperDetected: bbUpperOk,
    middleDetected: bbMiddleOk,
    lowerDetected: bbLowerOk,
    priceNearUpper: bbUpperY != null && lastHighY != null ? lastHighY <= bbUpperY + nearTol : null,
    priceNearLower: bbLowerY != null && lastLowY != null ? lastLowY >= bbLowerY - nearTol : null,
    priceOutsideUpper,
    priceOutsideLower,
    squeeze: squeezeExpansion.squeeze,
    expansion: squeezeExpansion.expansion,
    rejectionUpper,
    rejectionLower,
    walkingUpper: bbUpperY != null && lastCloseY != null ? Math.abs(lastCloseY - bbUpperY) < nearTol && !rejectionUpper : null,
    walkingLower: bbLowerY != null && lastCloseY != null ? Math.abs(lastCloseY - bbLowerY) < nearTol && !rejectionLower : null,
  }

  // RSI visual position (relative to 70/30 reference lines). NO numeric RSI value.
  const rsiVisual = computeRsiVisual(rsiSample, rsiObSample, rsiOsSample, rsiArea)

  const recognizedCount = indicators.filter(i => i.status === 'IDENTIFICADO').length
  const partialCount = indicators.filter(i => i.status === 'PARCIAL').length
  const overallQuality = clamp(Math.round(indicators.reduce((s, i) => s + i.quality, 0) / Math.max(1, indicators.length)), 0, 100)

  if (recognizedCount === 0) warnings.push('Nenhum indicador visual foi identificado com segurança nesta imagem.')
  if (ema20?.status === 'NAO_IDENTIFICADO' && ema50?.status === 'NAO_IDENTIFICADO') warnings.push('EMAs principais (20/50) não identificadas visualmente; tendência visual por EMA pode ficar indisponível.')
  if (!rsiDetected) warnings.push('Linha RSI não identificada no painel; leitura visual de RSI ficará indisponível.')

  const status: VisualIndicatorRecognition['status'] = recognizedCount > 0 ? (partialCount > 0 || recognizedCount < 3 ? 'partial' : 'ok') : 'unavailable'

  return {
    engine: 'NEXUS COLOR RECOGNITION ENGINE',
    status,
    overallQuality,
    notes,
    warnings,
    indicators,
    emaAlignment,
    bollingerVisual,
    rsiVisual,
  }
}

function computeEmaSeparation(ema20Y: number | null, ema50Y: number | null, ema100Y: number | null, chartHeight: number): 'wide' | 'moderate' | 'tight' | null {
  const vals = [ema20Y, ema50Y, ema100Y].filter((v): v is number => typeof v === 'number')
  if (vals.length < 2) return null
  const spread = Math.max(...vals) - Math.min(...vals)
  const ratio = spread / Math.max(1, chartHeight)
  if (ratio < 0.02) return 'tight'
  if (ratio < 0.06) return 'moderate'
  return 'wide'
}

function getBandWidthSeries(upper: LineSample | null, lower: LineSample | null): number[] {
  if (!upper || !lower) return []
  const lowerMap = new Map<number, number>()
  for (const p of lower.points) lowerMap.set(p.x, p.y)
  const widths: number[] = []
  for (const p of upper.points) {
    const yl = lowerMap.get(p.x)
    if (yl != null) widths.push(Math.abs(yl - p.y))
  }
  return widths
}

function classifyBandWidth(widths: number[]): { squeeze: boolean | null; expansion: boolean | null } {
  if (widths.length < 10) return { squeeze: null, expansion: null }
  const recent = widths.slice(-10)
  const prev = widths.slice(-30, -10)
  if (prev.length < 5) return { squeeze: null, expansion: null }
  const avgRecent = recent.reduce((a, b) => a + b, 0) / recent.length
  const avgPrev = prev.reduce((a, b) => a + b, 0) / prev.length
  if (avgPrev === 0) return { squeeze: null, expansion: null }
  return {
    squeeze: avgRecent < avgPrev * 0.8,
    expansion: avgRecent > avgPrev * 1.2,
  }
}

function computeRsiVisual(rsi: LineSample, ob: LineSample, os: LineSample, _panel: { y: number; height: number }): VisualIndicatorRecognition['rsiVisual'] {
  const rsiDetected = rsi.points.length >= 10
  const obDetected = ob.points.length >= 10
  const osDetected = os.points.length >= 10
  if (!rsiDetected) {
    return {
      rsiLineDetected: false,
      overboughtLineDetected: obDetected,
      oversoldLineDetected: osDetected,
      position: 'unknown',
      direction: 'unknown',
      leavingOverbought: null,
      leavingOversold: null,
      valueEstimateAllowed: false,
    }
  }
  const yLast = rsi.points[rsi.points.length - 1]?.y
  const yPrev = rsi.points[Math.max(0, rsi.points.length - 4)]?.y
  const obY = obDetected ? ob.meanY : null
  const osY = osDetected ? os.meanY : null

  let position: VisualIndicatorRecognition['rsiVisual']['position'] = 'unknown'
  if (yLast != null && obY != null && osY != null) {
    // In image coords, smaller y = higher value. OB line is above OS line.
    const range = Math.max(1, osY - obY)
    const near = range * 0.12
    if (yLast < obY - near) position = 'above_70'
    else if (Math.abs(yLast - obY) <= near) position = 'near_70'
    else if (yLast > osY + near) position = 'below_30'
    else if (Math.abs(yLast - osY) <= near) position = 'near_30'
    else position = 'between'
  } else if (yLast != null && obY != null) {
    const near = Math.max(4, Math.abs((osY ?? (obY + 40)) - obY) * 0.12)
    if (yLast < obY - near) position = 'above_70'
    else if (Math.abs(yLast - obY) <= near) position = 'near_70'
    else position = 'between'
  } else if (yLast != null && osY != null) {
    const near = Math.max(4, Math.abs(osY - (obY ?? (osY - 40))) * 0.12)
    if (yLast > osY + near) position = 'below_30'
    else if (Math.abs(yLast - osY) <= near) position = 'near_30'
    else position = 'between'
  }

  let direction: VisualIndicatorRecognition['rsiVisual']['direction'] = 'unknown'
  if (yLast != null && yPrev != null) {
    const delta = yPrev - yLast // positive means moving up
    if (delta > 1.5) direction = 'up'
    else if (delta < -1.5) direction = 'down'
    else direction = 'flat'
  }

  // leaving OB/OS heuristically
  let leavingOverbought: boolean | null = null
  let leavingOversold: boolean | null = null
  if (yLast != null && yPrev != null && obY != null) {
    leavingOverbought = (yPrev <= obY && yLast > obY) || (position === 'near_70' && direction === 'down')
  }
  if (yLast != null && yPrev != null && osY != null) {
    leavingOversold = (yPrev >= osY && yLast < osY) || (position === 'near_30' && direction === 'up')
  }

  return {
    rsiLineDetected: rsiDetected,
    overboughtLineDetected: obDetected,
    oversoldLineDetected: osDetected,
    position,
    direction,
    leavingOverbought,
    leavingOversold,
    valueEstimateAllowed: false,
  }
}

function unavailableRecognition(reason: string): VisualIndicatorRecognition {
  return {
    engine: 'NEXUS COLOR RECOGNITION ENGINE',
    status: 'unavailable',
    overallQuality: 0,
    notes: [],
    warnings: [reason],
    indicators: [],
    emaAlignment: { ema20AboveEma50: null, ema20AboveEma100: null, ema50AboveEma100: null, priceAboveEma20: null, priceAboveEma50: null, ema20Slope: null, ema50Slope: null, ema100Slope: null, separation: null, cross20_50: null, cross50_100: null },
    bollingerVisual: { upperDetected: false, middleDetected: false, lowerDetected: false, priceNearUpper: null, priceNearLower: null, priceOutsideUpper: null, priceOutsideLower: null, squeeze: null, expansion: null, rejectionUpper: null, rejectionLower: null, walkingUpper: null, walkingLower: null },
    rsiVisual: { rsiLineDetected: false, overboughtLineDetected: false, oversoldLineDetected: false, position: 'unknown', direction: 'unknown', leavingOverbought: null, leavingOversold: null, valueEstimateAllowed: false },
  }
}


export async function recognizeVisualIndicators(
  dataUrl: string,
  extraction: ChartExtraction
): Promise<VisualIndicatorRecognition> {
  const img = await loadImage(dataUrl)
  const width = extraction.imageWidth
  const height = extraction.imageHeight
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    return unavailableRecognition('Canvas 2D indisponível para reconhecimento de cores.')
  }
  ctx.drawImage(img, 0, 0, width, height)
  const image = ctx.getImageData(0, 0, width, height)
  return recognizeVisualIndicatorsFromPixels(width, height, image.data, extraction)
}
