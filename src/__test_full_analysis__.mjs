// src/__test_full_analysis__.ts
import fs from "node:fs";
import path from "node:path";

// src/lib/engine/utils.ts
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
function avg(values) {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}
function stdDev(values) {
  if (values.length < 2) return 0;
  const m = avg(values);
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}
function sum(values) {
  return values.reduce((a, b) => a + b, 0);
}
function formatNum(value, digits = 2) {
  if (value === null || value === void 0 || !Number.isFinite(value)) return "N/D";
  return value.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function computeEntryTimeExact(params) {
  const now = params.now ?? /* @__PURE__ */ new Date();
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(now);
  const hh = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const mm = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const ss = Number(parts.find((p) => p.type === "second")?.value ?? "0");
  const totalSec = hh * 3600 + mm * 60 + ss;
  const tf = params.timeframe === "M5" ? 300 : 60;
  const confirmBuffer = 15;
  let nextBoundary = Math.ceil((totalSec + 1) / tf) * tf;
  if (nextBoundary - totalSec < confirmBuffer + 10) {
    nextBoundary += tf;
  }
  const entrySec = nextBoundary + confirmBuffer;
  const normalized = (entrySec % 86400 + 86400) % 86400;
  const eh = Math.floor(normalized / 3600);
  const em = Math.floor(normalized % 3600 / 60);
  const es = normalized % 60;
  const entryTimeExact = `${String(eh).padStart(2, "0")}:${String(em).padStart(2, "0")}:${String(es).padStart(2, "0")}`;
  const tfLabel = params.timeframe === "UNKNOWN" ? "M1 (padr\xE3o, timeframe n\xE3o identificado)" : params.timeframe;
  const basis = `Entrada calculada para o pr\xF3ximo candle ${tfLabel} com +${confirmBuffer}s de confirma\xE7\xE3o ap\xF3s fechamento (hor\xE1rio de Bras\xEDlia).`;
  return { entryTimeExact, basis };
}
function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// src/lib/engine/vision.ts
function isGreen(r, g, b) {
  if (g < 55) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luma < 25) return false;
  if (sat < 0.16) return false;
  return g > r * 1.12 && g >= b * 0.95 && g - r >= 8;
}
function isRed(r, g, b) {
  if (r < 55) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luma < 25) return false;
  if (sat < 0.16) return false;
  return r > g * 1.15 && r > b * 1.08 && r - g >= 8;
}
function detectChartArea(data, width, height) {
  let minX = width, minY = height, maxX = 0, maxY = 0;
  let found = 0;
  const step = 2;
  const rowCounts = new Array(Math.ceil(height / step)).fill(0);
  const rowMinX = new Array(Math.ceil(height / step)).fill(width);
  const rowMaxX = new Array(Math.ceil(height / step)).fill(0);
  for (let y = 0; y < height; y += step) {
    const ri = Math.floor(y / step);
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (isGreen(r, g, b) || isRed(r, g, b)) {
        found++;
        rowCounts[ri]++;
        if (x < rowMinX[ri]) rowMinX[ri] = x;
        if (x > rowMaxX[ri]) rowMaxX[ri] = x;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (found > 80 && maxX > minX + 40 && maxY > minY + 30) {
    const bands = [];
    let cur = null;
    for (let ri = 0; ri < rowCounts.length; ri++) {
      const y2 = ri * step;
      const active = rowCounts[ri] > 0;
      if (active) {
        if (!cur) cur = { y0: y2, y1: y2, total: rowCounts[ri], minX: rowMinX[ri], maxX: rowMaxX[ri] };
        else {
          cur.y1 = y2;
          cur.total += rowCounts[ri];
          cur.minX = Math.min(cur.minX, rowMinX[ri]);
          cur.maxX = Math.max(cur.maxX, rowMaxX[ri]);
        }
      } else if (cur) {
        bands.push(cur);
        cur = null;
      }
    }
    if (cur) bands.push(cur);
    const merged = [];
    for (const b of bands) {
      const last = merged[merged.length - 1];
      if (last && b.y0 - last.y1 <= Math.max(12, height * 0.025)) {
        last.y1 = b.y1;
        last.total += b.total;
        last.minX = Math.min(last.minX, b.minX);
        last.maxX = Math.max(last.maxX, b.maxX);
      } else merged.push({ ...b });
    }
    let chosen = merged[0];
    for (const b of merged) {
      if (!chosen) {
        chosen = b;
        continue;
      }
      const areaB = (b.y1 - b.y0) * Math.max(1, b.maxX - b.minX);
      const areaC = (chosen.y1 - chosen.y0) * Math.max(1, chosen.maxX - chosen.minX);
      const bScore = b.total + areaB * 0.02 + (b.y0 < height * 0.55 ? b.total * 0.25 : 0);
      const cScore = chosen.total + areaC * 0.02 + (chosen.y0 < height * 0.55 ? chosen.total * 0.25 : 0);
      if (bScore > cScore) chosen = b;
    }
    if (chosen && chosen.maxX - chosen.minX > 40 && chosen.y1 - chosen.y0 > 30) {
      minX = chosen.minX;
      maxX = chosen.maxX;
      minY = chosen.y0;
      maxY = chosen.y1;
    }
    const padX = Math.round(width * 0.03);
    const padY = Math.round(height * 0.04);
    const x = clamp(minX - padX, 0, width - 1);
    const y = clamp(minY - padY, 0, height - 1);
    const right2 = clamp(maxX + padX, 0, width - 1);
    const bottom2 = clamp(maxY + padY, y + 40, height - 1);
    return { x, y, width: Math.max(1, right2 - x), height: Math.max(1, bottom2 - y) };
  }
  const left = Math.round(width * 0.04);
  const top = Math.round(height * 0.1);
  const right = Math.round(width * 0.96);
  const bottom = Math.round(height * 0.72);
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}
function detectTimeframeHint(_width, _height) {
  return {
    timeframe: "UNKNOWN",
    reason: "O timeframe n\xE3o p\xF4de ser lido automaticamente da imagem (OCR de UI n\xE3o integrado). O motor analisa a estrutura vis\xEDvel dos candles sem assumir M1/M5."
  };
}
function detectMarketTypeFromPixels(_data, _width, _height, _area) {
  return "unknown";
}
function extractChartFromImageData(width, height, fullData) {
  const area = detectChartArea(fullData, width, height);
  const chartData = new Uint8ClampedArray(area.width * area.height * 4);
  for (let y = 0; y < area.height; y++) {
    for (let x = 0; x < area.width; x++) {
      const src = ((area.y + y) * width + (area.x + x)) * 4;
      const dst = (y * area.width + x) * 4;
      chartData[dst] = fullData[src];
      chartData[dst + 1] = fullData[src + 1];
      chartData[dst + 2] = fullData[src + 2];
      chartData[dst + 3] = fullData[src + 3];
    }
  }
  const data = chartData;
  const cols = [];
  for (let x = 0; x < area.width; x++) {
    let green = 0;
    let red = 0;
    let minY = area.height;
    let maxY = -1;
    let bodyMinY = area.height;
    let bodyMaxY = -1;
    for (let y = 0; y < area.height; y++) {
      const i = (y * area.width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const gHit = isGreen(r, g, b);
      const rHit = isRed(r, g, b);
      if (gHit || rHit) {
        if (gHit) green++;
        if (rHit) red++;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    cols.push({ x, minY, maxY, bodyMinY, bodyMaxY, green, red, total: green + red });
  }
  const smooth = cols.map((c) => c.total);
  const window = 2;
  const smooth2 = smooth.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let k = i - window; k <= i + window; k++) {
      if (k >= 0 && k < smooth.length) {
        s += smooth[k];
        n++;
      }
    }
    return n ? s / n : 0;
  });
  const maxSignal = Math.max(1, ...smooth2);
  const threshold = Math.max(2, maxSignal * 0.12);
  const segments = [];
  let inSeg = false;
  let segStart = 0;
  for (let x = 0; x < smooth2.length; x++) {
    const active = smooth2[x] >= threshold;
    if (active && !inSeg) {
      inSeg = true;
      segStart = x;
    }
    if (!active && inSeg) {
      inSeg = false;
      const end = x - 1;
      if (end - segStart >= 1) segments.push({ start: segStart, end });
    }
  }
  if (inSeg) {
    const end = smooth2.length - 1;
    if (end - segStart >= 1) segments.push({ start: segStart, end });
  }
  const merged = [];
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (prev && seg.start - prev.end <= 2) {
      prev.end = seg.end;
    } else {
      merged.push({ ...seg });
    }
  }
  const widths = merged.map((s) => s.end - s.start + 1).filter((w) => w > 2);
  const typicalWidth = widths.length > 0 ? median(widths) : 6;
  const split = [];
  for (const seg of merged) {
    const w = seg.end - seg.start + 1;
    if (w > typicalWidth * 1.8) {
      const minima = [];
      for (let x = seg.start + 2; x <= seg.end - 2; x++) {
        const v = smooth2[x];
        const isMin = v <= smooth2[x - 1] && v <= smooth2[x + 1] && v <= smooth2[x - 2] && v <= smooth2[x + 2];
        if (isMin && v < maxSignal * 0.35) minima.push(x);
      }
      const cutPoints = [];
      let lastCut = seg.start;
      for (const m of minima) {
        if (m - lastCut >= Math.max(3, typicalWidth * 0.6) && seg.end - m >= Math.max(3, typicalWidth * 0.6)) {
          cutPoints.push(m);
          lastCut = m;
        }
      }
      if (cutPoints.length > 0) {
        let start = seg.start;
        for (const cp of cutPoints) {
          if (cp - 1 - start >= 1) split.push({ start, end: cp - 1 });
          start = cp + 1;
        }
        if (seg.end - start >= 1) split.push({ start, end: seg.end });
        continue;
      }
      const parts = Math.max(1, Math.round(w / typicalWidth));
      const partW = w / parts;
      for (let p = 0; p < parts; p++) {
        const start = Math.round(seg.start + p * partW);
        const end = Math.min(seg.end, Math.round(seg.start + (p + 1) * partW - 1));
        if (end - start >= 1) split.push({ start, end });
      }
    } else {
      split.push(seg);
    }
  }
  const rawCandles = [];
  for (let idx = 0; idx < split.length; idx++) {
    const seg = split[idx];
    let minY = area.height;
    let maxY = -1;
    let green = 0;
    let red = 0;
    const rowHits = Array(area.height).fill(0);
    const rowGreen = Array(area.height).fill(0);
    const rowRed = Array(area.height).fill(0);
    for (let x = seg.start; x <= seg.end; x++) {
      const col = cols[x];
      if (!col || col.total === 0) continue;
      green += col.green;
      red += col.red;
      if (col.minY < minY) minY = col.minY;
      if (col.maxY > maxY) maxY = col.maxY;
      for (let y = col.minY; y <= col.maxY; y++) {
        const i = (y * area.width + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const gHit = isGreen(r, g, b);
        const rHit = isRed(r, g, b);
        if (gHit || rHit) {
          rowHits[y]++;
          if (gHit) rowGreen[y]++;
          if (rHit) rowRed[y]++;
        }
      }
    }
    if (maxY < minY) continue;
    const segWidth = seg.end - seg.start + 1;
    const minRowPresence = Math.max(1, Math.floor(segWidth * 0.15));
    let trimTop = minY;
    let trimBottom = maxY;
    while (trimTop < trimBottom && rowHits[trimTop] < minRowPresence) trimTop++;
    while (trimBottom > trimTop && rowHits[trimBottom] < minRowPresence) trimBottom--;
    if (trimBottom >= trimTop) {
      minY = trimTop;
      maxY = trimBottom;
    }
    const bodyThreshold = Math.max(2, Math.floor(segWidth * 0.32));
    let bodyMinY = -1;
    let bodyMaxY = -1;
    for (let y = minY; y <= maxY; y++) {
      if (rowHits[y] >= bodyThreshold) {
        if (bodyMinY === -1) bodyMinY = y;
        bodyMaxY = y;
      }
    }
    if (bodyMinY === -1 || bodyMaxY === -1) {
      const hitsInRange = rowHits.slice(minY, maxY + 1).filter((v) => v > 0).sort((a, b) => a - b);
      const medHit = hitsInRange.length ? hitsInRange[Math.floor(hitsInRange.length / 2)] : 1;
      const loose = Math.max(1, Math.floor(medHit * 0.6));
      for (let y = minY; y <= maxY; y++) {
        if (rowHits[y] >= loose) {
          if (bodyMinY === -1) bodyMinY = y;
          bodyMaxY = y;
        }
      }
    }
    if (bodyMinY === -1 || bodyMaxY === -1) {
      bodyMinY = minY;
      bodyMaxY = maxY;
    }
    let bodyGreen = 0;
    let bodyRed = 0;
    for (let y = bodyMinY; y <= bodyMaxY; y++) {
      bodyGreen += rowGreen[y];
      bodyRed += rowRed[y];
    }
    const gScore = bodyGreen > 0 || bodyRed > 0 ? bodyGreen : green;
    const rScore = bodyGreen > 0 || bodyRed > 0 ? bodyRed : red;
    let color = gScore > rScore * 1.08 ? "green" : rScore > gScore * 1.08 ? "red" : "doji";
    const yToPrice = (y) => 1 - y / Math.max(1, area.height - 1);
    const wickTop = yToPrice(minY);
    const wickBottom = yToPrice(maxY);
    const bodyTop = yToPrice(bodyMinY);
    const bodyBottom = yToPrice(bodyMaxY);
    let open;
    let close;
    if (color === "green") {
      open = bodyBottom;
      close = bodyTop;
    } else if (color === "red") {
      open = bodyTop;
      close = bodyBottom;
    } else {
      open = (bodyTop + bodyBottom) / 2;
      close = open;
    }
    const high = Math.max(wickTop, wickBottom, bodyTop, bodyBottom);
    const low = Math.min(wickTop, wickBottom, bodyTop, bodyBottom);
    let body = Math.abs(close - open);
    const range = Math.max(1e-4, high - low);
    let upperWick = high - Math.max(open, close);
    let lowerWick = Math.min(open, close) - low;
    if (body / range <= 0.07 && color !== "doji") {
      color = "doji";
      const mid = (open + close) / 2;
      open = mid;
      close = mid;
      body = 0;
      upperWick = high - mid;
      lowerWick = mid - low;
    }
    const touchesRightEdge = seg.end >= area.width - 3;
    const tooNarrow = segWidth < Math.max(2, typicalWidth * 0.35);
    const incompleteAtEdge = touchesRightEdge && segWidth < Math.max(3, typicalWidth * 0.7);
    rawCandles.push({
      index: idx,
      x: (seg.start + seg.end) / 2,
      open,
      high,
      low,
      close,
      bodyTop,
      bodyBottom,
      wickTop: high,
      wickBottom: low,
      color,
      range,
      body,
      upperWick,
      lowerWick,
      // Conservative: flag only when there is evidence the candle is cut/incomplete.
      possiblyForming: tooNarrow || incompleteAtEdge
    });
  }
  const filtered = rawCandles.filter((c) => c.range > 5e-4);
  filtered.forEach((c, i) => {
    c.index = i;
  });
  const maxCandles = 140;
  const candles = filtered.length > maxCandles ? filtered.slice(-maxCandles) : filtered;
  const qualityIssues = [];
  const notes = [];
  if (candles.length < 10) qualityIssues.push("Poucos candles detectados (m?nimo recomendado: 10).");
  if (candles.length < 20) qualityIssues.push("Quantidade limitada de candles pode reduzir a confiabilidade dos indicadores.");
  if (candles.length === 0) qualityIssues.push("Nenhum candle foi detectado na imagem.");
  if (maxSignal < 8) qualityIssues.push("Baixo contraste/cores de candle pouco detect?veis na imagem.");
  const coloredRatio = foundColoredPixelRatio(data);
  if (coloredRatio < 2e-3) qualityIssues.push("Poucos pixels de candle (verde/vermelho) detectados; a imagem pode n?o ser um gr?fico de candles padr?o.");
  if (coloredRatio > 0.35) qualityIssues.push("Muitos pixels coloridos detectados; pode haver ru?do/elementos de UI afetando a extra??o.");
  const last = candles[candles.length - 1];
  if (last?.possiblyForming) {
    notes.push("O ?ltimo candle parece estar pr?ximo da borda direita ou incompleto; ele foi marcado como possivelmente em forma??o.");
  }
  notes.push("OHLC extra?do por an?lise visual geom?trica (coordenadas normalizadas). N?o ? leitura de feed de pre?os da corretora.");
  notes.push("Quando a escala de pre?o/tempo da UI n?o ? leg?vel por OCR, a an?lise usa normaliza??o visual e indicadores derivados da sequ?ncia extra?da.");
  const timeframeInfo = detectTimeframeHint(width, height);
  const marketType = detectMarketTypeFromPixels(fullData, width, height, area);
  let qualityScore = 100;
  if (candles.length === 0) qualityScore = 5;
  else {
    if (candles.length < 10) qualityScore -= 45;
    else if (candles.length < 20) qualityScore -= 25;
    else if (candles.length < 40) qualityScore -= 10;
    if (coloredRatio < 2e-3) qualityScore -= 30;
    if (coloredRatio > 0.35) qualityScore -= 20;
    if (maxSignal < 8) qualityScore -= 20;
  }
  qualityScore = clamp(Math.round(qualityScore), 0, 100);
  const prices = candles.flatMap((c) => [c.high, c.low]);
  const priceMin = prices.length ? Math.min(...prices) : 0;
  const priceMax = prices.length ? Math.max(...prices) : 1;
  return {
    ok: candles.length >= 5,
    imageWidth: width,
    imageHeight: height,
    chartArea: area,
    candles,
    priceMin,
    priceMax,
    scale: "pixel-normalized",
    timeframe: timeframeInfo.timeframe,
    timeframeReason: timeframeInfo.reason,
    asset: null,
    marketType,
    qualityScore,
    qualityIssues,
    notes
  };
}
function foundColoredPixelRatio(data) {
  let colored = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 16) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 10) continue;
    total++;
    if (isGreen(r, g, b) || isRed(r, g, b)) colored++;
  }
  return total === 0 ? 0 : colored / total;
}
function buildVisualSpecialist(extraction, recognition) {
  const candles = extraction.candles;
  const last = candles[candles.length - 1];
  const green = candles.filter((c) => c.color === "green").length;
  const red = candles.filter((c) => c.color === "red").length;
  const doji = candles.filter((c) => c.color === "doji").length;
  const recent = candles.slice(-5);
  const recentGreen = recent.filter((c) => c.color === "green").length;
  const recentRed = recent.filter((c) => c.color === "red").length;
  let direction = "WAIT";
  if (recentGreen >= 4 && recentRed <= 1) direction = "CALL";
  else if (recentRed >= 4 && recentGreen <= 1) direction = "PUT";
  else if (last?.color === "green" && recentGreen > recentRed + 1) direction = "CALL";
  else if (last?.color === "red" && recentRed > recentGreen + 1) direction = "PUT";
  const evidences = [
    { label: "Candles detectados", value: String(candles.length) },
    { label: "Verdes / Vermelhos / Doji", value: `${green} / ${red} / ${doji}` },
    { label: "\xDAltimos 5 candles", value: `${recentGreen} verdes, ${recentRed} vermelhos` },
    { label: "Escala", value: extraction.scale === "pixel-normalized" ? "Normalizada por pixels (estimativa visual)" : "Estimada por eixo" },
    { label: "\xC1rea do gr\xE1fico", value: extraction.chartArea ? `${extraction.chartArea.width}x${extraction.chartArea.height}px` : "N\xE3o identificada" }
  ];
  if (last) {
    evidences.push({ label: "\xDAltimo candle", value: `${last.color.toUpperCase()} (O:${last.open.toFixed(4)} H:${last.high.toFixed(4)} L:${last.low.toFixed(4)} C:${last.close.toFixed(4)})` });
    evidences.push({ label: "\xDAltimo candle em forma\xE7\xE3o", value: last.possiblyForming ? "Poss\xEDvel" : "N\xE3o aparente" });
  }
  const missing = [];
  if (candles.length < 10) missing.push("Poucos candles detectados para leitura visual confi\xE1vel.");
  if (extraction.scale === "pixel-normalized") missing.push("Escala de pre\xE7o real n\xE3o confirmada por OCR/eixo (usando normaliza\xE7\xE3o visual).");
  if (extraction.timeframe === "UNKNOWN") missing.push("Timeframe n\xE3o identificado automaticamente na imagem.");
  if (extraction.marketType === "unknown") missing.push("Tipo de mercado (OTC/standard) n\xE3o identificado automaticamente.");
  if (recognition) {
    const identified = recognition.indicators.filter((i) => i.status === "IDENTIFICADO");
    const partial = recognition.indicators.filter((i) => i.status === "PARCIAL");
    evidences.push({ label: "Reconhecimento de indicadores (cores)", value: `${identified.length} identificado(s), ${partial.length} parcial(is)` });
    for (const ind of recognition.indicators) {
      evidences.push({ label: `${ind.name}`, value: `${ind.status}${ind.detectedColor ? ` (${ind.detectedColor})` : ""}` });
    }
    if (recognition.warnings.length > 0) {
      missing.push(...recognition.warnings.slice(0, 4));
    }
  }
  return {
    id: "visual",
    name: "IA 01 \u2014 Vis\xE3o do Gr\xE1fico",
    role: "Extra\xE7\xE3o visual de candles, OHLC aproximado e reconhecimento de indicadores por cor/posi\xE7\xE3o/geometria",
    status: extraction.ok ? "ok" : "blocked",
    direction,
    technicalConfidence: clamp(Math.round(extraction.qualityScore * 0.55 + (recognition?.overallQuality ?? 0) * 0.2), 0, 85),
    dataQuality: clamp(Math.round(extraction.qualityScore * 0.75 + (recognition?.overallQuality ?? 0) * 0.25), 0, 100),
    evidences,
    missing,
    justification: [
      `Extra\xE7\xE3o visual concluiu com ${candles.length} candles detectados.`,
      recognition ? `Reconhecimento de indicadores por cor: ${recognition.indicators.filter((i) => i.status === "IDENTIFICADO").length} identificado(s), ${recognition.indicators.filter((i) => i.status === "PARCIAL").length} parcial(is).` : "",
      extraction.notes[0] ?? "",
      extraction.qualityIssues[0] ?? "",
      "A dire\xE7\xE3o visual isolada n\xE3o \xE9 confirma\xE7\xE3o de entrada; serve como base para os demais especialistas."
    ].filter(Boolean).join(" "),
    meta: {
      imageWidth: extraction.imageWidth,
      imageHeight: extraction.imageHeight,
      candlesDetected: candles.length,
      qualityScore: extraction.qualityScore,
      colorRecognition: recognition ?? null
    }
  };
}

// src/lib/engine/colorRecognition.ts
var EMA20_COLOR = { r: 255, g: 215, b: 0 };
var EMA50_COLOR = { r: 0, g: 191, b: 255 };
var EMA100_COLOR = { r: 255, g: 140, b: 0 };
var BB_CYAN = { r: 0, g: 229, b: 255 };
var RSI_PURPLE = { r: 192, g: 132, b: 252 };
var RSI_OB = { r: 255, g: 82, b: 82 };
var RSI_OS = { r: 0, g: 200, b: 83 };
function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    switch (max) {
      case rn:
        h = (gn - bn) / d % 6;
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}
function colorDistance(a, b) {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}
function matchesTarget(rgb, target, opts) {
  const maxDist = opts?.maxDist ?? 90;
  const dist = colorDistance(rgb, target);
  if (dist <= maxDist) return true;
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  const th = rgbToHsv(target.r, target.g, target.b);
  const minS = opts?.minS ?? 0.25;
  const minV = opts?.minV ?? 0.2;
  const maxV = opts?.maxV ?? 1;
  if (hsv.s < minS || hsv.v < minV || hsv.v > maxV) return false;
  if (th.s < 0.1) {
    return hsv.s <= (opts?.sRange?.[1] ?? 0.2) && hsv.v >= (opts?.minV ?? 0.55);
  }
  const hueTol = opts?.hueTol ?? 18;
  const hueDiff = Math.min(Math.abs(hsv.h - th.h), 360 - Math.abs(hsv.h - th.h));
  if (hueDiff > hueTol) return false;
  if (opts?.sRange && (hsv.s < opts.sRange[0] || hsv.s > opts.sRange[1])) return false;
  return dist <= maxDist * 1.8;
}
function isEma20(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return matchesTarget(rgb, EMA20_COLOR, { maxDist: 110, hueTol: 18, minS: 0.35, minV: 0.35 }) && hsv.h >= 35 && hsv.h <= 65;
}
function isEma50(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return matchesTarget(rgb, EMA50_COLOR, { maxDist: 110, hueTol: 20, minS: 0.35, minV: 0.35 }) && hsv.h >= 185 && hsv.h <= 215;
}
function isEma100(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return matchesTarget(rgb, EMA100_COLOR, { maxDist: 110, hueTol: 18, minS: 0.35, minV: 0.35 }) && hsv.h >= 15 && hsv.h <= 45;
}
function isEma200(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return hsv.s <= 0.12 && hsv.v >= 0.78 && rgb.r >= 180 && rgb.g >= 180 && rgb.b >= 180;
}
function isBbCyan(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return matchesTarget(rgb, BB_CYAN, { maxDist: 110, hueTol: 20, minS: 0.3, minV: 0.35 }) && hsv.h >= 175 && hsv.h <= 205;
}
function isBbMiddle(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return hsv.s <= 0.15 && hsv.v >= 0.35 && hsv.v <= 0.85 && Math.abs(rgb.r - rgb.g) < 18 && Math.abs(rgb.g - rgb.b) < 18;
}
function isRsiPurple(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return matchesTarget(rgb, RSI_PURPLE, { maxDist: 120, hueTol: 25, minS: 0.2, minV: 0.3 }) && hsv.h >= 255 && hsv.h <= 295;
}
function isRsiOverbought(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return matchesTarget(rgb, RSI_OB, { maxDist: 120, hueTol: 20, minS: 0.3, minV: 0.3 }) && (hsv.h <= 15 || hsv.h >= 345);
}
function isRsiOversold(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return matchesTarget(rgb, RSI_OS, { maxDist: 120, hueTol: 25, minS: 0.3, minV: 0.25 }) && hsv.h >= 110 && hsv.h <= 155;
}
function averageColor(colors) {
  if (colors.length === 0) return null;
  const sum2 = colors.reduce((acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b }), { r: 0, g: 0, b: 0 });
  return { r: Math.round(sum2.r / colors.length), g: Math.round(sum2.g / colors.length), b: Math.round(sum2.b / colors.length) };
}
function rgbToHex(c) {
  if (!c) return null;
  const h = (n) => n.toString(16).padStart(2, "0").toUpperCase();
  return `#${h(clamp(c.r, 0, 255))}${h(clamp(c.g, 0, 255))}${h(clamp(c.b, 0, 255))}`;
}
function median2(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[m - 1] + sorted[m]) / 2 : sorted[m];
}
function linearSlope(points) {
  if (points.length < 5) return null;
  const n = points.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
    sumXY += p.x * p.y;
    sumXX += p.x * p.x;
  }
  const den = n * sumXX - sumX * sumX;
  if (den === 0) return 0;
  return (n * sumXY - sumX * sumY) / den;
}
function sampleLineFromMask(mask, width, height, area, opts) {
  const xStep = opts?.xStep ?? 2;
  const minPixelsPerColumn = opts?.minPixelsPerColumn ?? 1;
  const maxJump = opts?.maxJump ?? Math.max(12, Math.round(area.height * 0.08));
  const yMinBand = opts?.band?.yMin ?? 0;
  const yMaxBand = opts?.band?.yMax ?? height - 1;
  const points = [];
  const colors = [];
  let prevY = null;
  for (let x = area.x; x < area.x + area.width; x += xStep) {
    const ys = [];
    for (let y2 = Math.max(area.y, yMinBand); y2 < Math.min(area.y + area.height, yMaxBand + 1); y2++) {
      const idx = y2 * width + x;
      if (mask[idx]) ys.push(y2);
    }
    if (ys.length < minPixelsPerColumn) continue;
    const y = median2(ys);
    if (prevY !== null && Math.abs(y - prevY) > maxJump) {
      const closest = ys.reduce((best, cur) => Math.abs(cur - prevY) < Math.abs(best - prevY) ? cur : best, ys[0]);
      if (Math.abs(closest - prevY) <= maxJump) {
        points.push({ x, y: closest });
        prevY = closest;
      }
      continue;
    }
    points.push({ x, y });
    prevY = y;
  }
  const scannedCols = Math.max(1, Math.floor(area.width / xStep));
  const continuity = clamp(points.length / scannedCols * 100, 0, 100);
  const meanY = points.length ? points.reduce((a, p) => a + p.y, 0) / points.length : 0;
  const lastY = points.length ? points[points.length - 1].y : null;
  const slope2 = linearSlope(points);
  void colors;
  return { points, minX: points[0]?.x ?? 0, maxX: points[points.length - 1]?.x ?? 0, meanY, lastY, slope: slope2, continuity, colorSample: null };
}
function sampleLineFromMaskWithColor(imgData, mask, width, height, area, opts) {
  const base = sampleLineFromMask(mask, width, height, area, opts);
  const colors = [];
  for (let i = 0; i < base.points.length; i += Math.max(1, Math.floor(base.points.length / 30))) {
    const p = base.points[i];
    const off = (Math.round(p.y) * width + Math.round(p.x)) * 4;
    colors.push({ r: imgData[off], g: imgData[off + 1], b: imgData[off + 2] });
  }
  base.colorSample = averageColor(colors);
  return base;
}
function splitMaskByHorizontalBands(mask, width, height, area, maxBands = 3) {
  const hist = new Array(area.height).fill(0);
  for (let y = area.y; y < area.y + area.height; y++) {
    let row = 0;
    for (let x = area.x; x < area.x + area.width; x++) {
      if (mask[y * width + x]) row++;
    }
    hist[y - area.y] = row;
  }
  const smooth = hist.map((_, i) => {
    let s = 0, n = 0;
    for (let k = i - 2; k <= i + 2; k++) {
      if (k >= 0 && k < hist.length) {
        s += hist[k];
        n++;
      }
    }
    return n ? s / n : 0;
  });
  const maxVal = Math.max(1, ...smooth);
  const threshold = Math.max(3, maxVal * 0.2);
  const bands = [];
  let inBand = false;
  let start = 0;
  let sum2 = 0;
  for (let i = 0; i < smooth.length; i++) {
    const on = smooth[i] >= threshold;
    if (on && !inBand) {
      inBand = true;
      start = i;
      sum2 = smooth[i];
    } else if (on && inBand) {
      sum2 += smooth[i];
    } else if (!on && inBand) {
      inBand = false;
      const end = i - 1;
      if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum2 });
      sum2 = 0;
    }
  }
  if (inBand) {
    const end = smooth.length - 1;
    if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum2 });
  }
  const merged = [];
  for (const b of bands) {
    const last = merged[merged.length - 1];
    if (last && b.yMin - last.yMax < Math.max(4, area.height * 0.01)) {
      last.yMax = b.yMax;
      last.pixelCount += b.pixelCount;
    } else merged.push({ ...b });
  }
  merged.sort((a, b) => a.yMin - b.yMin);
  return merged.slice(0, maxBands);
}
function statusFromQuality(quality, continuity, pointsCount) {
  if (quality >= 65 && continuity >= 35 && pointsCount >= 20) return "IDENTIFICADO";
  if (quality >= 35 && continuity >= 15 && pointsCount >= 8) return "PARCIAL";
  return "NAO_IDENTIFICADO";
}
function slopeLabel(slope2) {
  if (slope2 === null) return null;
  if (slope2 < -0.02) return "up";
  if (slope2 > 0.02) return "down";
  return "flat";
}
function buildIndicatorLine(args) {
  const sample = args.sample;
  const pointsCount = sample?.points.length ?? 0;
  const continuity = sample?.continuity ?? 0;
  const baseQuality = pointsCount === 0 ? 0 : clamp(Math.round(continuity * 0.7 + Math.min(pointsCount, 80) * 0.3), 0, 100);
  const status = args.forceStatus ?? statusFromQuality(baseQuality, continuity, pointsCount);
  const notes = [...args.extraNotes ?? []];
  if (pointsCount === 0) notes.push("Nenhuma linha cont\xEDnua detectada para esta cor/regi\xE3o.");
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
    notes
  };
}
function detectCross(a, b) {
  if (!a || !b || a.points.length < 10 || b.points.length < 10) return null;
  const mapB = /* @__PURE__ */ new Map();
  for (const p of b.points) mapB.set(p.x, p.y);
  const diffs = [];
  for (const p of a.points) {
    let yb = mapB.get(p.x);
    if (yb === void 0) {
      let best = null;
      for (const pb of b.points) {
        if (!best || Math.abs(pb.x - p.x) < Math.abs(best.x - p.x)) best = pb;
      }
      if (best && Math.abs(best.x - p.x) <= 3) yb = best.y;
    }
    if (yb !== void 0) diffs.push({ x: p.x, d: p.y - yb });
  }
  if (diffs.length < 10) return null;
  const tail = diffs.slice(-12);
  const prev = tail.slice(0, Math.max(2, Math.floor(tail.length / 2)));
  const curr = tail.slice(Math.max(2, Math.floor(tail.length / 2)));
  const prevAvg = prev.reduce((s, p) => s + p.d, 0) / prev.length;
  const currAvg = curr.reduce((s, p) => s + p.d, 0) / curr.length;
  if (prevAvg >= 0 && currAvg < -1) return "bullish";
  if (prevAvg <= 0 && currAvg > 1) return "bearish";
  return "none";
}
function makeMask(width, height, image, predicate, area) {
  const mask = new Uint8Array(width * height);
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      if (predicate(rgb, x, y)) mask[y * width + x] = 1;
    }
  }
  return mask;
}
function yFromPrice(price, priceMin, priceMax, area) {
  const range = Math.max(1e-4, priceMax - priceMin);
  const norm = (price - priceMin) / range;
  return area.y + (1 - norm) * (area.height - 1);
}
function detectRsiPanelArea(width, height, image, mainArea) {
  const yStart = Math.min(height - 20, mainArea.y + Math.floor(mainArea.height * 0.65));
  const yEnd = height - 5;
  let minY = height, maxY = 0, minX = width, maxX = 0, count = 0;
  for (let y = yStart; y < yEnd; y += 2) {
    for (let x = mainArea.x; x < mainArea.x + mainArea.width; x += 2) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      if (isRsiPurple(rgb) || isRsiOverbought(rgb) || isRsiOversold(rgb)) {
        count++;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (count < 30) return null;
  const padY = 12;
  const padX = 8;
  const ay = clamp(minY - padY, 0, height - 10);
  const by = clamp(maxY + padY, ay + 10, height - 1);
  const ax = clamp(minX - padX, 0, width - 10);
  const bx = clamp(maxX + padX, ax + 10, width - 1);
  const area = { x: ax, y: ay, width: bx - ax, height: by - ay };
  if (area.height > mainArea.height * 0.7) return null;
  return area;
}
function recognizeVisualIndicatorsFromPixels(width, height, data, extraction) {
  const mainArea = extraction.chartArea ?? { x: Math.round(width * 0.04), y: Math.round(height * 0.1), width: Math.round(width * 0.9), height: Math.round(height * 0.72) };
  const rsiArea = detectRsiPanelArea(width, height, data, mainArea) ?? {
    x: mainArea.x,
    y: clamp(mainArea.y + Math.floor(mainArea.height * 0.72), 0, height - 40),
    width: mainArea.width,
    height: clamp(Math.floor(mainArea.height * 0.22), 30, Math.max(30, height - (mainArea.y + Math.floor(mainArea.height * 0.72)) - 2))
  };
  const warnings = [];
  const notes = [];
  notes.push("Reconhecimento baseado em cor + posi\xE7\xE3o + continuidade + geometria (n\xE3o apenas cor).");
  notes.push("Sem OCR de legenda: classifica\xE7\xE3o usa heur\xEDsticas visuais e pode ser parcial em gr\xE1ficos n\xE3o padronizados.");
  const ema20Mask = makeMask(width, height, data, (rgb) => isEma20(rgb), mainArea);
  const ema50Mask = makeMask(width, height, data, (rgb) => isEma50(rgb), mainArea);
  const ema100Mask = makeMask(width, height, data, (rgb) => isEma100(rgb), mainArea);
  const ema200Mask = makeMask(width, height, data, (rgb) => isEma200(rgb), mainArea);
  const ema20Sample = sampleLineFromMaskWithColor(data, ema20Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) });
  const ema50Sample = sampleLineFromMaskWithColor(data, ema50Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) });
  const ema100Sample = sampleLineFromMaskWithColor(data, ema100Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) });
  const ema200Sample = sampleLineFromMaskWithColor(data, ema200Mask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.04)), minPixelsPerColumn: 1 });
  const bbCyanMask = makeMask(width, height, data, (rgb) => isBbCyan(rgb), mainArea);
  const bbGrayMask = makeMask(width, height, data, (rgb) => isBbMiddle(rgb), mainArea);
  const cyanBands = splitMaskByHorizontalBands(bbCyanMask, width, height, mainArea, 4);
  let upperBand = null;
  let lowerBand = null;
  if (cyanBands.length >= 2) {
    const sortedByStrength = [...cyanBands].sort((a, b) => b.pixelCount - a.pixelCount).slice(0, 3);
    const sortedByPos = [...sortedByStrength].sort((a, b) => a.yMin - b.yMin);
    upperBand = { yMin: sortedByPos[0].yMin, yMax: sortedByPos[0].yMax };
    lowerBand = { yMin: sortedByPos[sortedByPos.length - 1].yMin, yMax: sortedByPos[sortedByPos.length - 1].yMax };
  } else if (cyanBands.length === 1) {
    upperBand = { yMin: cyanBands[0].yMin, yMax: cyanBands[0].yMax };
  }
  const bbUpperSample = upperBand ? sampleLineFromMaskWithColor(data, bbCyanMask, width, height, mainArea, { band: upperBand, maxJump: 10 }) : null;
  const bbLowerSample = lowerBand ? sampleLineFromMaskWithColor(data, bbCyanMask, width, height, mainArea, { band: lowerBand, maxJump: 10 }) : null;
  const middleBandArea = upperBand && lowerBand ? { yMin: upperBand.yMax + 2, yMax: Math.max(upperBand.yMax + 3, lowerBand.yMin - 2) } : void 0;
  const bbMiddleSample = sampleLineFromMaskWithColor(data, bbGrayMask, width, height, mainArea, { band: middleBandArea, maxJump: 10, minPixelsPerColumn: 1 });
  const rsiMask = makeMask(width, height, data, (rgb) => isRsiPurple(rgb), rsiArea);
  const rsiObMask = makeMask(width, height, data, (rgb) => isRsiOverbought(rgb), rsiArea);
  const rsiOsMask = makeMask(width, height, data, (rgb) => isRsiOversold(rgb), rsiArea);
  const rsiSample = sampleLineFromMaskWithColor(data, rsiMask, width, height, rsiArea, { maxJump: Math.max(10, Math.round(rsiArea.height * 0.25)), minPixelsPerColumn: 1 });
  const rsiObSample = sampleLineFromMaskWithColor(data, rsiObMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 });
  const rsiOsSample = sampleLineFromMaskWithColor(data, rsiOsMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 });
  const indicators = [];
  indicators.push(buildIndicatorLine({ name: "EMA 20", indicator: "EMA20", expectedColor: "#FFD700", detectedColor: rgbToHex(ema20Sample.colorSample), region: "main_chart", sample: ema20Sample.points.length ? ema20Sample : null, extraNotes: ["Cor alvo amarelo-dourado + linha cont\xEDnua no gr\xE1fico principal."] }));
  indicators.push(buildIndicatorLine({ name: "EMA 50", indicator: "EMA50", expectedColor: "#00BFFF", detectedColor: rgbToHex(ema50Sample.colorSample), region: "main_chart", sample: ema50Sample.points.length ? ema50Sample : null, extraNotes: ["Cor alvo azul-celeste + linha cont\xEDnua no gr\xE1fico principal."] }));
  indicators.push(buildIndicatorLine({ name: "EMA 100", indicator: "EMA100", expectedColor: "#FF8C00", detectedColor: rgbToHex(ema100Sample.colorSample), region: "main_chart", sample: ema100Sample.points.length ? ema100Sample : null, extraNotes: ["Cor alvo laranja + linha cont\xEDnua no gr\xE1fico principal."] }));
  indicators.push(buildIndicatorLine({
    name: "EMA 200",
    indicator: "EMA200",
    expectedColor: "#FFFFFF",
    detectedColor: rgbToHex(ema200Sample.colorSample),
    region: "main_chart",
    sample: ema200Sample.points.length ? ema200Sample : null,
    extraNotes: ["Linha branca \xE9 amb\xEDgua (pode confundir com grade/eixo). S\xF3 marcada como identificada com continuidade alta."],
    forceStatus: ema200Sample.points.length ? statusFromQuality(clamp(Math.round(ema200Sample.continuity * 0.6 + Math.min(ema200Sample.points.length, 80) * 0.25), 0, 100), ema200Sample.continuity, ema200Sample.points.length) : "NAO_IDENTIFICADO"
  }));
  const bbUpperOk = !!bbUpperSample && bbUpperSample.points.length >= 10;
  const bbLowerOk = !!bbLowerSample && bbLowerSample.points.length >= 10 && lowerBand !== upperBand;
  const bbMiddleOk = !!bbMiddleSample && bbMiddleSample.points.length >= 10;
  if (cyanBands.length === 1) warnings.push("Apenas uma faixa ciano detectada para Bollinger; bandas superior/inferior podem estar parciais/amb\xEDguas.");
  if (cyanBands.length === 0) warnings.push("Nenhuma banda ciano de Bollinger detectada.");
  indicators.push(buildIndicatorLine({ name: "Bollinger Superior", indicator: "BB_UPPER", expectedColor: "#00E5FF", detectedColor: rgbToHex(bbUpperSample?.colorSample ?? null), region: "main_chart", sample: bbUpperOk ? bbUpperSample : null, extraNotes: ["Linha ciano superior (posi\xE7\xE3o geom\xE9trica + continuidade)."] }));
  indicators.push(buildIndicatorLine({ name: "Bollinger M\xE9dia", indicator: "BB_MIDDLE", expectedColor: "#A0A0A0", detectedColor: rgbToHex(bbMiddleSample?.colorSample ?? null), region: "main_chart", sample: bbMiddleOk ? bbMiddleSample : null, extraNotes: ["Linha m\xE9dia cinza (posi\xE7\xE3o entre bandas quando dispon\xEDvel)."] }));
  indicators.push(buildIndicatorLine({ name: "Bollinger Inferior", indicator: "BB_LOWER", expectedColor: "#00E5FF", detectedColor: rgbToHex(bbLowerSample?.colorSample ?? null), region: "main_chart", sample: bbLowerOk ? bbLowerSample : null, extraNotes: ["Linha ciano inferior (posi\xE7\xE3o geom\xE9trica + continuidade)."] }));
  const rsiDetected = rsiSample.points.length >= 10;
  const rsiObDetected = rsiObSample.points.length >= 10;
  const rsiOsDetected = rsiOsSample.points.length >= 10;
  indicators.push(buildIndicatorLine({ name: "RSI (linha)", indicator: "RSI", expectedColor: "#C084FC", detectedColor: rgbToHex(rsiSample.colorSample), region: "rsi_panel", sample: rsiDetected ? rsiSample : null, extraNotes: ["Linha roxa do RSI no painel inferior (quando detectado)."] }));
  indicators.push(buildIndicatorLine({ name: "RSI Sobrecompra (70)", indicator: "RSI_OB", expectedColor: "#FF5252", detectedColor: rgbToHex(rsiObSample.colorSample), region: "rsi_panel", sample: rsiObDetected ? rsiObSample : null, extraNotes: ["Linha de refer\xEAncia 70 (vermelha)."] }));
  indicators.push(buildIndicatorLine({ name: "RSI Sobrevenda (30)", indicator: "RSI_OS", expectedColor: "#00C853", detectedColor: rgbToHex(rsiOsSample.colorSample), region: "rsi_panel", sample: rsiOsDetected ? rsiOsSample : null, extraNotes: ["Linha de refer\xEAncia 30 (verde)."] }));
  const ema20 = indicators.find((i) => i.indicator === "EMA20");
  const ema50 = indicators.find((i) => i.indicator === "EMA50");
  const ema100 = indicators.find((i) => i.indicator === "EMA100");
  const lastCandle = extraction.candles[extraction.candles.length - 1];
  const lastCandleY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const emaAlignment = {
    ema20AboveEma50: ema20?.yLast != null && ema50?.yLast != null ? ema20.yLast < ema50.yLast : null,
    ema20AboveEma100: ema20?.yLast != null && ema100?.yLast != null ? ema20.yLast < ema100.yLast : null,
    ema50AboveEma100: ema50?.yLast != null && ema100?.yLast != null ? ema50.yLast < ema100.yLast : null,
    priceAboveEma20: lastCandleY != null && ema20?.yLast != null ? lastCandleY < ema20.yLast : null,
    priceAboveEma50: lastCandleY != null && ema50?.yLast != null ? lastCandleY < ema50.yLast : null,
    ema20Slope: slopeLabel(ema20Sample.slope),
    ema50Slope: slopeLabel(ema50Sample.slope),
    ema100Slope: slopeLabel(ema100Sample.slope),
    separation: computeEmaSeparation(ema20?.yLast ?? null, ema50?.yLast ?? null, ema100?.yLast ?? null, mainArea.height),
    cross20_50: detectCross(ema20Sample.points.length ? ema20Sample : null, ema50Sample.points.length ? ema50Sample : null),
    cross50_100: detectCross(ema50Sample.points.length ? ema50Sample : null, ema100Sample.points.length ? ema100Sample : null)
  };
  const bbUpperY = bbUpperSample?.lastY ?? null;
  const bbLowerY = bbLowerSample?.lastY ?? null;
  const lastHighY = lastCandle ? yFromPrice(lastCandle.high, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const lastLowY = lastCandle ? yFromPrice(lastCandle.low, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const lastCloseY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const bbRange = bbUpperY != null && bbLowerY != null ? Math.abs(bbLowerY - bbUpperY) : null;
  const nearTol = bbRange != null ? bbRange * 0.12 : mainArea.height * 0.03;
  const rejectionUpper = !!(bbUpperY != null && lastHighY != null && lastCloseY != null && lastHighY <= bbUpperY + nearTol && lastCloseY > bbUpperY + nearTol * 0.6);
  const rejectionLower = !!(bbLowerY != null && lastLowY != null && lastCloseY != null && lastLowY >= bbLowerY - nearTol && lastCloseY < bbLowerY - nearTol * 0.6);
  const priceOutsideUpper = bbUpperY != null && lastCloseY != null ? lastCloseY < bbUpperY - nearTol * 0.2 : null;
  const priceOutsideLower = bbLowerY != null && lastCloseY != null ? lastCloseY > bbLowerY + nearTol * 0.2 : null;
  const bbWidthSeries = getBandWidthSeries(bbUpperSample, bbLowerSample);
  const squeezeExpansion = classifyBandWidth(bbWidthSeries);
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
    walkingLower: bbLowerY != null && lastCloseY != null ? Math.abs(lastCloseY - bbLowerY) < nearTol && !rejectionLower : null
  };
  const rsiVisual = computeRsiVisual(rsiSample, rsiObSample, rsiOsSample, rsiArea);
  const recognizedCount = indicators.filter((i) => i.status === "IDENTIFICADO").length;
  const partialCount = indicators.filter((i) => i.status === "PARCIAL").length;
  const overallQuality = clamp(Math.round(indicators.reduce((s, i) => s + i.quality, 0) / Math.max(1, indicators.length)), 0, 100);
  if (recognizedCount === 0) warnings.push("Nenhum indicador visual foi identificado com seguran\xE7a nesta imagem.");
  if (ema20?.status === "NAO_IDENTIFICADO" && ema50?.status === "NAO_IDENTIFICADO") warnings.push("EMAs principais (20/50) n\xE3o identificadas visualmente; tend\xEAncia visual por EMA pode ficar indispon\xEDvel.");
  if (!rsiDetected) warnings.push("Linha RSI n\xE3o identificada no painel; leitura visual de RSI ficar\xE1 indispon\xEDvel.");
  const status = recognizedCount > 0 ? partialCount > 0 || recognizedCount < 3 ? "partial" : "ok" : "unavailable";
  return {
    engine: "NEXUS COLOR RECOGNITION ENGINE",
    status,
    overallQuality,
    notes,
    warnings,
    indicators,
    emaAlignment,
    bollingerVisual,
    rsiVisual
  };
}
function computeEmaSeparation(ema20Y, ema50Y, ema100Y, chartHeight) {
  const vals = [ema20Y, ema50Y, ema100Y].filter((v) => typeof v === "number");
  if (vals.length < 2) return null;
  const spread = Math.max(...vals) - Math.min(...vals);
  const ratio = spread / Math.max(1, chartHeight);
  if (ratio < 0.02) return "tight";
  if (ratio < 0.06) return "moderate";
  return "wide";
}
function getBandWidthSeries(upper, lower) {
  if (!upper || !lower) return [];
  const lowerMap = /* @__PURE__ */ new Map();
  for (const p of lower.points) lowerMap.set(p.x, p.y);
  const widths = [];
  for (const p of upper.points) {
    const yl = lowerMap.get(p.x);
    if (yl != null) widths.push(Math.abs(yl - p.y));
  }
  return widths;
}
function classifyBandWidth(widths) {
  if (widths.length < 10) return { squeeze: null, expansion: null };
  const recent = widths.slice(-10);
  const prev = widths.slice(-30, -10);
  if (prev.length < 5) return { squeeze: null, expansion: null };
  const avgRecent = recent.reduce((a, b) => a + b, 0) / recent.length;
  const avgPrev = prev.reduce((a, b) => a + b, 0) / prev.length;
  if (avgPrev === 0) return { squeeze: null, expansion: null };
  return {
    squeeze: avgRecent < avgPrev * 0.8,
    expansion: avgRecent > avgPrev * 1.2
  };
}
function computeRsiVisual(rsi2, ob, os, _panel) {
  const rsiDetected = rsi2.points.length >= 10;
  const obDetected = ob.points.length >= 10;
  const osDetected = os.points.length >= 10;
  if (!rsiDetected) {
    return {
      rsiLineDetected: false,
      overboughtLineDetected: obDetected,
      oversoldLineDetected: osDetected,
      position: "unknown",
      direction: "unknown",
      leavingOverbought: null,
      leavingOversold: null,
      valueEstimateAllowed: false
    };
  }
  const yLast = rsi2.points[rsi2.points.length - 1]?.y;
  const yPrev = rsi2.points[Math.max(0, rsi2.points.length - 4)]?.y;
  const obY = obDetected ? ob.meanY : null;
  const osY = osDetected ? os.meanY : null;
  let position = "unknown";
  if (yLast != null && obY != null && osY != null) {
    const range = Math.max(1, osY - obY);
    const near = range * 0.12;
    if (yLast < obY - near) position = "above_70";
    else if (Math.abs(yLast - obY) <= near) position = "near_70";
    else if (yLast > osY + near) position = "below_30";
    else if (Math.abs(yLast - osY) <= near) position = "near_30";
    else position = "between";
  } else if (yLast != null && obY != null) {
    const near = Math.max(4, Math.abs((osY ?? obY + 40) - obY) * 0.12);
    if (yLast < obY - near) position = "above_70";
    else if (Math.abs(yLast - obY) <= near) position = "near_70";
    else position = "between";
  } else if (yLast != null && osY != null) {
    const near = Math.max(4, Math.abs(osY - (obY ?? osY - 40)) * 0.12);
    if (yLast > osY + near) position = "below_30";
    else if (Math.abs(yLast - osY) <= near) position = "near_30";
    else position = "between";
  }
  let direction = "unknown";
  if (yLast != null && yPrev != null) {
    const delta = yPrev - yLast;
    if (delta > 1.5) direction = "up";
    else if (delta < -1.5) direction = "down";
    else direction = "flat";
  }
  let leavingOverbought = null;
  let leavingOversold = null;
  if (yLast != null && yPrev != null && obY != null) {
    leavingOverbought = yPrev <= obY && yLast > obY || position === "near_70" && direction === "down";
  }
  if (yLast != null && yPrev != null && osY != null) {
    leavingOversold = yPrev >= osY && yLast < osY || position === "near_30" && direction === "up";
  }
  return {
    rsiLineDetected: rsiDetected,
    overboughtLineDetected: obDetected,
    oversoldLineDetected: osDetected,
    position,
    direction,
    leavingOverbought,
    leavingOversold,
    valueEstimateAllowed: false
  };
}

// src/lib/engine/ta.ts
function ema(values, period) {
  const out = Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = avg(values.slice(0, period));
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}
function rsi(values, period = 14) {
  const out = Array(values.length).fill(null);
  if (values.length < period + 1 || period <= 0) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = calcRsi(avgGain, avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = calcRsi(avgGain, avgLoss);
  }
  return out;
}
function calcRsi(avgGain, avgLoss) {
  if (avgLoss === 0 && avgGain === 0) return 50;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}
function bollingerBands(values, period = 20, mult = 2) {
  const out = Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  for (let i = period - 1; i < values.length; i++) {
    const slice = values.slice(i - period + 1, i + 1);
    const middle = avg(slice);
    const sd = stdDev(slice);
    const upper = middle + mult * sd;
    const lower = middle - mult * sd;
    const bandwidth = middle === 0 ? 0 : (upper - lower) / middle * 100;
    const denom = upper - lower;
    const percentB = denom === 0 ? 0.5 : (values[i] - lower) / denom;
    out[i] = { upper, middle, lower, bandwidth, percentB, stdDev: sd };
  }
  return out;
}
function trueRange(highs, lows, closes) {
  const out = [];
  for (let i = 0; i < highs.length; i++) {
    if (i === 0) {
      out.push(highs[i] - lows[i]);
      continue;
    }
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    out.push(Math.max(hl, hc, lc));
  }
  return out;
}
function atr(highs, lows, closes, period = 14) {
  const tr = trueRange(highs, lows, closes);
  const out = Array(tr.length).fill(null);
  if (tr.length < period) return out;
  let prev = avg(tr.slice(0, period));
  out[period - 1] = prev;
  for (let i = period; i < tr.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}
function adx(highs, lows, closes, period = 14) {
  const len = highs.length;
  const out = Array(len).fill(null);
  if (len < period * 2) return out;
  const plusDM = [0];
  const minusDM = [0];
  for (let i = 1; i < len; i++) {
    const upMove = highs[i] - highs[i - 1];
    const downMove = lows[i - 1] - lows[i];
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }
  const tr = trueRange(highs, lows, closes);
  let trSmooth = sum(tr.slice(1, period + 1));
  let plusSmooth = sum(plusDM.slice(1, period + 1));
  let minusSmooth = sum(minusDM.slice(1, period + 1));
  const dxValues = [];
  for (let i = period + 1; i < len; i++) {
    trSmooth = trSmooth - trSmooth / period + tr[i];
    plusSmooth = plusSmooth - plusSmooth / period + plusDM[i];
    minusSmooth = minusSmooth - minusSmooth / period + minusDM[i];
    const plusDI = trSmooth === 0 ? 0 : 100 * plusSmooth / trSmooth;
    const minusDI = trSmooth === 0 ? 0 : 100 * minusSmooth / trSmooth;
    const denom = plusDI + minusDI;
    const dx = denom === 0 ? 0 : 100 * Math.abs(plusDI - minusDI) / denom;
    dxValues.push(dx);
    if (dxValues.length >= period) {
      const slice = dxValues.slice(-period);
      out[i] = avg(slice);
    }
  }
  return out;
}
function slope(values, lookback = 3) {
  const valid = [];
  for (let i = Math.max(0, values.length - lookback); i < values.length; i++) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) valid.push({ x: i, y: v });
  }
  if (valid.length < 2) return null;
  const n = valid.length;
  const meanX = avg(valid.map((p) => p.x));
  const meanY = avg(valid.map((p) => p.y));
  let num = 0;
  let den = 0;
  for (const p of valid) {
    num += (p.x - meanX) * (p.y - meanY);
    den += (p.x - meanX) ** 2;
  }
  if (den === 0) return 0;
  return num / den;
}
function lastValue(values) {
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) return v;
  }
  return null;
}
function prevValue(values, lookback = 1) {
  let seen = 0;
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) {
      if (seen === lookback) return v;
      seen++;
    }
  }
  return null;
}
function linearRegressionSlope(values, period) {
  if (values.length < period || period < 2) return null;
  const slice = values.slice(-period);
  const n = slice.length;
  const meanX = (n - 1) / 2;
  const meanY = avg(slice);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (slice[i] - meanY);
    den += (i - meanX) ** 2;
  }
  if (den === 0) return 0;
  return num / den;
}
function macd(values, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const out = Array(values.length).fill(null);
  if (values.length < slowPeriod + signalPeriod) return out;
  const fast = ema(values, fastPeriod);
  const slow = ema(values, slowPeriod);
  const macdLine = Array(values.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    const f = fast[i];
    const s = slow[i];
    if (f === null || s === null) continue;
    macdLine[i] = f - s;
  }
  const validMacd = [];
  const validIdx = [];
  for (let i = 0; i < macdLine.length; i++) {
    if (macdLine[i] !== null) {
      validMacd.push(macdLine[i]);
      validIdx.push(i);
    }
  }
  if (validMacd.length < signalPeriod) return out;
  const signalEma = ema(validMacd, signalPeriod);
  for (let j = 0; j < validIdx.length; j++) {
    const sig = signalEma[j];
    const m = validMacd[j];
    if (sig === null) continue;
    out[validIdx[j]] = { macd: m, signal: sig, histogram: m - sig };
  }
  return out;
}
function stochastic(highs, lows, closes, period = 14, smoothK = 3, smoothD = 3) {
  const out = Array(closes.length).fill(null);
  if (closes.length < period) return out;
  const rawK = Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    const denom = hh - ll;
    rawK[i] = denom === 0 ? 50 : (closes[i] - ll) / denom * 100;
  }
  const kSmoothed = Array(closes.length).fill(null);
  for (let i = 0; i < rawK.length; i++) {
    if (i < smoothK - 1) continue;
    const window = [];
    for (let j = i - smoothK + 1; j <= i; j++) {
      const v = rawK[j];
      if (v === null) {
        window.length = 0;
        break;
      }
      window.push(v);
    }
    if (window.length === smoothK) kSmoothed[i] = avg(window);
  }
  for (let i = 0; i < kSmoothed.length; i++) {
    if (i < smoothD - 1) continue;
    const window = [];
    for (let j = i - smoothD + 1; j <= i; j++) {
      const v = kSmoothed[j];
      if (v === null) {
        window.length = 0;
        break;
      }
      window.push(v);
    }
    if (window.length === smoothD && kSmoothed[i] !== null) {
      out[i] = { k: kSmoothed[i], d: avg(window) };
    }
  }
  return out;
}
function roc(values, period = 5) {
  const out = Array(values.length).fill(null);
  for (let i = period; i < values.length; i++) {
    const base = values[i - period];
    if (base === 0) {
      out[i] = 0;
      continue;
    }
    out[i] = (values[i] - base) / Math.abs(base) * 100;
  }
  return out;
}
function cci(highs, lows, closes, period = 20) {
  const out = Array(closes.length).fill(null);
  if (closes.length < period) return out;
  const tp = closes.map((c, i) => (highs[i] + lows[i] + c) / 3);
  for (let i = period - 1; i < closes.length; i++) {
    const slice = tp.slice(i - period + 1, i + 1);
    const mean = avg(slice);
    const meanDev = avg(slice.map((v) => Math.abs(v - mean)));
    out[i] = meanDev === 0 ? 0 : (tp[i] - mean) / (0.015 * meanDev);
  }
  return out;
}
function williamsR(highs, lows, closes, period = 14) {
  const out = Array(closes.length).fill(null);
  if (closes.length < period) return out;
  for (let i = period - 1; i < closes.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    const denom = hh - ll;
    out[i] = denom === 0 ? -50 : (hh - closes[i]) / denom * -100;
  }
  return out;
}
function vwapProxy(highs, lows, closes, period = 20) {
  const out = Array(closes.length).fill(null);
  if (closes.length < period) return out;
  const typical = closes.map((c, i) => (highs[i] + lows[i] + c) / 3);
  const weights = closes.map((_, i) => Math.max(1e-4, highs[i] - lows[i]));
  for (let i = period - 1; i < closes.length; i++) {
    let num = 0;
    let den = 0;
    for (let j = i - period + 1; j <= i; j++) {
      num += typical[j] * weights[j];
      den += weights[j];
    }
    out[i] = den === 0 ? typical[i] : num / den;
  }
  return out;
}
function obvProxy(closes, ranges) {
  const out = Array(closes.length).fill(null);
  if (closes.length < 2) return out;
  let acc = 0;
  out[0] = 0;
  for (let i = 1; i < closes.length; i++) {
    const vol = Math.max(1e-4, ranges[i] || 1e-4);
    if (closes[i] > closes[i - 1]) acc += vol;
    else if (closes[i] < closes[i - 1]) acc -= vol;
    out[i] = acc;
  }
  return out;
}

// src/lib/engine/trend.ts
function analyzeTrend(candles, visual) {
  const closes = candles.map((c) => c.close);
  const ema9Series = ema(closes, 9);
  const ema20Series = ema(closes, 20);
  const ema50Series = ema(closes, 50);
  const ema100Series = ema(closes, 100);
  const ema9 = lastValue(ema9Series);
  const ema20 = lastValue(ema20Series);
  const ema50 = lastValue(ema50Series);
  const ema100 = lastValue(ema100Series);
  const ema20Prev = prevValue(ema20Series, 1);
  const ema50Prev = prevValue(ema50Series, 1);
  const slope9 = slope(ema9Series, 3);
  const slope20 = slope(ema20Series, 4);
  const slope50 = slope(ema50Series, 4);
  const price = closes[closes.length - 1] ?? null;
  const pricePrev = closes[closes.length - 2] ?? null;
  const linSlope = linearRegressionSlope(closes, Math.min(20, closes.length));
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (price === null) missing.push("Pre\xE7o de fechamento indispon\xEDvel.");
  if (ema20 === null) missing.push("EMA 20 indispon\xEDvel (poucos candles).");
  if (ema50 === null) missing.push("EMA 50 indispon\xEDvel (poucos candles).");
  if (ema100 === null) missing.push("EMA 100 indispon\xEDvel (poucos candles) \u2014 usada apenas como contexto alternativo.");
  if (ema9 !== null) evidences.push({ label: "EMA 9", value: formatNum(ema9, 4), detail: slope9 !== null ? `Inclina\xE7\xE3o: ${formatNum(slope9, 6)}` : void 0 });
  if (ema20 !== null) evidences.push({ label: "EMA 20", value: formatNum(ema20, 4), detail: slope20 !== null ? `Inclina\xE7\xE3o: ${formatNum(slope20, 6)}` : void 0 });
  if (ema50 !== null) evidences.push({ label: "EMA 50", value: formatNum(ema50, 4), detail: slope50 !== null ? `Inclina\xE7\xE3o: ${formatNum(slope50, 6)}` : void 0 });
  if (ema100 !== null) evidences.push({ label: "EMA 100", value: formatNum(ema100, 4) });
  if (price !== null) evidences.push({ label: "Pre\xE7o (close normalizado)", value: formatNum(price, 4) });
  let bullPoints = 0;
  let bearPoints = 0;
  if (price !== null && ema20 !== null) {
    if (price > ema20) {
      bullPoints += 1;
      reasons.push("Pre\xE7o acima da EMA 20.");
    } else if (price < ema20) {
      bearPoints += 1;
      reasons.push("Pre\xE7o abaixo da EMA 20.");
    }
  }
  if (price !== null && ema50 !== null) {
    if (price > ema50) {
      bullPoints += 1;
      reasons.push("Pre\xE7o acima da EMA 50.");
    } else if (price < ema50) {
      bearPoints += 1;
      reasons.push("Pre\xE7o abaixo da EMA 50.");
    }
  }
  if (ema20 !== null && ema50 !== null) {
    if (ema20 > ema50) {
      bullPoints += 1.5;
      reasons.push("EMA 20 acima da EMA 50 (estrutura de alta).");
    } else if (ema20 < ema50) {
      bearPoints += 1.5;
      reasons.push("EMA 20 abaixo da EMA 50 (estrutura de baixa).");
    }
    if (ema20Prev !== null && ema50Prev !== null) {
      const prevDiff = ema20Prev - ema50Prev;
      const currDiff = ema20 - ema50;
      if (prevDiff <= 0 && currDiff > 0) {
        bullPoints += 1;
        reasons.push("Cruzamento recente de alta (EMA 20 cruzou acima da EMA 50).");
      }
      if (prevDiff >= 0 && currDiff < 0) {
        bearPoints += 1;
        reasons.push("Cruzamento recente de baixa (EMA 20 cruzou abaixo da EMA 50).");
      }
      if (Math.abs(currDiff) < Math.abs(prevDiff)) reasons.push("EMAs se aproximando (poss\xEDvel perda de for\xE7a / transi\xE7\xE3o).");
      else if (Math.abs(currDiff) > Math.abs(prevDiff)) reasons.push("EMAs se afastando (tend\xEAncia ganhando for\xE7a).");
    }
  }
  if (ema9 !== null && ema20 !== null) {
    if (ema9 > ema20) {
      bullPoints += 0.6;
      reasons.push("EMA 9 acima da EMA 20 (impulso comprador de curto prazo).");
    } else if (ema9 < ema20) {
      bearPoints += 0.6;
      reasons.push("EMA 9 abaixo da EMA 20 (impulso vendedor de curto prazo).");
    }
  }
  if (price !== null && ema9 !== null) {
    if (price > ema9) {
      bullPoints += 0.3;
      reasons.push("Pre\xE7o acima da EMA 9 (suporte din\xE2mico curto).");
    } else if (price < ema9) {
      bearPoints += 0.3;
      reasons.push("Pre\xE7o abaixo da EMA 9 (press\xE3o vendedora curta).");
    }
  }
  if (slope9 !== null) {
    if (slope9 > 7e-4) {
      bullPoints += 0.4;
      reasons.push("Inclina\xE7\xE3o da EMA 9 positiva (acelera\xE7\xE3o curta).");
    } else if (slope9 < -7e-4) {
      bearPoints += 0.4;
      reasons.push("Inclina\xE7\xE3o da EMA 9 negativa (acelera\xE7\xE3o curta para baixo).");
    }
  }
  if (slope20 !== null) {
    if (slope20 > 5e-4) {
      bullPoints += 1;
      reasons.push("Inclina\xE7\xE3o da EMA 20 positiva.");
    } else if (slope20 < -5e-4) {
      bearPoints += 1;
      reasons.push("Inclina\xE7\xE3o da EMA 20 negativa.");
    } else reasons.push("EMA 20 sem inclina\xE7\xE3o relevante (lateraliza\xE7\xE3o).");
  }
  if (slope50 !== null) {
    if (slope50 > 3e-4) {
      bullPoints += 0.5;
      reasons.push("Inclina\xE7\xE3o da EMA 50 positiva.");
    } else if (slope50 < -3e-4) {
      bearPoints += 0.5;
      reasons.push("Inclina\xE7\xE3o da EMA 50 negativa.");
    }
  }
  if (linSlope !== null) {
    if (linSlope > 8e-4) {
      bullPoints += 0.5;
      reasons.push("Regress\xE3o linear dos fechamentos aponta para cima.");
    } else if (linSlope < -8e-4) {
      bearPoints += 0.5;
      reasons.push("Regress\xE3o linear dos fechamentos aponta para baixo.");
    }
  }
  if (price !== null && pricePrev !== null && ema20 !== null && ema50 !== null) {
    if (ema20 > ema50 && price < ema20 && price > ema50) reasons.push("Poss\xEDvel pullback de alta (pre\xE7o entre EMA 20 e EMA 50 em tend\xEAncia de alta).");
    if (ema20 < ema50 && price > ema20 && price < ema50) reasons.push("Poss\xEDvel pullback de baixa (pre\xE7o entre EMA 20 e EMA 50 em tend\xEAncia de baixa).");
  }
  const total = bullPoints + bearPoints;
  const diff = Math.abs(bullPoints - bearPoints);
  let direction = "WAIT";
  let trendLabel = "Lateral/indefinida";
  if (total === 0 || diff < 0.8) {
    direction = "WAIT";
    trendLabel = "Lateral / sem dire\xE7\xE3o definida";
    reasons.push("Sem vantagem direcional clara entre compradores e vendedores.");
  } else if (bullPoints > bearPoints) {
    direction = "CALL";
    trendLabel = diff >= 2.5 ? "Tend\xEAncia de alta forte" : "Tend\xEAncia de alta enfraquecendo/moderada";
  } else {
    direction = "PUT";
    trendLabel = diff >= 2.5 ? "Tend\xEAncia de baixa forte" : "Tend\xEAncia de baixa enfraquecendo/moderada";
  }
  if (visual) {
    const ema20Line = visual.indicators.find((i) => i.indicator === "EMA20");
    const ema50Line = visual.indicators.find((i) => i.indicator === "EMA50");
    const ema100Line = visual.indicators.find((i) => i.indicator === "EMA100");
    const ema200Line = visual.indicators.find((i) => i.indicator === "EMA200");
    const visualEmas = [ema20Line, ema50Line, ema100Line, ema200Line].filter((l) => l && l.status !== "NAO_IDENTIFICADO");
    if (visualEmas.length > 0) {
      evidences.push({ label: "EMAs reconhecidas visualmente", value: visualEmas.map((l) => `${l.name} (${l.status})`).join(", ") });
      reasons.push(`Reconhecimento visual de EMAs: ${visualEmas.map((l) => l.name).join(", ")}.`);
    } else {
      missing.push("Nenhuma EMA identificada visualmente por cor/posi\xE7\xE3o (an\xE1lise usa EMAs calculadas pelos candles extra\xEDdos).");
    }
    const va = visual.emaAlignment;
    if (va.ema20AboveEma50 !== null) {
      if (va.ema20AboveEma50) {
        bullPoints += 0.6;
        reasons.push("Visual: EMA 20 acima da EMA 50.");
      } else {
        bearPoints += 0.6;
        reasons.push("Visual: EMA 20 abaixo da EMA 50.");
      }
      evidences.push({ label: "Visual EMA20 vs EMA50", value: va.ema20AboveEma50 ? "EMA 20 acima" : "EMA 20 abaixo" });
    }
    if (va.ema50AboveEma100 !== null) {
      if (va.ema50AboveEma100) {
        bullPoints += 0.3;
        reasons.push("Visual: EMA 50 acima da EMA 100.");
      } else {
        bearPoints += 0.3;
        reasons.push("Visual: EMA 50 abaixo da EMA 100.");
      }
      evidences.push({ label: "Visual EMA50 vs EMA100", value: va.ema50AboveEma100 ? "EMA 50 acima" : "EMA 50 abaixo" });
    }
    if (va.priceAboveEma20 !== null) {
      if (va.priceAboveEma20) {
        bullPoints += 0.4;
        reasons.push("Visual: pre\xE7o acima da EMA 20.");
      } else {
        bearPoints += 0.4;
        reasons.push("Visual: pre\xE7o abaixo da EMA 20.");
      }
    }
    if (va.priceAboveEma50 !== null) {
      if (va.priceAboveEma50) {
        bullPoints += 0.3;
        reasons.push("Visual: pre\xE7o acima da EMA 50.");
      } else {
        bearPoints += 0.3;
        reasons.push("Visual: pre\xE7o abaixo da EMA 50.");
      }
    }
    if (va.ema20Slope === "up") {
      bullPoints += 0.3;
      reasons.push("Visual: inclina\xE7\xE3o da EMA 20 para cima.");
    }
    if (va.ema20Slope === "down") {
      bearPoints += 0.3;
      reasons.push("Visual: inclina\xE7\xE3o da EMA 20 para baixo.");
    }
    if (va.ema50Slope === "up") {
      bullPoints += 0.2;
      reasons.push("Visual: inclina\xE7\xE3o da EMA 50 para cima.");
    }
    if (va.ema50Slope === "down") {
      bearPoints += 0.2;
      reasons.push("Visual: inclina\xE7\xE3o da EMA 50 para baixo.");
    }
    if (va.cross20_50 === "bullish") {
      bullPoints += 0.8;
      reasons.push("Visual: cruzamento bullish EMA 20 x EMA 50.");
    }
    if (va.cross20_50 === "bearish") {
      bearPoints += 0.8;
      reasons.push("Visual: cruzamento bearish EMA 20 x EMA 50.");
    }
    if (va.cross50_100 === "bullish") {
      bullPoints += 0.5;
      reasons.push("Visual: cruzamento bullish EMA 50 x EMA 100.");
    }
    if (va.cross50_100 === "bearish") {
      bearPoints += 0.5;
      reasons.push("Visual: cruzamento bearish EMA 50 x EMA 100.");
    }
    if (va.separation) evidences.push({ label: "Separa\xE7\xE3o visual das EMAs", value: va.separation === "wide" ? "Ampla" : va.separation === "moderate" ? "Moderada" : "Apertada" });
    if (va.cross20_50 && va.cross20_50 !== "none") evidences.push({ label: "Cruzamento EMA20/50 (visual)", value: va.cross20_50 === "bullish" ? "Bullish" : "Bearish" });
    if (va.cross50_100 && va.cross50_100 !== "none") evidences.push({ label: "Cruzamento EMA50/100 (visual)", value: va.cross50_100 === "bullish" ? "Bullish" : "Bearish" });
  }
  const dataQuality = clamp(Math.round((candles.length >= 60 ? 100 : candles.length >= 50 ? 85 : candles.length >= 20 ? 60 : 30) - missing.length * 10), 0, 100);
  const technicalConfidence = clamp(Math.round(45 + diff * 12 + (dataQuality - 50) * 0.2), 0, 95);
  const diff2 = Math.abs(bullPoints - bearPoints);
  let direction2 = "WAIT";
  let trendLabel2 = "Lateral / sem dire\xE7\xE3o definida";
  if (bullPoints + bearPoints === 0 || diff2 < 0.8) {
    direction2 = "WAIT";
    trendLabel2 = "Lateral / sem dire\xE7\xE3o definida";
  } else if (bullPoints > bearPoints) {
    direction2 = "CALL";
    trendLabel2 = diff2 >= 2.5 ? "Tend\xEAncia de alta forte" : "Tend\xEAncia de alta enfraquecendo/moderada";
  } else {
    direction2 = "PUT";
    trendLabel2 = diff2 >= 2.5 ? "Tend\xEAncia de baixa forte" : "Tend\xEAncia de baixa enfraquecendo/moderada";
  }
  evidences.push({ label: "Leitura de tend\xEAncia", value: trendLabel2 });
  evidences.push({ label: "Pontos alta/baixa", value: `${bullPoints.toFixed(1)} / ${bearPoints.toFixed(1)}` });
  return {
    closes,
    ema20Series,
    ema50Series,
    ema100Series,
    result: {
      id: "trend",
      name: "IA 02 \u2014 Tend\xEAncia",
      role: "EMAs (9/20/50/100), inclina\xE7\xE3o, cruzamentos e contexto direcional",
      status: ema20 === null || ema50 === null ? "blocked" : "ok",
      direction: direction2,
      technicalConfidence: clamp(Math.round(45 + diff2 * 12 + (dataQuality - 50) * 0.2), 0, 95),
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { trendLabel: trendLabel2, bullPoints, bearPoints, ema9, ema20, ema50, ema100, slope9, slope20, slope50, visualEmas: visual?.emaAlignment ?? null }
    }
  };
}

// src/lib/engine/momentum.ts
function findSwingLows(values, lookback = 30) {
  const start = Math.max(1, values.length - lookback);
  const idx = [];
  for (let i = start; i < values.length - 1; i++) {
    if (values[i] < values[i - 1] && values[i] < values[i + 1]) idx.push(i);
  }
  return idx;
}
function findSwingHighs(values, lookback = 30) {
  const start = Math.max(1, values.length - lookback);
  const idx = [];
  for (let i = start; i < values.length - 1; i++) {
    if (values[i] > values[i - 1] && values[i] > values[i + 1]) idx.push(i);
  }
  return idx;
}
function analyzeMomentum(candles, visual) {
  const closes = candles.map((c) => c.close);
  const rsi14Series = rsi(closes, 14);
  const rsi7Series = rsi(closes, 7);
  const rsi14 = lastValue(rsi14Series);
  const rsi7 = lastValue(rsi7Series);
  const rsi14Prev = prevValue(rsi14Series, 1);
  const rsi7Prev = prevValue(rsi7Series, 1);
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (rsi14 === null) missing.push("RSI 14 indispon\xEDvel (poucos candles).");
  if (rsi7 === null) missing.push("RSI 7 indispon\xEDvel (poucos candles).");
  if (rsi14 !== null) evidences.push({ label: "RSI 14", value: formatNum(rsi14, 2) });
  if (rsi7 !== null) evidences.push({ label: "RSI 7 (r\xE1pido)", value: formatNum(rsi7, 2) });
  let bullPoints = 0;
  let bearPoints = 0;
  if (rsi14 !== null) {
    if (rsi14 < 30) {
      reasons.push("RSI 14 em sobrevenda (< 30).");
      evidences.push({ label: "Zona RSI 14", value: "Sobrevenda" });
    } else if (rsi14 > 70) {
      reasons.push("RSI 14 em sobrecompra (> 70).");
      evidences.push({ label: "Zona RSI 14", value: "Sobrecompra" });
    } else {
      evidences.push({ label: "Zona RSI 14", value: "Neutra" });
    }
    if (rsi14Prev !== null) {
      const delta = rsi14 - rsi14Prev;
      if (delta > 0.5) {
        bullPoints += 1;
        reasons.push("RSI 14 subindo (momentum comprador aumentando).");
      } else if (delta < -0.5) {
        bearPoints += 1;
        reasons.push("RSI 14 caindo (momentum vendedor aumentando).");
      } else reasons.push("RSI 14 praticamente est\xE1vel.");
      if (rsi14Prev < 30 && rsi14 >= 30) {
        bullPoints += 1.5;
        reasons.push("RSI 14 saindo da sobrevenda (poss\xEDvel recupera\xE7\xE3o).");
      }
      if (rsi14Prev > 70 && rsi14 <= 70) {
        bearPoints += 1.5;
        reasons.push("RSI 14 saindo da sobrecompra (poss\xEDvel perda de for\xE7a compradora).");
      }
      if (rsi14Prev <= 35 && rsi14 > rsi14Prev && rsi14 < 50) {
        bullPoints += 0.5;
        reasons.push("RSI 14 recovering from low zone.");
      }
      if (rsi14Prev >= 65 && rsi14 < rsi14Prev && rsi14 > 50) {
        bearPoints += 0.5;
        reasons.push("RSI 14 recuando a partir de zona alta.");
      }
    }
  }
  if (rsi7 !== null && rsi7Prev !== null) {
    const delta7 = rsi7 - rsi7Prev;
    if (delta7 > 0.5) {
      bullPoints += 0.5;
      reasons.push("RSI 7 (r\xE1pido) confirma acelera\xE7\xE3o para cima.");
    } else if (delta7 < -0.5) {
      bearPoints += 0.5;
      reasons.push("RSI 7 (r\xE1pido) confirma acelera\xE7\xE3o para baixo.");
    }
  }
  let bullishDivergence = false;
  let bearishDivergence = false;
  const lookback = 35;
  const closesSliceStart = Math.max(0, closes.length - lookback);
  const closesSlice = closes.slice(closesSliceStart);
  const rsiSlice = rsi14Series.slice(closesSliceStart).map((v) => v ?? 50);
  if (closesSlice.length >= 10) {
    const lows = findSwingLows(closesSlice, lookback);
    const highs = findSwingHighs(closesSlice, lookback);
    if (lows.length >= 2) {
      const a = lows[lows.length - 2];
      const b = lows[lows.length - 1];
      if (closesSlice[b] < closesSlice[a] && rsiSlice[b] > rsiSlice[a] + 1) {
        bullishDivergence = true;
        bullPoints += 2;
        reasons.push("Poss\xEDvel diverg\xEAncia de alta: pre\xE7o fez fundo mais baixo enquanto RSI fez fundo mais alto.");
      }
    }
    if (highs.length >= 2) {
      const a = highs[highs.length - 2];
      const b = highs[highs.length - 1];
      if (closesSlice[b] > closesSlice[a] && rsiSlice[b] < rsiSlice[a] - 1) {
        bearishDivergence = true;
        bearPoints += 2;
        reasons.push("Poss\xEDvel diverg\xEAncia de baixa: pre\xE7o fez topo mais alto enquanto RSI fez topo mais baixo.");
      }
    }
  }
  evidences.push({ label: "Diverg\xEAncia de alta", value: bullishDivergence ? "Detectada (heur\xEDstica)" : "N\xE3o detectada" });
  evidences.push({ label: "Diverg\xEAncia de baixa", value: bearishDivergence ? "Detectada (heur\xEDstica)" : "N\xE3o detectada" });
  if (visual) {
    const rv = visual.rsiVisual;
    const rsiLine = visual.indicators.find((i) => i.indicator === "RSI");
    const obLine = visual.indicators.find((i) => i.indicator === "RSI_OB");
    const osLine = visual.indicators.find((i) => i.indicator === "RSI_OS");
    if (rsiLine?.status !== "NAO_IDENTIFICADO") {
      evidences.push({ label: "RSI visual (linha)", value: `${rsiLine?.status ?? "N/D"}${rsiLine?.detectedColor ? ` (${rsiLine.detectedColor})` : ""}` });
    } else {
      missing.push("Linha RSI n\xE3o identificada visualmente no painel (usando RSI calculado pelos candles extra\xEDdos quando dispon\xEDvel).");
    }
    if (obLine && obLine.status !== "NAO_IDENTIFICADO") evidences.push({ label: "Linha sobrecompra (70) visual", value: obLine.status });
    if (osLine && osLine.status !== "NAO_IDENTIFICADO") evidences.push({ label: "Linha sobrevenda (30) visual", value: osLine.status });
    if (rv.rsiLineDetected) {
      const posMap = { above_70: "Acima de 70 (sobrecompra)", near_70: "Pr\xF3ximo de 70", between: "Entre 30 e 70", near_30: "Pr\xF3ximo de 30", below_30: "Abaixo de 30 (sobrevenda)", unknown: "Indeterminada" };
      evidences.push({ label: "Posi\xE7\xE3o visual do RSI", value: posMap[rv.position] ?? rv.position });
      evidences.push({ label: "Dire\xE7\xE3o visual do RSI", value: rv.direction === "up" ? "Subindo" : rv.direction === "down" ? "Caindo" : rv.direction === "flat" ? "Est\xE1vel" : "Indeterminada" });
      reasons.push(`RSI visual: posi\xE7\xE3o ${posMap[rv.position] ?? rv.position}, dire\xE7\xE3o ${rv.direction}.`);
      if (rv.direction === "up") {
        bullPoints += 0.4;
        reasons.push("RSI visual subindo (confirma\xE7\xE3o visual de momentum).");
      }
      if (rv.direction === "down") {
        bearPoints += 0.4;
        reasons.push("RSI visual caindo (confirma\xE7\xE3o visual de momentum).");
      }
      if (rv.leavingOversold) {
        bullPoints += 0.8;
        reasons.push("RSI visual saindo de regi\xE3o de sobrevenda/30.");
      }
      if (rv.leavingOverbought) {
        bearPoints += 0.8;
        reasons.push("RSI visual saindo de regi\xE3o de sobrecompra/70.");
      }
      if (rv.position === "below_30" && rv.direction !== "up") reasons.push("RSI visual em sobrevenda, mas sem confirma\xE7\xE3o visual de recupera\xE7\xE3o (n\xE3o antecipar CALL).");
      if (rv.position === "above_70" && rv.direction !== "down") reasons.push("RSI visual em sobrecompra, mas sem confirma\xE7\xE3o visual de perda de for\xE7a (n\xE3o antecipar PUT).");
    }
  }
  const diff = Math.abs(bullPoints - bearPoints);
  let direction = "WAIT";
  if (rsi14 === null && !visual?.rsiVisual.rsiLineDetected) {
    direction = "WAIT";
  } else if (diff < 0.8) {
    direction = "WAIT";
    reasons.push("Momentum sem confirma\xE7\xE3o direcional suficiente.");
  } else if (bullPoints > bearPoints) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  if (rsi14 !== null && rsi14 < 30 && direction === "PUT") {
    reasons.push("RSI est\xE1 em sobrevenda, mas a dire\xE7\xE3o do momentum ainda n\xE3o confirmou revers\xE3o para CALL; sinal n\xE3o deve ser antecipado.");
  }
  if (rsi14 !== null && rsi14 > 70 && direction === "CALL") {
    reasons.push("RSI est\xE1 em sobrecompra, mas a dire\xE7\xE3o do momentum ainda n\xE3o confirmou revers\xE3o para PUT; sinal n\xE3o deve ser antecipado.");
  }
  const dataQuality = clamp(Math.round((candles.length >= 30 ? 95 : candles.length >= 20 ? 70 : 35) - missing.length * 15), 0, 100);
  const technicalConfidence = clamp(Math.round(45 + diff * 11 + (dataQuality - 50) * 0.15), 0, 92);
  return {
    rsi14Series,
    rsi7Series,
    result: {
      id: "momentum",
      name: "IA 03 \u2014 Momentum (RSI)",
      role: "RSI 14/7, sobrecompra/sobrevenda, diverg\xEAncias e dire\xE7\xE3o do momentum",
      status: rsi14 === null && !visual?.rsiVisual.rsiLineDetected ? "blocked" : "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { rsi14, rsi7, rsi14Prev, bullishDivergence, bearishDivergence, bullPoints, bearPoints, rsiVisual: visual?.rsiVisual ?? null }
    }
  };
}

// src/lib/engine/bollinger.ts
function analyzeBollinger(candles, visual) {
  const closes = candles.map((c) => c.close);
  const series = bollingerBands(closes, 20, 2);
  const altSeries = bollingerBands(closes, 20, 2.5);
  const last = series[series.length - 1] ?? null;
  const prev = series[series.length - 2] ?? null;
  const lastAlt = altSeries[altSeries.length - 1] ?? null;
  const candle = candles[candles.length - 1];
  const prevCandle = candles[candles.length - 2];
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (!last || !candle) {
    missing.push("Bandas de Bollinger indispon\xEDveis (poucos candles).");
    return {
      series,
      result: {
        id: "bollinger",
        name: "IA 04 \u2014 Bollinger Bands",
        role: "Volatilidade, toque/rejei\xE7\xE3o nas bandas, squeeze e expans\xE3o",
        status: "blocked",
        direction: "WAIT",
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing,
        justification: "Bandas de Bollinger n\xE3o puderam ser calculadas com seguran\xE7a."
      }
    };
  }
  evidences.push({ label: "Banda superior (20,2)", value: formatNum(last.upper, 4) });
  evidences.push({ label: "Banda m\xE9dia (20)", value: formatNum(last.middle, 4) });
  evidences.push({ label: "Banda inferior (20,2)", value: formatNum(last.lower, 4) });
  evidences.push({ label: "%B", value: formatNum(last.percentB, 3) });
  evidences.push({ label: "Bandwidth", value: formatNum(last.bandwidth, 4) });
  if (lastAlt) {
    evidences.push({ label: "Bandas alt. (20,2.5)", value: `${formatNum(lastAlt.lower, 4)} / ${formatNum(lastAlt.upper, 4)}` });
  }
  const close = candle.close;
  const high = candle.high;
  const low = candle.low;
  const range = Math.max(candle.range, 1e-4);
  const touchedUpper = high >= last.upper;
  const touchedLower = low <= last.lower;
  const closedAboveUpper = close > last.upper;
  const closedBelowLower = close < last.lower;
  const closedInside = close <= last.upper && close >= last.lower;
  const prevTouchedUpper = prevCandle && prev ? prevCandle.high >= prev.upper : false;
  const prevTouchedLower = prevCandle && prev ? prevCandle.low <= prev.lower : false;
  const prevClosedOutsideUpper = prevCandle && prev ? prevCandle.close > prev.upper : false;
  const prevClosedOutsideLower = prevCandle && prev ? prevCandle.close < prev.lower : false;
  let bullPoints = 0;
  let bearPoints = 0;
  const recentBandwidths = series.slice(-10).map((v) => v?.bandwidth).filter((v) => typeof v === "number");
  const avgBandwidth = recentBandwidths.length ? recentBandwidths.reduce((a, b) => a + b, 0) / recentBandwidths.length : last.bandwidth;
  const squeeze = last.bandwidth < avgBandwidth * 0.75;
  const expansion = last.bandwidth > avgBandwidth * 1.25;
  if (squeeze) reasons.push("Bandas contra\xEDdas (squeeze): volatilidade comprimida, poss\xEDvel movimento forte pode ocorrer.");
  if (expansion) reasons.push("Bandas expandidas: volatilidade elevada; rompimentos podem ser continua\xE7\xE3o, n\xE3o revers\xE3o autom\xE1tica.");
  if (!squeeze && !expansion) reasons.push("Volatilidade das bandas em faixa intermedi\xE1ria.");
  const upperRejection = touchedUpper && close < last.upper && high - Math.max(candle.open, candle.close) > range * 0.25;
  const lowerRejection = touchedLower && close > last.lower && Math.min(candle.open, candle.close) - low > range * 0.25;
  if (touchedUpper) reasons.push("Pre\xE7o tocou/rompeu a banda superior.");
  if (touchedLower) reasons.push("Pre\xE7o tocou/rompeu a banda inferior.");
  if (upperRejection) {
    bearPoints += 1.5;
    reasons.push("Rejei\xE7\xE3o na banda superior: candle tocou a regi\xE3o superior e mostrou rejei\xE7\xE3o (sombra superior relevante / fechamento para dentro).");
  }
  if (lowerRejection) {
    bullPoints += 1.5;
    reasons.push("Rejei\xE7\xE3o na banda inferior: candle tocou a regi\xE3o inferior e mostrou rejei\xE7\xE3o (sombra inferior relevante / fechamento para dentro).");
  }
  if (prevClosedOutsideUpper && closedInside && close < (prevCandle?.close ?? close)) {
    bearPoints += 1.2;
    reasons.push("Pre\xE7o retornou para dentro da banda superior ap\xF3s fechar fora (poss\xEDvel exaust\xE3o de alta).");
  }
  if (prevClosedOutsideLower && closedInside && close > (prevCandle?.close ?? close)) {
    bullPoints += 1.2;
    reasons.push("Pre\xE7o retornou para dentro da banda inferior ap\xF3s fechar fora (poss\xEDvel exaust\xE3o de baixa).");
  }
  const strongBullBody = candle.color === "green" && candle.body > range * 0.55;
  const strongBearBody = candle.color === "red" && candle.body > range * 0.55;
  if (touchedUpper && strongBullBody && close >= last.upper * 0.999) {
    bullPoints += 0.5;
    reasons.push("Toque na banda superior com candle forte de alta pode indicar continua\xE7\xE3o (walking the band), n\xE3o revers\xE3o autom\xE1tica.");
  }
  if (touchedLower && strongBearBody && close <= last.lower * 1.001) {
    bearPoints += 0.5;
    reasons.push("Toque na banda inferior com candle forte de baixa pode indicar continua\xE7\xE3o, n\xE3o revers\xE3o autom\xE1tica.");
  }
  if (close > last.middle) {
    reasons.push("Pre\xE7o acima da banda m\xE9dia (vi\xE9s comprador no contexto das bandas).");
  } else if (close < last.middle) {
    reasons.push("Pre\xE7o abaixo da banda m\xE9dia (vi\xE9s vendedor no contexto das bandas).");
  }
  if (prevTouchedUpper && !touchedUpper && close < last.middle) {
    bearPoints += 0.3;
    reasons.push("Pre\xE7o se afastou da banda superior em dire\xE7\xE3o \xE0 m\xE9dia.");
  }
  if (prevTouchedLower && !touchedLower && close > last.middle) {
    bullPoints += 0.3;
    reasons.push("Pre\xE7o se afastou da banda inferior em dire\xE7\xE3o \xE0 m\xE9dia.");
  }
  if (visual) {
    const vb = visual.bollingerVisual;
    const upperLine = visual.indicators.find((i) => i.indicator === "BB_UPPER");
    const middleLine = visual.indicators.find((i) => i.indicator === "BB_MIDDLE");
    const lowerLine = visual.indicators.find((i) => i.indicator === "BB_LOWER");
    const bbVisualCount = [upperLine, middleLine, lowerLine].filter((l) => l && l.status !== "NAO_IDENTIFICADO").length;
    if (bbVisualCount > 0) {
      evidences.push({ label: "BB reconhecidas visualmente", value: [upperLine, middleLine, lowerLine].filter((l) => l && l.status !== "NAO_IDENTIFICADO").map((l) => `${l.name} (${l.status})`).join(", ") });
      reasons.push(`Reconhecimento visual de Bollinger: ${bbVisualCount}/3 linhas identificadas.`);
    } else {
      missing.push("Bandas de Bollinger n\xE3o identificadas visualmente por cor/posi\xE7\xE3o (usando BB calculada pelos candles extra\xEDdos).");
    }
    if (vb.rejectionLower) {
      bullPoints += 0.8;
      reasons.push("Visual: rejei\xE7\xE3o na banda inferior (pre\xE7o tocou/regi\xE3o inferior e fechou para dentro).");
    }
    if (vb.rejectionUpper) {
      bearPoints += 0.8;
      reasons.push("Visual: rejei\xE7\xE3o na banda superior (pre\xE7o tocou/regi\xE3o superior e fechou para dentro).");
    }
    if (vb.priceOutsideLower && !vb.rejectionLower) {
      reasons.push("Visual: pre\xE7o fora/abaixo da banda inferior (pode ser continua\xE7\xE3o ou exaust\xE3o; precisa confirma\xE7\xE3o).");
    }
    if (vb.priceOutsideUpper && !vb.rejectionUpper) {
      reasons.push("Visual: pre\xE7o fora/acima da banda superior (pode ser continua\xE7\xE3o ou exaust\xE3o; precisa confirma\xE7\xE3o).");
    }
    if (vb.walkingLower) {
      bearPoints += 0.2;
      reasons.push("Visual: pre\xE7o caminhando junto \xE0 banda inferior (continua\xE7\xE3o baixista poss\xEDvel).");
    }
    if (vb.walkingUpper) {
      bullPoints += 0.2;
      reasons.push("Visual: pre\xE7o caminhando junto \xE0 banda superior (continua\xE7\xE3o altista poss\xEDvel).");
    }
    if (vb.squeeze === true) {
      reasons.push("Visual: poss\xEDvel squeeze/contra\xE7\xE3o das bandas.");
    }
    if (vb.expansion === true) {
      reasons.push("Visual: poss\xEDvel expans\xE3o das bandas.");
    }
    if (vb.priceNearUpper) evidences.push({ label: "Visual: pre\xE7o perto banda superior", value: "Sim" });
    if (vb.priceNearLower) evidences.push({ label: "Visual: pre\xE7o perto banda inferior", value: "Sim" });
  }
  const diff = Math.abs(bullPoints - bearPoints);
  let direction = "WAIT";
  if (diff < 0.8) {
    direction = "WAIT";
    reasons.push("Sem sinal de revers\xE3o/continua\xE7\xE3o suficientemente claro pelas bandas.");
  } else if (bullPoints > bearPoints) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  if ((touchedUpper || touchedLower) && diff < 1.2) {
    reasons.push("Toque na banda sozinho n\xE3o \xE9 gatilho; \xE9 necess\xE1ria confirma\xE7\xE3o adicional (rejei\xE7\xE3o/retorno/estrutura).");
  }
  const dataQuality = clamp(Math.round(candles.length >= 30 ? 95 : candles.length >= 20 ? 75 : 35), 0, 100);
  const technicalConfidence = clamp(Math.round(44 + diff * 12 + (dataQuality - 50) * 0.15), 0, 92);
  evidences.push({ label: "Toque banda superior", value: touchedUpper ? "Sim" : "N\xE3o" });
  evidences.push({ label: "Toque banda inferior", value: touchedLower ? "Sim" : "N\xE3o" });
  evidences.push({ label: "Squeeze", value: squeeze ? "Sim" : "N\xE3o" });
  evidences.push({ label: "Expans\xE3o", value: expansion ? "Sim" : "N\xE3o" });
  return {
    series,
    result: {
      id: "bollinger",
      name: "IA 04 \u2014 Bollinger Bands",
      role: "Volatilidade, rejei\xE7\xE3o nas bandas e contexto de continua\xE7\xE3o/revers\xE3o",
      status: "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { upper: last.upper, middle: last.middle, lower: last.lower, percentB: last.percentB, bandwidth: last.bandwidth, touchedUpper, touchedLower, upperRejection, lowerRejection, squeeze, expansion, visual: visual?.bollingerVisual ?? null }
    }
  };
}

// src/lib/engine/priceAction.ts
function isDoji(c) {
  return c.range > 0 && c.body / c.range <= 0.12;
}
function isHammer(c) {
  if (c.range <= 0) return false;
  return c.lowerWick >= c.body * 2 && c.upperWick <= c.body * 0.8 && c.body / c.range >= 0.08 && c.body / c.range <= 0.45;
}
function isInvertedHammer(c) {
  if (c.range <= 0) return false;
  return c.upperWick >= c.body * 2 && c.lowerWick <= c.body * 0.8 && c.body / c.range >= 0.08 && c.body / c.range <= 0.45;
}
function isShootingStar(c) {
  if (c.range <= 0) return false;
  return c.upperWick >= c.body * 2.2 && c.lowerWick <= c.body * 0.6 && c.close < c.open + c.range * 0.35;
}
function isBullishEngulfing(prev, curr) {
  return prev.color === "red" && curr.color === "green" && curr.open <= prev.close && curr.close >= prev.open && curr.body > prev.body * 1.05;
}
function isBearishEngulfing(prev, curr) {
  return prev.color === "green" && curr.color === "red" && curr.open >= prev.close && curr.close <= prev.open && curr.body > prev.body * 1.05;
}
function isPinBarBull(c) {
  if (c.range <= 0) return false;
  return c.lowerWick >= c.range * 0.6 && c.body <= c.range * 0.35 && c.upperWick <= c.range * 0.25;
}
function isPinBarBear(c) {
  if (c.range <= 0) return false;
  return c.upperWick >= c.range * 0.6 && c.body <= c.range * 0.35 && c.lowerWick <= c.range * 0.25;
}
function isInsideBar(prev, curr) {
  return curr.high <= prev.high && curr.low >= prev.low;
}
function isOutsideBar(prev, curr) {
  return curr.high >= prev.high && curr.low <= prev.low && curr.range > prev.range * 1.05;
}
function isStrongBull(c) {
  return c.color === "green" && c.range > 0 && c.body / c.range >= 0.65 && c.upperWick / c.range <= 0.2;
}
function isStrongBear(c) {
  return c.color === "red" && c.range > 0 && c.body / c.range >= 0.65 && c.lowerWick / c.range <= 0.2;
}
function isMarubozuBull(c) {
  return c.color === "green" && c.range > 0 && c.body / c.range >= 0.82 && c.upperWick / c.range <= 0.1 && c.lowerWick / c.range <= 0.1;
}
function isMarubozuBear(c) {
  return c.color === "red" && c.range > 0 && c.body / c.range >= 0.82 && c.upperWick / c.range <= 0.1 && c.lowerWick / c.range <= 0.1;
}
function recentRange(candles, n) {
  const slice = candles.slice(-n);
  if (slice.length < 3) return null;
  return { high: Math.max(...slice.map((c) => c.high)), low: Math.min(...slice.map((c) => c.low)) };
}
function analyzePriceAction(candles, visual) {
  const evidences = [];
  const missing = [];
  const patterns = [];
  if (candles.length < 3) {
    return {
      id: "priceAction",
      name: "IA 05 \u2014 Price Action",
      role: "Leitura de candles, rejei\xE7\xF5es e padr\xF5es geom\xE9tricos",
      status: "blocked",
      direction: "WAIT",
      technicalConfidence: 0,
      dataQuality: 10,
      evidences,
      missing: ["Poucos candles para an\xE1lise de price action."],
      justification: "Candles insuficientes para identificar padr\xF5es com seguran\xE7a."
    };
  }
  const curr = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const beforePrev = candles[candles.length - 3];
  const context = candles.slice(-8, -1);
  const local = recentRange(candles.slice(-20, -1), 10);
  const recentDown = context.length >= 3 && context[context.length - 1].close < context[0].close;
  const recentUp = context.length >= 3 && context[context.length - 1].close > context[0].close;
  if (isDoji(curr)) {
    patterns.push({
      name: "Doji",
      direction: "WAIT",
      confidence: 55,
      confirmed: true,
      detail: "Corpo muito pequeno em rela\xE7\xE3o ao range (indecis\xE3o). N\xE3o \xE9 gatilho direcional sozinho."
    });
  }
  if (isHammer(curr)) {
    const confirmed = recentDown || curr.lowerWick > curr.range * 0.55;
    patterns.push({
      name: "Martelo",
      direction: "CALL",
      confidence: confirmed ? 72 : 58,
      confirmed,
      detail: `Sombra inferior longa (${formatNum(curr.lowerWick / Math.max(curr.body, 1e-4), 2)}x corpo) com pequena sombra superior.${confirmed ? " Contexto de queda/rejei\xE7\xE3o presente." : " Contexto de confirma\xE7\xE3o limitado."}`
    });
  }
  if (isInvertedHammer(curr)) {
    patterns.push({
      name: "Martelo invertido",
      direction: "CALL",
      confidence: recentDown ? 60 : 50,
      confirmed: recentDown,
      detail: `Sombra superior longa com corpo pequeno pr\xF3ximo \xE0 m\xEDnima.${recentDown ? " Pode sinalizar rejei\xE7\xE3o de baixa ap\xF3s queda, mas precisa confirma\xE7\xE3o no pr\xF3ximo candle." : " Sem contexto de queda claro; forma\xE7\xE3o incompleta."}`
    });
  }
  if (isShootingStar(curr)) {
    const confirmed = recentUp;
    patterns.push({
      name: "Estrela cadente",
      direction: "PUT",
      confidence: confirmed ? 72 : 58,
      confirmed,
      detail: `Sombra superior longa (${formatNum(curr.upperWick / Math.max(curr.body, 1e-4), 2)}x corpo) com fechamento pr\xF3ximo \xE0 m\xEDnima.${confirmed ? " Contexto de alta/rejei\xE7\xE3o presente." : " Contexto de confirma\xE7\xE3o limitado."}`
    });
  }
  if (isBullishEngulfing(prev, curr)) {
    patterns.push({
      name: "Engolfo de alta",
      direction: "CALL",
      confidence: 78,
      confirmed: true,
      detail: "Candle verde atual engolfa o corpo do candle vermelho anterior."
    });
  }
  if (isBearishEngulfing(prev, curr)) {
    patterns.push({
      name: "Engolfo de baixa",
      direction: "PUT",
      confidence: 78,
      confirmed: true,
      detail: "Candle vermelho atual engolfa o corpo do candle verde anterior."
    });
  }
  if (isPinBarBull(curr)) {
    patterns.push({
      name: "Pin Bar comprador",
      direction: "CALL",
      confidence: recentDown ? 75 : 62,
      confirmed: recentDown,
      detail: "Longa rejei\xE7\xE3o inferior com corpo pequeno na parte superior do candle."
    });
  }
  if (isPinBarBear(curr)) {
    patterns.push({
      name: "Pin Bar vendedor",
      direction: "PUT",
      confidence: recentUp ? 75 : 62,
      confirmed: recentUp,
      detail: "Longa rejei\xE7\xE3o superior com corpo pequeno na parte inferior do candle."
    });
  }
  if (isInsideBar(prev, curr)) {
    patterns.push({
      name: "Inside Bar",
      direction: "WAIT",
      confidence: 55,
      confirmed: true,
      detail: "Candle atual contido no range do anterior (compress\xE3o/indecis\xE3o). Aguardar rompimento confirmado."
    });
  }
  if (isOutsideBar(prev, curr)) {
    const dir = curr.color === "green" ? "CALL" : curr.color === "red" ? "PUT" : "WAIT";
    patterns.push({
      name: "Outside Bar",
      direction: dir,
      confidence: 60,
      confirmed: curr.body > prev.body,
      detail: "Candle atual rompeu m\xE1ximas e m\xEDnimas do anterior (expans\xE3o de volatilidade)."
    });
  }
  if (isStrongBull(curr)) {
    patterns.push({
      name: "Candle de for\xE7a compradora",
      direction: "CALL",
      confidence: 68,
      confirmed: true,
      detail: "Corpo verde dominante com fechamento pr\xF3ximo \xE0 m\xE1xima."
    });
  }
  if (isStrongBear(curr)) {
    patterns.push({
      name: "Candle de for\xE7a vendedora",
      direction: "PUT",
      confidence: 68,
      confirmed: true,
      detail: "Corpo vermelho dominante com fechamento pr\xF3ximo \xE0 m\xEDnima."
    });
  }
  if (isMarubozuBull(curr)) {
    patterns.push({ name: "Marubozu de alta", direction: "CALL", confidence: 74, confirmed: true, detail: "Candle verde quase sem pavios (dom\xEDnio comprador forte)." });
  }
  if (isMarubozuBear(curr)) {
    patterns.push({ name: "Marubozu de baixa", direction: "PUT", confidence: 74, confirmed: true, detail: "Candle vermelho quase sem pavios (dom\xEDnio vendedor forte)." });
  }
  const tol = Math.max(curr.range, prev.range) * 0.08;
  if (Math.abs(curr.low - prev.low) <= tol && curr.lowerWick > curr.body * 0.6 && prev.lowerWick > prev.body * 0.6) {
    patterns.push({ name: "Tweezer Bottom", direction: "CALL", confidence: recentDown ? 70 : 58, confirmed: recentDown, detail: "Dois candles com m\xEDnimas pr\xF3ximas e rejei\xE7\xE3o inferior (poss\xEDvel revers\xE3o de alta)." });
  }
  if (Math.abs(curr.high - prev.high) <= tol && curr.upperWick > curr.body * 0.6 && prev.upperWick > prev.body * 0.6) {
    patterns.push({ name: "Tweezer Top", direction: "PUT", confidence: recentUp ? 70 : 58, confirmed: recentUp, detail: "Dois candles com m\xE1ximas pr\xF3ximas e rejei\xE7\xE3o superior (poss\xEDvel revers\xE3o de baixa)." });
  }
  if (beforePrev) {
    const smallMiddle = beforePrev.range > 0 && prev.body / Math.max(prev.range, 1e-4) <= 0.35;
    const morningStar = beforePrev.color === "red" && smallMiddle && curr.color === "green" && curr.close > (beforePrev.open + beforePrev.close) / 2;
    const eveningStar = beforePrev.color === "green" && smallMiddle && curr.color === "red" && curr.close < (beforePrev.open + beforePrev.close) / 2;
    if (morningStar) patterns.push({ name: "Morning Star", direction: "CALL", confidence: 76, confirmed: true, detail: "Padr\xE3o de revers\xE3o de alta em 3 candles (queda + indecis\xE3o + recupera\xE7\xE3o)." });
    if (eveningStar) patterns.push({ name: "Evening Star", direction: "PUT", confidence: 76, confirmed: true, detail: "Padr\xE3o de revers\xE3o de baixa em 3 candles (alta + indecis\xE3o + perda)." });
  }
  const last3 = candles.slice(-3);
  if (last3.length === 3) {
    const allGreen = last3.every((c) => c.color === "green");
    const allRed = last3.every((c) => c.color === "red");
    const risingCloses = last3[1].close > last3[0].close && last3[2].close > last3[1].close;
    const fallingCloses = last3[1].close < last3[0].close && last3[2].close < last3[1].close;
    const strongBodies = last3.every((c) => c.range > 0 && c.body / c.range >= 0.55);
    if (allGreen && risingCloses && strongBodies) patterns.push({ name: "Tr\xEAs Soldados Brancos", direction: "CALL", confidence: 75, confirmed: true, detail: "Tr\xEAs candles verdes consecutivos com fechamentos ascendentes e corpos fortes." });
    if (allRed && fallingCloses && strongBodies) patterns.push({ name: "Tr\xEAs Corvos Negros", direction: "PUT", confidence: 75, confirmed: true, detail: "Tr\xEAs candles vermelhos consecutivos com fechamentos descendentes e corpos fortes." });
  }
  if (local) {
    const brokeAbove = prev.high > local.high && curr.close < local.high;
    const brokeBelow = prev.low < local.low && curr.close > local.low;
    if (brokeAbove) {
      patterns.push({
        name: "Falso rompimento de alta",
        direction: "PUT",
        confidence: 70,
        confirmed: true,
        detail: "Rompimento acima de m\xE1xima recente seguido por fechamento de volta para dentro do range."
      });
    }
    if (brokeBelow) {
      patterns.push({
        name: "Falso rompimento de baixa",
        direction: "CALL",
        confidence: 70,
        confirmed: true,
        detail: "Rompimento abaixo de m\xEDnima recente seguido por fechamento de volta para dentro do range."
      });
    }
  }
  if (curr.upperWick > curr.range * 0.45 && curr.close < curr.open + curr.range * 0.45) {
    patterns.push({
      name: "Rejei\xE7\xE3o superior",
      direction: "PUT",
      confidence: 60,
      confirmed: curr.upperWick > curr.body * 1.5,
      detail: "Sombra superior relevante indicando rejei\xE7\xE3o de pre\xE7os altos."
    });
  }
  if (curr.lowerWick > curr.range * 0.45 && curr.close > curr.open - curr.range * 0.45) {
    patterns.push({
      name: "Rejei\xE7\xE3o inferior",
      direction: "CALL",
      confidence: 60,
      confirmed: curr.lowerWick > curr.body * 1.5,
      detail: "Sombra inferior relevante indicando rejei\xE7\xE3o de pre\xE7os baixos."
    });
  }
  if (visual) {
    const vb = visual.bollingerVisual;
    const va = visual.emaAlignment;
    if (vb.rejectionLower && (isHammer(curr) || isPinBarBull(curr) || isBullishEngulfing(prev, curr))) {
      patterns.push({ name: "Conflu\xEAncia visual: rejei\xE7\xE3o BB inferior + candle comprador", direction: "CALL", confidence: 78, confirmed: true, detail: "Rejei\xE7\xE3o visual na banda inferior combinada com padr\xE3o de candle comprador." });
    }
    if (vb.rejectionUpper && (isShootingStar(curr) || isPinBarBear(curr) || isBearishEngulfing(prev, curr))) {
      patterns.push({ name: "Conflu\xEAncia visual: rejei\xE7\xE3o BB superior + candle vendedor", direction: "PUT", confidence: 78, confirmed: true, detail: "Rejei\xE7\xE3o visual na banda superior combinada com padr\xE3o de candle vendedor." });
    }
    if (va.priceAboveEma20 === true && va.priceAboveEma50 === true && isBullishEngulfing(prev, curr)) {
      patterns.push({ name: "Conflu\xEAncia visual: engolfo de alta acima das EMAs", direction: "CALL", confidence: 74, confirmed: true, detail: "Engolfo de alta com pre\xE7o acima das EMAs reconhecidas visualmente." });
    }
    if (va.priceAboveEma20 === false && va.priceAboveEma50 === false && isBearishEngulfing(prev, curr)) {
      patterns.push({ name: "Conflu\xEAncia visual: engolfo de baixa abaixo das EMAs", direction: "PUT", confidence: 74, confirmed: true, detail: "Engolfo de baixa com pre\xE7o abaixo das EMAs reconhecidas visualmente." });
    }
  }
  const dedup = /* @__PURE__ */ new Map();
  for (const p of patterns) {
    const existing = dedup.get(p.name);
    if (!existing || p.confidence > existing.confidence) dedup.set(p.name, p);
  }
  const finalPatterns = Array.from(dedup.values());
  evidences.push({ label: "Candle atual", value: `${curr.color.toUpperCase()} O:${formatNum(curr.open, 4)} H:${formatNum(curr.high, 4)} L:${formatNum(curr.low, 4)} C:${formatNum(curr.close, 4)}` });
  evidences.push({ label: "Corpo/Range", value: `${formatNum(curr.body / Math.max(curr.range, 1e-4) * 100, 1)}%` });
  evidences.push({ label: "Padr\xF5es detectados", value: finalPatterns.length > 0 ? finalPatterns.map((p) => p.name).join(", ") : "Nenhum padr\xE3o forte" });
  let bullPoints = 0;
  let bearPoints = 0;
  for (const p of finalPatterns) {
    const weight = p.confidence / 100 * (p.confirmed ? 1 : 0.55);
    if (p.direction === "CALL") bullPoints += weight;
    if (p.direction === "PUT") bearPoints += weight;
  }
  const diff = Math.abs(bullPoints - bearPoints);
  let direction = "WAIT";
  if (finalPatterns.length === 0 || diff < 0.35) {
    direction = "WAIT";
  } else if (bullPoints > bearPoints) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  const hasIndecision = finalPatterns.some((p) => p.name === "Doji" || p.name === "Inside Bar");
  const hasConfirmedDirectional = finalPatterns.some((p) => p.confirmed && (p.direction === "CALL" || p.direction === "PUT"));
  if (hasIndecision && !hasConfirmedDirectional) {
    direction = "WAIT";
  }
  if (visual) {
    const recognized = visual.indicators.filter((i) => i.status !== "NAO_IDENTIFICADO").length;
    evidences.push({ label: "Contexto visual de indicadores", value: `${recognized} indicador(es) reconhecido(s)` });
  }
  const dataQuality = clamp(Math.round(candles.length >= 20 ? 95 : candles.length >= 10 ? 75 : 45), 0, 100);
  const technicalConfidence = clamp(Math.round(45 + diff * 18 + (hasConfirmedDirectional ? 8 : 0)), 0, 95);
  const justification = finalPatterns.length === 0 ? "Nenhum padr\xE3o de candle com crit\xE9rio geom\xE9trico suficiente foi confirmado no candle atual." : finalPatterns.map((p) => `${p.name}: ${p.detail}`).join(" | ");
  return {
    id: "priceAction",
    name: "IA 05 \u2014 Price Action",
    role: "Padr\xF5es de candles, rejei\xE7\xF5es e rompimentos falsos",
    status: "ok",
    direction,
    technicalConfidence,
    dataQuality,
    evidences,
    missing,
    justification,
    meta: {
      patterns: finalPatterns,
      bullPoints,
      bearPoints,
      current: { color: curr.color, bodyPct: curr.body / Math.max(curr.range, 1e-4) }
    }
  };
}

// src/lib/engine/structure.ts
function findPivots(candles, left = 2, right = 2) {
  const pivots = [];
  for (let i = left; i < candles.length - right; i++) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isHigh = false;
      if (candles[j].low <= c.low) isLow = false;
    }
    if (isHigh && isLow) {
      if (c.close >= c.open) pivots.push({ index: i, price: c.high, type: "high" });
      else pivots.push({ index: i, price: c.low, type: "low" });
    } else if (isHigh) {
      pivots.push({ index: i, price: c.high, type: "high" });
    } else if (isLow) {
      pivots.push({ index: i, price: c.low, type: "low" });
    }
  }
  const filtered = [];
  for (const p of pivots) {
    const last = filtered[filtered.length - 1];
    if (!last) {
      filtered.push(p);
      continue;
    }
    if (last.type === p.type) {
      if (p.type === "high" && p.price > last.price || p.type === "low" && p.price < last.price) {
        filtered[filtered.length - 1] = p;
      }
    } else {
      filtered.push(p);
    }
  }
  return filtered;
}
function clusterLevels(levels, tolerance) {
  const sorted = [...levels].sort((a, b) => a - b);
  const clusters = [];
  for (const lvl of sorted) {
    const last = clusters[clusters.length - 1];
    if (!last || Math.abs(lvl - last[last.length - 1]) > tolerance) clusters.push([lvl]);
    else last.push(lvl);
  }
  return clusters.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
}
function analyzeStructure(candles, visual) {
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (candles.length < 10) {
    return {
      support: null,
      resistance: null,
      pivots: [],
      result: {
        id: "structure",
        name: "IA 06 \u2014 Estrutura de Mercado",
        role: "HH/HL/LH/LL, BOS/CHoCH, suportes e resist\xEAncias",
        status: "blocked",
        direction: "WAIT",
        technicalConfidence: 0,
        dataQuality: 15,
        evidences,
        missing: ["Poucos candles para mapear estrutura de mercado."],
        justification: "Estrutura de mercado n\xE3o confi\xE1vel com menos de 10 candles."
      }
    };
  }
  const pivots = findPivots(candles, 2, 2);
  const highs = pivots.filter((p) => p.type === "high");
  const lows = pivots.filter((p) => p.type === "low");
  const lastHigh = highs[highs.length - 1];
  const prevHigh = highs[highs.length - 2];
  const lastLow = lows[lows.length - 1];
  const prevLow = lows[lows.length - 2];
  let bullPoints = 0;
  let bearPoints = 0;
  if (lastHigh && prevHigh) {
    if (lastHigh.price > prevHigh.price) {
      bullPoints += 1;
      reasons.push("Higher High (HH) detectado.");
      evidences.push({ label: "Topo", value: "HH (topo mais alto)" });
    } else if (lastHigh.price < prevHigh.price) {
      bearPoints += 1;
      reasons.push("Lower High (LH) detectado.");
      evidences.push({ label: "Topo", value: "LH (topo mais baixo)" });
    } else {
      evidences.push({ label: "Topo", value: "Topo igual (range)" });
    }
  } else {
    missing.push("Topos piv\xF4 insuficientes para classificar HH/LH.");
  }
  if (lastLow && prevLow) {
    if (lastLow.price > prevLow.price) {
      bullPoints += 1;
      reasons.push("Higher Low (HL) detectado.");
      evidences.push({ label: "Fundo", value: "HL (fundo mais alto)" });
    } else if (lastLow.price < prevLow.price) {
      bearPoints += 1;
      reasons.push("Lower Low (LL) detectado.");
      evidences.push({ label: "Fundo", value: "LL (fundo mais baixo)" });
    } else {
      evidences.push({ label: "Fundo", value: "Fundo igual (range)" });
    }
  } else {
    missing.push("Fundos piv\xF4 insuficientes para classificar HL/LL.");
  }
  const priceRange = Math.max(1e-4, Math.max(...candles.map((c) => c.high)) - Math.min(...candles.map((c) => c.low)));
  const tol = priceRange * 0.015;
  const supportLevels = clusterLevels(lows.map((p) => p.price), tol);
  const resistanceLevels = clusterLevels(highs.map((p) => p.price), tol);
  const current = candles[candles.length - 1];
  const currentClose = current.close;
  const supportsBelow = supportLevels.filter((l) => l <= currentClose).sort((a, b) => b - a);
  const resistancesAbove = resistanceLevels.filter((l) => l >= currentClose).sort((a, b) => a - b);
  const support = supportsBelow[0] ?? supportLevels.sort((a, b) => Math.abs(a - currentClose) - Math.abs(b - currentClose))[0] ?? null;
  const resistance = resistancesAbove[0] ?? resistanceLevels.sort((a, b) => Math.abs(a - currentClose) - Math.abs(b - currentClose))[0] ?? null;
  if (support !== null) evidences.push({ label: "Suporte (pivot)", value: formatNum(support, 4) });
  if (resistance !== null) evidences.push({ label: "Resist\xEAncia (pivot)", value: formatNum(resistance, 4) });
  if (support === null) missing.push("Suporte n\xE3o identificado com clareza.");
  if (resistance === null) missing.push("Resist\xEAncia n\xE3o identificada com clareza.");
  const lastClosed = candles[candles.length - 1];
  const lastIsForming = lastClosed.possiblyForming;
  const referenceCandles = lastIsForming ? candles.slice(0, -1) : candles;
  const refClose = referenceCandles[referenceCandles.length - 1]?.close;
  if (refClose !== void 0 && lastHigh && prevHigh) {
    if (refClose > lastHigh.price && lastLow && prevLow && lastLow.price > prevLow.price) {
      bullPoints += 1.5;
      reasons.push("Poss\xEDvel Break of Structure (BOS) de alta: fechamento acima do topo anterior com estrutura de fundos ascendentes.");
      evidences.push({ label: "BOS", value: "BOS de alta (poss\xEDvel)" });
    }
    if (refClose < lastLow?.price && lastHigh && prevHigh && lastHigh.price < prevHigh.price) {
      bearPoints += 1.5;
      reasons.push("Poss\xEDvel Break of Structure (BOS) de baixa: fechamento abaixo do fundo anterior com estrutura de topos descendentes.");
      evidences.push({ label: "BOS", value: "BOS de baixa (poss\xEDvel)" });
    }
  }
  if (refClose !== void 0 && lastHigh && lastLow && prevHigh && prevLow) {
    const wasBull = prevLow.price < lastLow.price && prevHigh.price <= lastHigh.price;
    const wasBear = prevHigh.price > lastHigh.price && prevLow.price >= lastLow.price;
    if (wasBull && refClose < prevLow.price) {
      bearPoints += 1.5;
      reasons.push("Poss\xEDvel Change of Character (CHoCH) para baixa: perda de fundo estrutural anterior.");
      evidences.push({ label: "CHoCH", value: "CHoCH para baixa (poss\xEDvel)" });
    }
    if (wasBear && refClose > prevHigh.price) {
      bullPoints += 1.5;
      reasons.push("Poss\xEDvel Change of Character (CHoCH) para alta: rompimento de topo estrutural anterior.");
      evidences.push({ label: "CHoCH", value: "CHoCH para alta (poss\xEDvel)" });
    }
  }
  if (referenceCandles.length >= 3 && lastHigh) {
    const c = referenceCandles[referenceCandles.length - 1];
    const p = referenceCandles[referenceCandles.length - 2];
    if (p.high > lastHigh.price && c.close < lastHigh.price) {
      bearPoints += 0.8;
      reasons.push("Poss\xEDvel falso rompimento acima da resist\xEAncia (fechou de volta abaixo).");
      evidences.push({ label: "Falso rompimento", value: "Acima da resist\xEAncia" });
    }
  }
  if (referenceCandles.length >= 3 && lastLow) {
    const c = referenceCandles[referenceCandles.length - 1];
    const p = referenceCandles[referenceCandles.length - 2];
    if (p.low < lastLow.price && c.close > lastLow.price) {
      bullPoints += 0.8;
      reasons.push("Poss\xEDvel falso rompimento abaixo do suporte (fechou de volta acima).");
      evidences.push({ label: "Falso rompimento", value: "Abaixo do suporte" });
    }
  }
  if (support !== null) {
    const dist = Math.abs(currentClose - support) / Math.max(priceRange, 1e-4);
    if (dist < 0.03) {
      reasons.push("Pre\xE7o pr\xF3ximo ao suporte (poss\xEDvel reteste/regi\xE3o de rea\xE7\xE3o).");
      evidences.push({ label: "Proximidade do suporte", value: `${formatNum(dist * 100, 2)}% do range` });
    }
  }
  if (resistance !== null) {
    const dist = Math.abs(currentClose - resistance) / Math.max(priceRange, 1e-4);
    if (dist < 0.03) {
      reasons.push("Pre\xE7o pr\xF3ximo \xE0 resist\xEAncia (poss\xEDvel reteste/regi\xE3o de rea\xE7\xE3o).");
      evidences.push({ label: "Proximidade da resist\xEAncia", value: `${formatNum(dist * 100, 2)}% do range` });
    }
  }
  if (lastIsForming) {
    reasons.push("\xDAltimo candle possivelmente em forma\xE7\xE3o: rompimentos n\xE3o foram tratados como confirma\xE7\xE3o definitiva.");
    missing.push("Confirma\xE7\xE3o do candle atual (poss\xEDvel candle em forma\xE7\xE3o).");
  }
  if (visual) {
    const va = visual.emaAlignment;
    const vb = visual.bollingerVisual;
    const recognized = visual.indicators.filter((i) => i.status !== "NAO_IDENTIFICADO").length;
    evidences.push({ label: "Contexto visual de indicadores", value: `${recognized} indicador(es) reconhecido(s)` });
    if (va.priceAboveEma20 === true && va.priceAboveEma50 === true) {
      reasons.push("Visual: pre\xE7o sustentado acima das EMAs (contexto estrutural comprador).");
      bullPoints += 0.2;
    } else if (va.priceAboveEma20 === false && va.priceAboveEma50 === false) {
      reasons.push("Visual: pre\xE7o sustentado abaixo das EMAs (contexto estrutural vendedor).");
      bearPoints += 0.2;
    }
    if (vb.rejectionLower) {
      reasons.push("Visual: rejei\xE7\xE3o na banda inferior refor\xE7a zona de suporte/rea\xE7\xE3o.");
      bullPoints += 0.2;
    }
    if (vb.rejectionUpper) {
      reasons.push("Visual: rejei\xE7\xE3o na banda superior refor\xE7a zona de resist\xEAncia/rea\xE7\xE3o.");
      bearPoints += 0.2;
    }
  }
  const diff = Math.abs(bullPoints - bearPoints);
  let direction = "WAIT";
  if (diff < 0.8) {
    direction = "WAIT";
    reasons.push("Estrutura sem vi\xE9s direcional claro.");
  } else if (bullPoints > bearPoints) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  const dataQuality = clamp(Math.round((pivots.length >= 6 ? 90 : pivots.length >= 4 ? 70 : 45) - missing.length * 5), 0, 100);
  const technicalConfidence = clamp(Math.round(43 + diff * 13 + (dataQuality - 50) * 0.15), 0, 90);
  return {
    support,
    resistance,
    pivots,
    result: {
      id: "structure",
      name: "IA 06 \u2014 Estrutura de Mercado",
      role: "Piv\xF4s, HH/HL/LH/LL, BOS/CHoCH e zonas de S/R",
      status: pivots.length < 3 ? "blocked" : "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { bullPoints, bearPoints, pivotCount: pivots.length, support, resistance, visualContext: visual?.emaAlignment ?? null }
    }
  };
}

// src/lib/engine/regime.ts
function analyzeRegime(candles) {
  const evidences = [];
  const missing = [];
  const reasons = [];
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const atrSeries = atr(highs, lows, closes, 14);
  const adxSeries = adx(highs, lows, closes, 14);
  const bbSeries = bollingerBands(closes, 20, 2);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const atr14 = lastValue(atrSeries);
  const adx14 = lastValue(adxSeries);
  const bb = bbSeries[bbSeries.length - 1] ?? null;
  const ema20Last = lastValue(ema20);
  const ema50Last = lastValue(ema50);
  const linSlope = linearRegressionSlope(closes, Math.min(20, closes.length));
  const close = closes[closes.length - 1];
  if (atr14 === null) missing.push("ATR 14 indispon\xEDvel.");
  if (adx14 === null) missing.push("ADX 14 indispon\xEDvel (pode exigir mais candles).");
  if (!bb) missing.push("Bandwidth de Bollinger indispon\xEDvel.");
  if (atr14 !== null) evidences.push({ label: "ATR 14", value: formatNum(atr14, 5) });
  if (adx14 !== null) evidences.push({ label: "ADX 14", value: formatNum(adx14, 2) });
  if (bb) evidences.push({ label: "BB Bandwidth", value: formatNum(bb.bandwidth, 4) });
  const recentRanges = candles.slice(-20).map((c) => c.range);
  const avgRange = recentRanges.length ? recentRanges.reduce((a, b) => a + b, 0) / recentRanges.length : 0;
  const lastRange = candles[candles.length - 1]?.range ?? 0;
  const relVol = avgRange > 0 ? lastRange / avgRange : 1;
  const bw = bb?.bandwidth ?? 0;
  const highVol = (bb ? bw > 3.5 : false) || relVol > 1.8;
  const lowVol = (bb ? bw < 0.8 : false) || relVol < 0.45;
  const adxStrong = adx14 !== null && adx14 >= 25;
  const adxWeak = adx14 !== null && adx14 < 20;
  const emaAlignedBull = ema20Last !== null && ema50Last !== null && ema20Last > ema50Last;
  const emaAlignedBear = ema20Last !== null && ema50Last !== null && ema20Last < ema50Last;
  const slopeStrong = linSlope !== null && Math.abs(linSlope) > 12e-4;
  const slopeWeak = linSlope !== null && Math.abs(linSlope) < 4e-4;
  let regimeLabel = "Transi\xE7\xE3o / indefinido";
  let avoid = false;
  let avoidReason = "";
  if (highVol && !adxStrong) {
    regimeLabel = "Mercado altamente vol\xE1til / inst\xE1vel";
    avoid = true;
    avoidReason = "Volatilidade alta sem tend\xEAncia clara (risco de ru\xEDdo).";
  } else if (lowVol && adxWeak) {
    regimeLabel = "Mercado com baixa volatilidade / consolida\xE7\xE3o";
    avoid = true;
    avoidReason = "Baixa volatilidade e baixa for\xE7a direcional (consolida\xE7\xE3o).";
  } else if (adxStrong && (emaAlignedBull || emaAlignedBear) && slopeStrong) {
    regimeLabel = emaAlignedBull ? "Tend\xEAncia forte de alta" : "Tend\xEAncia forte de baixa";
  } else if ((emaAlignedBull || emaAlignedBear) && !adxWeak) {
    regimeLabel = emaAlignedBull ? "Tend\xEAncia fraca/moderada de alta" : "Tend\xEAncia fraca/moderada de baixa";
  } else if (adxWeak && slopeWeak) {
    regimeLabel = "Mercado lateral";
    avoid = true;
    avoidReason = "Mercado lateral sem dire\xE7\xE3o definida.";
  } else {
    regimeLabel = "Regi\xE3o de transi\xE7\xE3o";
    avoid = true;
    avoidReason = "Condi\xE7\xE3o de transi\xE7\xE3o: sinais tendem a ter baixa confiabilidade.";
  }
  reasons.push(`Regime identificado: ${regimeLabel}.`);
  if (highVol) reasons.push("Volatilidade relativa elevada.");
  if (lowVol) reasons.push("Volatilidade relativa comprimida.");
  if (adx14 !== null) reasons.push(adxStrong ? "ADX indica for\xE7a direcional." : adxWeak ? "ADX baixo indica falta de for\xE7a direcional." : "ADX em zona intermedi\xE1ria.");
  if (linSlope !== null) reasons.push(`Inclina\xE7\xE3o linear (20 candles): ${formatNum(linSlope, 6)}.`);
  if (avoid) reasons.push(`Condi\xE7\xE3o de cautela: ${avoidReason}`);
  evidences.push({ label: "Regime", value: regimeLabel });
  evidences.push({ label: "Evitar opera\xE7\xE3o", value: avoid ? "Sim" : "N\xE3o" });
  if (avoid) evidences.push({ label: "Motivo de cautela", value: avoidReason });
  let direction = "WAIT";
  if (!avoid) {
    if (emaAlignedBull && (linSlope ?? 0) > 0) direction = "CALL";
    else if (emaAlignedBear && (linSlope ?? 0) < 0) direction = "PUT";
  }
  const dataQuality = clamp(Math.round((candles.length >= 40 ? 95 : candles.length >= 25 ? 70 : 40) - missing.length * 10), 0, 100);
  const technicalConfidence = clamp(Math.round(avoid ? 35 : 55 + (adx14 ? Math.min(adx14, 40) : 0) * 0.6), 0, 90);
  return {
    atr14,
    adx14,
    result: {
      id: "regime",
      name: "IA 07 \u2014 Regime de Mercado",
      role: "Classifica\xE7\xE3o de tend\xEAncia/volatilidade e filtro de condi\xE7\xF5es ruins",
      status: candles.length < 20 ? "blocked" : "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { regimeLabel, avoid, avoidReason, highVol, lowVol, adx14, atr14, bw, linSlope }
    }
  };
}

// src/lib/engine/ml.ts
var MODEL_STORAGE_KEY = "nexus-trader-ml-model-v1";
var FEATURE_NAMES = [
  "close_minus_ema20",
  "ema20_minus_ema50",
  "ema20_slope",
  "rsi14_norm",
  "rsi14_delta",
  "bb_percent_b",
  "bb_bandwidth",
  "body_pct",
  "upper_wick_pct",
  "lower_wick_pct",
  "return_1",
  "return_3",
  "atr_norm",
  "range_norm",
  "trend_slope_20"
];
function sigmoid(z) {
  if (z > 30) return 1;
  if (z < -30) return 0;
  return 1 / (1 + Math.exp(-z));
}
function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}
function extractFeatures(candles) {
  if (candles.length < 60) return null;
  const closes = candles.map((c2) => c2.close);
  const highs = candles.map((c2) => c2.high);
  const lows = candles.map((c2) => c2.low);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const rsi14 = rsi(closes, 14);
  const bb = bollingerBands(closes, 20, 2);
  const atr14 = atr(highs, lows, closes, 14);
  const i = candles.length - 1;
  const c = candles[i];
  const prev = candles[i - 1];
  const prev3 = candles[i - 3];
  const e20 = ema20[i];
  const e50 = ema50[i];
  const e20prev = ema20[i - 1];
  const r = rsi14[i];
  const rPrev = rsi14[i - 1];
  const b = bb[i];
  const a = atr14[i];
  const slope20 = linearRegressionSlope(closes, 20);
  if (e20 == null || e50 == null || e20prev == null || r == null || rPrev == null || !b || a == null || !prev || !prev3 || slope20 == null) {
    return null;
  }
  const range = Math.max(c.range, 1e-4);
  const atrNorm = a / Math.max(Math.abs(c.close), 1e-4);
  const features = [
    (c.close - e20) / Math.max(Math.abs(e20), 1e-4),
    // close_minus_ema20
    (e20 - e50) / Math.max(Math.abs(e50), 1e-4),
    // ema20_minus_ema50
    (e20 - e20prev) / Math.max(Math.abs(e20prev), 1e-4),
    // ema20_slope
    (r - 50) / 50,
    // rsi14_norm
    (r - rPrev) / 50,
    // rsi14_delta
    b.percentB,
    // bb_percent_b
    b.bandwidth / 10,
    // bb_bandwidth scaled
    c.body / range,
    // body_pct
    c.upperWick / range,
    // upper_wick_pct
    c.lowerWick / range,
    // lower_wick_pct
    (c.close - prev.close) / Math.max(Math.abs(prev.close), 1e-4),
    // return_1
    (c.close - prev3.close) / Math.max(Math.abs(prev3.close), 1e-4),
    // return_3
    atrNorm,
    // atr_norm
    range / Math.max(Math.abs(c.close), 1e-4),
    // range_norm
    slope20 / Math.max(Math.abs(c.close), 1e-4)
    // trend_slope_20
  ];
  if (features.some((v) => !Number.isFinite(v))) return null;
  return { features };
}
function predictProbability(model, features) {
  const x = [1, ...features];
  const z = dot(model.weights, x);
  return sigmoid(z);
}
function hasStorage() {
  return typeof localStorage !== "undefined";
}
function loadModel() {
  try {
    if (!hasStorage()) return null;
    const raw = localStorage.getItem(MODEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.type !== "logistic_regression" || !Array.isArray(parsed?.weights)) return null;
    return parsed;
  } catch {
    return null;
  }
}
function analyzeML(candles) {
  const evidences = [];
  const missing = [];
  const reasons = [];
  const fv = extractFeatures(candles);
  if (!fv) {
    return {
      probability: null,
      id: "ml",
      name: "IA 08 \u2014 ML Estat\xEDstico",
      role: "Classificador estat\xEDstico (regress\xE3o log\xEDstica / features de candles)",
      status: "blocked",
      direction: "WAIT",
      technicalConfidence: 0,
      dataQuality: 15,
      evidences,
      missing: ["N\xE3o foi poss\xEDvel extrair features suficientes (m\xEDnimo ~60 candles com indicadores v\xE1lidos)."],
      justification: "Features insuficientes para classifica\xE7\xE3o estat\xEDstica."
    };
  }
  evidences.push({ label: "Features extra\xEDdas", value: `${fv.features.length}` });
  evidences.push({ label: "Modelo", value: "Regress\xE3o Log\xEDstica (JS puro)" });
  const model = loadModel();
  if (!model) {
    reasons.push("Nenhum modelo treinado foi encontrado no ambiente local.");
    reasons.push("O m\xF3dulo est\xE1 estruturado para treino real com dados hist\xF3ricos OHLC (split cronol\xF3gico, sem vazamento).");
    reasons.push("Enquanto n\xE3o houver treino com dados suficientes, nenhuma probabilidade validada \xE9 emitida.");
    evidences.push({ label: "Estado do modelo", value: "N\xC3O TREINADO" });
    missing.push("Modelo n\xE3o treinado (sem dados hist\xF3ricos OHLC carregados/treinados).");
    return {
      probability: null,
      id: "ml",
      name: "IA 08 \u2014 ML Estat\xEDstico",
      role: "Classificador estat\xEDstico (regress\xE3o log\xEDstica / features de candles)",
      status: "not_trained",
      direction: "WAIT",
      technicalConfidence: 0,
      dataQuality: clamp(Math.round(candles.length / 80 * 100), 0, 100),
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { trained: false, featureNames: FEATURE_NAMES }
    };
  }
  const pUp = predictProbability(model, fv.features);
  const pDown = 1 - pUp;
  const direction = pUp >= 0.55 ? "CALL" : pDown >= 0.55 ? "PUT" : "WAIT";
  const probability = Math.max(pUp, pDown);
  evidences.push({ label: "Estado do modelo", value: "TREINADO (local)" });
  evidences.push({ label: "Prob. alta (CALL)", value: `${formatNum(pUp * 100, 2)}%` });
  evidences.push({ label: "Prob. baixa (PUT)", value: `${formatNum(pDown * 100, 2)}%` });
  evidences.push({ label: "Amostras de treino", value: String(model.trainSize) });
  evidences.push({ label: "Amostras de teste", value: String(model.testSize) });
  if (model.metrics?.accuracy != null) evidences.push({ label: "Acur\xE1cia (teste)", value: `${formatNum(model.metrics.accuracy * 100, 2)}%` });
  if (model.metrics?.expectancy != null) evidences.push({ label: "Expectativa (teste, payout 0.8)", value: formatNum(model.metrics.expectancy, 4) });
  reasons.push(`Modelo local treinado em ${model.datasetSize} amostras (split cronol\xF3gico).`);
  reasons.push(`Probabilidade estimada de alta: ${formatNum(pUp * 100, 2)}%. Probabilidade estimada de baixa: ${formatNum(pDown * 100, 2)}%.`);
  if (direction === "WAIT") reasons.push("Probabilidade abaixo do limiar m\xEDnimo de decis\xE3o (55%) \u2014 sa\xEDda WAIT.");
  reasons.push("Esta probabilidade \xE9 estat\xEDstica do modelo local e depende da qualidade/representatividade dos dados de treino.");
  return {
    probability,
    id: "ml",
    name: "IA 08 \u2014 ML Estat\xEDstico",
    role: "Classificador estat\xEDstico (regress\xE3o log\xEDstica / features de candles)",
    status: "ok",
    direction,
    technicalConfidence: clamp(Math.round(probability * 100), 0, 95),
    dataQuality: clamp(Math.round(candles.length / 80 * 100), 0, 100),
    evidences,
    missing,
    justification: reasons.join(" "),
    meta: { trained: true, pUp, pDown, trainedAt: model.trainedAt, metrics: model.metrics }
  };
}

// src/lib/engine/consensus.ts
function dirToSignal(direction) {
  if (direction === "CALL") return "BUY";
  if (direction === "PUT") return "SELL";
  return "HOLD";
}
function weightFor(r) {
  const base = {
    trend: 1.2,
    momentum: 1,
    bollinger: 0.9,
    priceAction: 1.25,
    structure: 1,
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
    volumeFlow: 1,
    externalAi: 1.3
  };
  const b = base[r.id] ?? 0.5;
  const qualityFactor = clamp(r.dataQuality / 100, 0.25, 1);
  const confFactor = clamp(r.technicalConfidence / 100, 0.2, 1);
  if (r.status !== "ok") return 0;
  return b * qualityFactor * (0.55 + confFactor * 0.45);
}
function get(name, specialists) {
  return specialists.find((s) => s.id === name);
}
function getMeta(meta) {
  if (!meta || typeof meta !== "object") return {};
  return meta;
}
function buildConsensus(input) {
  const { extraction, specialists, candles } = input;
  const blockReasons = [];
  const reasons = [];
  const conflicts = [];
  if (!extraction.ok || extraction.candles.length < 5) {
    blockReasons.push("Imagem/gr\xE1fico insuficiente: n\xE3o foi poss\xEDvel extrair candles suficientes para an\xE1lise confi\xE1vel.");
  }
  if (extraction.qualityScore < 20) {
    blockReasons.push(`Qualidade da imagem muito baixa (${extraction.qualityScore}%).`);
  }
  const softWarnings = [];
  if (extraction.qualityScore < 35) softWarnings.push(`Qualidade da imagem baixa (${extraction.qualityScore}%).`);
  if (extraction.candles.length < 20) softWarnings.push(`Poucos candles detectados (${extraction.candles.length}) \u2014 an\xE1lise mais agressiva/r\xE1pida, com menor confirma\xE7\xE3o hist\xF3rica.`);
  if (extraction.marketType === "otc") softWarnings.push("Mercado OTC: maior imprevisibilidade/manipula\xE7\xE3o poss\xEDvel. Operar com cautela redobrada.");
  if (extraction.timeframe === "UNKNOWN") softWarnings.push("Timeframe n\xE3o identificado automaticamente; confirme o tempo gr\xE1fico antes de executar.");
  const lastCandle = candles[candles.length - 1];
  if (lastCandle?.possiblyForming) {
    softWarnings.push("\xDAltimo candle possivelmente em forma\xE7\xE3o; priorize confirma\xE7\xE3o no fechamento.");
  }
  const trend = get("trend", specialists);
  const momentum = get("momentum", specialists);
  const boll = get("bollinger", specialists);
  const pa = get("priceAction", specialists);
  const structure = get("structure", specialists);
  const regime = get("regime", specialists);
  const ml = get("ml", specialists);
  const macdSpec = get("macd", specialists);
  const stochSpec = get("stochastic", specialists);
  const scalperSpec = get("scalper", specialists);
  const masterSpec = get("master", specialists);
  const advSpec = get("advancedMomentum", specialists);
  const flowSpec = get("volumeFlow", specialists);
  const externalSpec = get("externalAi", specialists);
  const essentialOk = [trend, momentum, boll, pa, structure, regime, macdSpec, stochSpec, scalperSpec, masterSpec, advSpec, flowSpec].filter((s) => s && s.status === "ok").length;
  if (essentialOk < 3) {
    blockReasons.push("Especialistas essenciais insuficientes com dados v\xE1lidos para formar consenso.");
  }
  const regimeMeta = getMeta(regime?.meta);
  const regimeAvoid = !!regimeMeta?.avoid;
  if (regimeAvoid) {
    softWarnings.push(`Regime desfavor\xE1vel: ${String(regimeMeta?.avoidReason ?? regimeMeta?.regimeLabel ?? "condi\xE7\xE3o de mercado n\xE3o ideal")}.`);
  }
  const evaluable = specialists.filter((s) => s.status === "ok" && s.id !== "visual");
  const callVotes = evaluable.filter((s) => s.direction === "CALL");
  const putVotes = evaluable.filter((s) => s.direction === "PUT");
  const waitVotes = evaluable.filter((s) => s.direction === "WAIT");
  let supportScore = 0;
  let opposeScore = 0;
  let neutralScore = 0;
  const scoreDirection = (dir) => {
    let score = 0;
    for (const s of evaluable) {
      const w = weightFor(s);
      if (s.direction === dir) score += w;
      else if (s.direction === "WAIT") score += w * 0.1;
      else score -= w * 0.18;
    }
    for (const s of evaluable) {
      if (s.direction === dir) score += s.technicalConfidence / 100 * 0.45;
      else if (s.direction !== "WAIT") score -= s.technicalConfidence / 100 * 0.08;
    }
    return score;
  };
  const callScore = scoreDirection("CALL");
  const putScore = scoreDirection("PUT");
  let direction = "WAIT";
  if (callScore > putScore + 0.35) direction = "CALL";
  else if (putScore > callScore + 0.35) direction = "PUT";
  for (const s of callVotes) {
    if (direction === "CALL") supportScore += weightFor(s);
    else if (direction === "PUT") opposeScore += weightFor(s);
  }
  for (const s of putVotes) {
    if (direction === "PUT") supportScore += weightFor(s);
    else if (direction === "CALL") opposeScore += weightFor(s);
  }
  for (const s of waitVotes) neutralScore += weightFor(s);
  const dominantCount = direction === "CALL" ? callVotes.length : direction === "PUT" ? putVotes.length : 0;
  const oppositeCount = direction === "CALL" ? putVotes.length : direction === "PUT" ? callVotes.length : 0;
  if (oppositeCount > 0 && dominantCount > 0) {
    conflicts.push(`Conflito direcional: ${callVotes.length} especialista(s) apontam CALL, ${putVotes.length} apontam PUT, ${waitVotes.length} aguardam.`);
  }
  const supportingIds = evaluable.filter((s) => s.direction === direction && direction !== "WAIT").map((s) => s.id);
  const hasTrend = supportingIds.includes("trend");
  const hasMomentum = supportingIds.includes("momentum");
  const hasBB = supportingIds.includes("bollinger");
  const hasPA = supportingIds.includes("priceAction");
  const hasStructure = supportingIds.includes("structure");
  const hasMacd = supportingIds.includes("macd");
  const hasStoch = supportingIds.includes("stochastic");
  const hasScalper = supportingIds.includes("scalper");
  const hasMaster = supportingIds.includes("master");
  const hasAdv = supportingIds.includes("advancedMomentum");
  const hasFlow = supportingIds.includes("volumeFlow");
  const hasExternal = supportingIds.includes("externalAi");
  const independentSupportCount = [hasTrend, hasMomentum, hasBB, hasPA, hasStructure, hasMacd, hasStoch, hasScalper, hasAdv, hasFlow].filter(Boolean).length;
  const trendMeta = getMeta(trend?.meta);
  const momMeta = getMeta(momentum?.meta);
  const bbMeta = getMeta(boll?.meta);
  const paMeta = getMeta(pa?.meta);
  const masterMeta = getMeta(masterSpec?.meta);
  const ema20 = typeof trendMeta.ema20 === "number" ? trendMeta.ema20 : null;
  const ema50 = typeof trendMeta.ema50 === "number" ? trendMeta.ema50 : null;
  const rsi14 = typeof momMeta.rsi14 === "number" ? momMeta.rsi14 : null;
  const rsi14Prev = typeof momMeta.rsi14Prev === "number" ? momMeta.rsi14Prev : null;
  const price = candles[candles.length - 1]?.close ?? null;
  const callTrendOk = price !== null && ema20 !== null && ema50 !== null ? price > ema20 && ema20 >= ema50 * 0.999 : false;
  const putTrendOk = price !== null && ema20 !== null && ema50 !== null ? price < ema20 && ema20 <= ema50 * 1.001 : false;
  const callMomentumOk = rsi14 !== null && rsi14Prev !== null ? rsi14 > rsi14Prev && rsi14 < 72 && rsi14 > 28 : false;
  const putMomentumOk = rsi14 !== null && rsi14Prev !== null ? rsi14 < rsi14Prev && rsi14 > 28 && rsi14 < 72 : false;
  const lastClose = candles[candles.length - 1]?.close ?? null;
  const bbLower = typeof bbMeta.lower === "number" ? bbMeta.lower : null;
  const bbUpper = typeof bbMeta.upper === "number" ? bbMeta.upper : null;
  const bbPercentB = typeof bbMeta.percentB === "number" ? bbMeta.percentB : null;
  const callBBok = !!bbMeta.lowerRejection || !!bbMeta.touchedLower && lastClose !== null && bbLower !== null && lastClose >= bbLower || bbPercentB !== null && bbPercentB <= 0.25;
  const putBBok = !!bbMeta.upperRejection || !!bbMeta.touchedUpper && lastClose !== null && bbUpper !== null && lastClose <= bbUpper || bbPercentB !== null && bbPercentB >= 0.75;
  const paPatterns = Array.isArray(paMeta.patterns) ? paMeta.patterns : [];
  const callPAok = paPatterns.some((p) => p.direction === "CALL");
  const putPAok = paPatterns.some((p) => p.direction === "PUT");
  const callPAConfirmed = paPatterns.some((p) => p.direction === "CALL" && p.confirmed);
  const putPAConfirmed = paPatterns.some((p) => p.direction === "PUT" && p.confirmed);
  const macdBull = macdSpec?.direction === "CALL";
  const macdBear = macdSpec?.direction === "PUT";
  const stochBull = stochSpec?.direction === "CALL";
  const stochBear = stochSpec?.direction === "PUT";
  const scalperBull = scalperSpec?.direction === "CALL";
  const scalperBear = scalperSpec?.direction === "PUT";
  const masterBull = masterSpec?.direction === "CALL";
  const masterBear = masterSpec?.direction === "PUT";
  const advBull = advSpec?.direction === "CALL";
  const advBear = advSpec?.direction === "PUT";
  const flowBull = flowSpec?.direction === "CALL";
  const flowBear = flowSpec?.direction === "PUT";
  const externalBull = externalSpec?.direction === "CALL";
  const externalBear = externalSpec?.direction === "PUT";
  const trendFollowCall = callTrendOk && (macdBull || callMomentumOk || hasFlow) && (hasStructure || callBBok || callPAok);
  const trendFollowPut = putTrendOk && (macdBear || putMomentumOk || hasFlow) && (hasStructure || putBBok || putPAok);
  const rsi2 = rsi14;
  const rsiOversold = rsi2 !== null && rsi2 <= 35;
  const rsiOverbought = rsi2 !== null && rsi2 >= 65;
  const rsiBbCall = callBBok && (rsiOversold || callMomentumOk) || !!bbMeta.lowerRejection && (rsiOversold || rsi2 !== null && rsi2 < 50);
  const rsiBbPut = putBBok && (rsiOverbought || putMomentumOk) || !!bbMeta.upperRejection && (rsiOverbought || rsi2 !== null && rsi2 > 50);
  const trinityCall = callTrendOk && macdBull && (rsi2 !== null ? rsi2 >= 45 && rsi2 <= 75 : callMomentumOk);
  const trinityPut = putTrendOk && macdBear && (rsi2 !== null ? rsi2 <= 55 && rsi2 >= 25 : putMomentumOk);
  const breakoutCall = callPAok && (hasStructure || hasFlow) && (macdBull || scalperBull || advBull);
  const breakoutPut = putPAok && (hasStructure || hasFlow) && (macdBear || scalperBear || advBear);
  const srRejectCall = callPAConfirmed && (callBBok || callTrendOk || hasStructure);
  const srRejectPut = putPAConfirmed && (putBBok || putTrendOk || hasStructure);
  const playbooksCall = [
    trendFollowCall && "Trend Following",
    rsiBbCall && "RSI+BB Reversal",
    trinityCall && "EMA+RSI+MACD Confluence",
    breakoutCall && "Breakout/Pullback",
    srRejectCall && "Price Action Rejection"
  ].filter(Boolean);
  const playbooksPut = [
    trendFollowPut && "Trend Following",
    rsiBbPut && "RSI+BB Reversal",
    trinityPut && "EMA+RSI+MACD Confluence",
    breakoutPut && "Breakout/Pullback",
    srRejectPut && "Price Action Rejection"
  ].filter(Boolean);
  reasons.push(`Especialistas avali\xE1veis: ${evaluable.length}. CALL: ${callVotes.length}, PUT: ${putVotes.length}, WAIT: ${waitVotes.length}.`);
  reasons.push(`Suporte independente (${direction || "WAIT"}): ${independentSupportCount}/10 categorias.`);
  reasons.push(`Score ponderado: CALL ${formatNum(callScore, 2)} x PUT ${formatNum(putScore, 2)} (gap ${formatNum(Math.abs(callScore - putScore), 2)}).`);
  reasons.push("Calend\xE1rio econ\xF4mico: n\xE3o verificado (sem integra\xE7\xE3o de not\xEDcias nesta an\xE1lise). N\xE3o assumir aus\xEAncia de evento de alto impacto.");
  if (direction === "CALL") {
    reasons.push(`Conflu\xEAncia CALL: tend\xEAncia=${callTrendOk ? "ok" : "fraca"}, momentum=${callMomentumOk ? "ok" : "fraco"}, BB=${callBBok ? "ok" : "neutra"}, PA=${callPAok ? callPAConfirmed ? "confirmada" : "sinal" : "sem gatilho"}, MACD=${macdBull ? "ok" : "neutro"}, Estoc\xE1stico=${stochBull ? "ok" : "neutro"}, ADV=${advBull ? "ok" : "neutro"}, Fluxo=${flowBull ? "ok" : "neutro"}, Scalper=${scalperBull ? "ok" : "neutro"}, Master=${masterBull ? "ok" : "neutro"}, Externa=${externalBull ? "ok" : "neutro"}.`);
  } else if (direction === "PUT") {
    reasons.push(`Conflu\xEAncia PUT: tend\xEAncia=${putTrendOk ? "ok" : "fraca"}, momentum=${putMomentumOk ? "ok" : "fraco"}, BB=${putBBok ? "ok" : "neutra"}, PA=${putPAok ? putPAConfirmed ? "confirmada" : "sinal" : "sem gatilho"}, MACD=${macdBear ? "ok" : "neutro"}, Estoc\xE1stico=${stochBear ? "ok" : "neutro"}, ADV=${advBear ? "ok" : "neutro"}, Fluxo=${flowBear ? "ok" : "neutro"}, Scalper=${scalperBear ? "ok" : "neutro"}, Master=${masterBear ? "ok" : "neutro"}, Externa=${externalBear ? "ok" : "neutro"}.`);
  }
  if (playbooksCall.length > 0) reasons.push(`Playbooks CALL detectados: ${playbooksCall.join(", ")}.`);
  if (playbooksPut.length > 0) reasons.push(`Playbooks PUT detectados: ${playbooksPut.join(", ")}.`);
  let blocked = blockReasons.length > 0;
  let finalDirection = "WAIT";
  if (!blocked) {
    const callFast = [callMomentumOk, callBBok, callPAok, macdBull, stochBull, scalperBull, masterBull, advBull, flowBull, externalBull].filter(Boolean).length;
    const putFast = [putMomentumOk, putBBok, putPAok, macdBear, stochBear, scalperBear, masterBear, advBear, flowBear, externalBear].filter(Boolean).length;
    const callContext = [callTrendOk, hasStructure, hasBB, hasMacd, hasAdv, hasFlow].filter(Boolean).length;
    const putContext = [putTrendOk, hasStructure, hasBB, hasMacd, hasAdv, hasFlow].filter(Boolean).length;
    const noTradeChop = bbPercentB !== null && bbPercentB > 0.4 && bbPercentB < 0.6 && !callPAConfirmed && !putPAConfirmed && !macdBull && !macdBear;
    const weakConsensus = Math.abs(callScore - putScore) < 0.35;
    if (direction === "CALL") {
      const hasFastTrigger = callFast >= 2;
      const hasContext = callContext >= 1 || independentSupportCount >= 2;
      const hasPlaybook = playbooksCall.length >= 1;
      const strongContradiction = putTrendOk && putPAConfirmed && putBBok && oppositeCount >= 3;
      const softContradiction = oppositeCount >= Math.max(3, dominantCount);
      if (!hasFastTrigger && !hasPlaybook) blockReasons.push("CALL sem gatilho r\xE1pido suficiente (precisa de pelo menos 2 confirma\xE7\xF5es entre momentum/BB/PA/MACD/Estoc\xE1stico/Scalper/Master/ADV/Fluxo/Externa) ou playbook v\xE1lido.");
      if (!hasContext) blockReasons.push("CALL sem contexto m\xEDnimo (tend\xEAncia/estrutura/BB/MACD).");
      if (independentSupportCount < 2) blockReasons.push("Conflu\xEAncia independente insuficiente para CALL (m\xEDnimo 2 categorias).");
      if (strongContradiction) blockReasons.push("Contradi\xE7\xE3o forte contra CALL (tend\xEAncia/PA/BB opostos).");
      if (softContradiction) blockReasons.push("Muitos especialistas em dire\xE7\xE3o oposta para CALL.");
      if (regimeAvoid && !hasFastTrigger && playbooksCall.length < 2) blockReasons.push("Regime desfavor\xE1vel e sem gatilho r\xE1pido forte para CALL.");
      if (noTradeChop && weakConsensus && playbooksCall.length === 0) blockReasons.push("Zona de indecis\xE3o (meio da Bollinger + sem gatilho claro).");
      if (playbooksCall.length === 0 && callFast < 3) blockReasons.push("Nenhum playbook CALL forte detectado (ex.: tend\xEAncia+momentum, RSI+BB, EMA+RSI+MACD, breakout, rejei\xE7\xE3o).");
      if (blockReasons.length === 0) finalDirection = "CALL";
    } else if (direction === "PUT") {
      const hasFastTrigger = putFast >= 2;
      const hasContext = putContext >= 1 || independentSupportCount >= 2;
      const hasPlaybook = playbooksPut.length >= 1;
      const strongContradiction = callTrendOk && callPAConfirmed && callBBok && oppositeCount >= 3;
      const softContradiction = oppositeCount >= Math.max(3, dominantCount);
      if (!hasFastTrigger && !hasPlaybook) blockReasons.push("PUT sem gatilho r\xE1pido suficiente (precisa de pelo menos 2 confirma\xE7\xF5es entre momentum/BB/PA/MACD/Estoc\xE1stico/Scalper/Master/ADV/Fluxo/Externa) ou playbook v\xE1lido.");
      if (!hasContext) blockReasons.push("PUT sem contexto m\xEDnimo (tend\xEAncia/estrutura/BB/MACD).");
      if (independentSupportCount < 2) blockReasons.push("Conflu\xEAncia independente insuficiente para PUT (m\xEDnimo 2 categorias).");
      if (strongContradiction) blockReasons.push("Contradi\xE7\xE3o forte contra PUT (tend\xEAncia/PA/BB opostos).");
      if (softContradiction) blockReasons.push("Muitos especialistas em dire\xE7\xE3o oposta para PUT.");
      if (regimeAvoid && !hasFastTrigger && playbooksPut.length < 2) blockReasons.push("Regime desfavor\xE1vel e sem gatilho r\xE1pido forte para PUT.");
      if (noTradeChop && weakConsensus && playbooksPut.length === 0) blockReasons.push("Zona de indecis\xE3o (meio da Bollinger + sem gatilho claro).");
      if (playbooksPut.length === 0 && putFast < 3) blockReasons.push("Nenhum playbook PUT forte detectado (ex.: tend\xEAncia+momentum, RSI+BB, EMA+RSI+MACD, breakout, rejei\xE7\xE3o).");
      if (blockReasons.length === 0) finalDirection = "PUT";
    } else {
      const masterDir = masterSpec?.direction;
      const scalperDir = scalperSpec?.direction;
      if (masterDir && masterDir !== "WAIT" && scalperDir === masterDir) {
        const fastCount = masterDir === "CALL" ? callFast : putFast;
        const ctxCount = masterDir === "CALL" ? callContext : putContext;
        if (fastCount >= 3 && ctxCount >= 1 && oppositeCount <= 2) {
          finalDirection = masterDir;
          reasons.push(`Desempate r\xE1pido: Master + Scalper concordam em ${masterDir} com ${fastCount} gatilhos.`);
        } else {
          blockReasons.push("Sem dire\xE7\xE3o dominante entre os especialistas.");
        }
      } else {
        blockReasons.push("Sem dire\xE7\xE3o dominante entre os especialistas.");
      }
    }
  }
  blocked = blockReasons.length > 0 || finalDirection === "WAIT";
  if (finalDirection === "WAIT" && !reasons.some((r) => r.includes("WAIT"))) {
    reasons.push("Decis\xE3o final: WAIT (aguardar). Melhor n\xE3o operar sem conflu\xEAncia validada.");
  }
  const supportTotal = supportScore + opposeScore + neutralScore;
  const agreementRatio = supportTotal > 0 ? supportScore / supportTotal : 0;
  const conflictPenalty = oppositeCount * 6 + conflicts.length * 4 + (regimeAvoid ? 6 : 0);
  const qualityPenalty = clamp((40 - extraction.qualityScore) * 0.5, 0, 18) + (extraction.candles.length < 20 ? 6 : 0) + (extraction.marketType === "otc" ? 8 : 0);
  const alignmentBonus = (hasMaster ? 3 : 0) + (hasScalper ? 2 : 0) + (hasTrend ? 2 : 0) + (hasMomentum ? 1.5 : 0) + (hasPA ? 1.5 : 0) + (hasMacd ? 1 : 0) + (hasStoch ? 1 : 0) + (hasBB ? 1 : 0) + (hasFlow ? 1 : 0) + (hasExternal ? 2 : 0);
  const scoreGap = Math.abs(callScore - putScore);
  const gapBonus = clamp(scoreGap * 4, 0, 12);
  const playbookBonus = finalDirection === "CALL" ? Math.min(15, playbooksCall.length * 6) : finalDirection === "PUT" ? Math.min(15, playbooksPut.length * 6) : 0;
  const noPlaybookPenalty = finalDirection !== "WAIT" && (finalDirection === "CALL" && playbooksCall.length === 0 || finalDirection === "PUT" && playbooksPut.length === 0) ? 6 : 0;
  const adx14 = typeof regimeMeta.adx14 === "number" ? regimeMeta.adx14 : null;
  const chopPenalty = adx14 !== null && adx14 < 18 && independentSupportCount <= 3 ? 8 : 0;
  const weakGapPenalty = scoreGap < 0.6 ? 8 : scoreGap < 1 ? 4 : 0;
  let setupQuality = Math.round(
    22 + agreementRatio * 28 + independentSupportCount * 4.2 + alignmentBonus + gapBonus + playbookBonus + (finalDirection !== "WAIT" ? 10 : 0) - conflictPenalty - qualityPenalty - chopPenalty - weakGapPenalty - noPlaybookPenalty
  );
  setupQuality = clamp(setupQuality, 0, 99);
  if (blocked) setupQuality = Math.min(setupQuality, 55);
  if (!blocked && finalDirection !== "WAIT") {
    const minQuality = regimeAvoid ? 60 : 52;
    const minGap = regimeAvoid ? 1 : 0.75;
    if (setupQuality < minQuality || scoreGap < minGap) {
      blockReasons.push(`Sinal ${finalDirection} fraco ap\xF3s calibra\xE7\xE3o (qualidade ${setupQuality}/100, gap ${formatNum(scoreGap, 2)}). WAIT recomendado.`);
      finalDirection = "WAIT";
      blocked = true;
      setupQuality = Math.min(setupQuality, 50);
    }
  }
  const mlMeta = getMeta(ml?.meta);
  const pUp = typeof mlMeta.pUp === "number" ? mlMeta.pUp : null;
  const statisticalProbability = ml && ml.status === "ok" && pUp != null ? finalDirection === "CALL" ? pUp : finalDirection === "PUT" ? 1 - pUp : null : null;
  const confidenceLabel = statisticalProbability != null ? `Qualidade do setup ${setupQuality}/100; probabilidade estat\xEDstica do modelo local ${(statisticalProbability * 100).toFixed(1)}% (n\xE3o \xE9 garantia).` : `Qualidade do setup ${setupQuality}/100 (sem probabilidade estat\xEDstica validada).`;
  const masterOpportunity = typeof masterMeta.opportunityScore === "number" ? masterMeta.opportunityScore : null;
  let opportunityScore = masterOpportunity ?? clamp(Math.round(30 + setupQuality * 0.5 + independentSupportCount * 4 + dominantCount * 2), 0, 98);
  if (blocked) opportunityScore = Math.min(opportunityScore, 45);
  let signalSpeed = "LENTO";
  const hasFastTriggerSignal = finalDirection === "CALL" && [macdBull, stochBull, scalperBull, callPAok, callMomentumOk].filter(Boolean).length >= 2 || finalDirection === "PUT" && [macdBear, stochBear, scalperBear, putPAok, putMomentumOk].filter(Boolean).length >= 2;
  if (finalDirection !== "WAIT" && hasFastTriggerSignal && setupQuality >= 55) signalSpeed = "RAPIDO";
  else if (finalDirection !== "WAIT" && setupQuality >= 45) signalSpeed = "MODERADO";
  else signalSpeed = "LENTO";
  let entryWindow = null;
  let expirationSuggestion = null;
  let expirationBasis = null;
  let expirationMinutes = null;
  let expirationSeconds = null;
  let expirationAlt = null;
  let entryTimeExact = null;
  let entryTimeBasis = null;
  if (!blocked && finalDirection !== "WAIT") {
    entryWindow = extraction.timeframe === "M1" ? "Entrar na confirma\xE7\xE3o do pr\xF3ximo candle (M1). Evite entrar no candle em forma\xE7\xE3o." : extraction.timeframe === "M5" ? "Entrar na confirma\xE7\xE3o do pr\xF3ximo candle (M5). Evite entrar no candle em forma\xE7\xE3o." : "Entrar na confirma\xE7\xE3o do pr\xF3ximo candle fechado. Confirme o timeframe do gr\xE1fico antes da execu\xE7\xE3o.";
    const atr14 = typeof regimeMeta.atr14 === "number" ? regimeMeta.atr14 : null;
    const atrPct = atr14 !== null && price ? atr14 / Math.max(Math.abs(price), 1e-4) * 100 : null;
    const strong = setupQuality >= 70 && independentSupportCount >= 3;
    const medium = setupQuality >= 55 && independentSupportCount >= 2;
    if (strong && signalSpeed === "RAPIDO") {
      expirationSeconds = 30;
      expirationSuggestion = "30 segundos \u2014 sinal forte e r\xE1pido (conflu\xEAncia alta)";
      expirationAlt = "45 segundos (mais conservadora)";
    } else if (strong || medium && signalSpeed !== "LENTO") {
      expirationSeconds = 45;
      expirationSuggestion = "45 segundos \u2014 sinal bom com confirma\xE7\xE3o moderada";
      expirationAlt = "1 minuto (mais conservadora)";
    } else {
      expirationSeconds = 60;
      expirationSuggestion = "1 minuto \u2014 sinal moderado, melhor dar tempo para confirma\xE7\xE3o";
      expirationAlt = "45 segundos (mais agressiva)";
    }
    expirationMinutes = expirationSeconds ? expirationSeconds / 60 : null;
    expirationBasis = `Base: an\xE1lise das IAs (qualidade ${setupQuality}/100, conflu\xEAncia ${independentSupportCount}/10, velocidade ${signalSpeed}, volatilidade ${atrPct !== null ? formatNum(atrPct, 3) + "%" : "N/D"}).`;
    const entry = computeEntryTimeExact({
      now: input.analysisTime ?? /* @__PURE__ */ new Date(),
      timeframe: extraction.timeframe,
      signalSpeed
    });
    entryTimeExact = entry.entryTimeExact;
    entryTimeBasis = entry.basis;
    reasons.push(`Hor\xE1rio de entrada sugerido (${finalDirection}): ${entryTimeExact} (Bras\xEDlia). ${entryTimeBasis}`);
  }
  const masterExpMin = typeof masterMeta.expirationMinutes === "number" ? masterMeta.expirationMinutes : null;
  const masterExpAlt = typeof masterMeta.expirationAlt === "string" ? masterMeta.expirationAlt : null;
  if (!blocked && finalDirection !== "WAIT" && masterExpMin && !expirationMinutes) {
    expirationMinutes = masterExpMin;
    expirationSuggestion = `${masterExpMin} minuto(s) (sugest\xE3o da IA Master)`;
    expirationAlt = masterExpAlt;
  }
  const matchedPlaybooks = finalDirection === "CALL" ? playbooksCall : finalDirection === "PUT" ? playbooksPut : [];
  if (matchedPlaybooks.length > 0) {
    reasons.push(`Playbooks confirmados (${finalDirection}): ${matchedPlaybooks.join(", ")}.`);
  } else if (finalDirection !== "WAIT") {
    reasons.push(`Nenhum playbook cl\xE1ssico totalmente confirmado para ${finalDirection} (sinal baseado em conflu\xEAncia parcial).`);
  }
  const aiSummary = finalDirection === "WAIT" ? `Sem entrada clara agora. Melhor aguardar nova confirma\xE7\xE3o (${independentSupportCount}/10 conflu\xEAncias).` : `${finalDirection} detectado com ${independentSupportCount}/10 conflu\xEAncias, qualidade ${setupQuality}/100, modo ${signalSpeed}${matchedPlaybooks.length ? `, playbooks: ${matchedPlaybooks.join("+")}` : ""}. Entrada: ${entryTimeExact || "N/D"}.`;
  for (const w of softWarnings) reasons.push(`Aviso: ${w}`);
  const consensus = {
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
    entryTimeBasis
  };
  return consensus;
}

// src/lib/engine/optionalModels.ts
function getSmolVLMStatus() {
  const hasWebGPU = typeof navigator !== "undefined" && "gpu" in navigator;
  const hasWasm = typeof WebAssembly !== "undefined";
  return {
    id: "smolvlm",
    available: false,
    loaded: false,
    reason: "Modelo visual opcional n\xE3o carregado (nenhum runtime/modelo local configurado).",
    details: [
      "Reposit\xF3rio alvo: https://huggingface.co/HuggingFaceTB/SmolVLM-256M-Instruct",
      `WebGPU dispon\xEDvel no navegador: ${hasWebGPU ? "sim" : "n\xE3o"}.`,
      `WebAssembly dispon\xEDvel: ${hasWasm ? "sim" : "n\xE3o"}.`,
      "Integra\xE7\xE3o prevista: Transformers.js + ONNX Runtime Web (WebGPU/WASM) com carregamento sob demanda.",
      "Por padr\xE3o fica desativado para n\xE3o bloquear a an\xE1lise principal e n\xE3o depender de download externo."
    ]
  };
}
function getChronosStatus(candles) {
  const hasSeries = candles.length >= 64;
  return {
    id: "chronos",
    available: false,
    loaded: false,
    reason: "Modelo de s\xE9rie temporal opcional n\xE3o integrado ao runtime local.",
    details: [
      "Reposit\xF3rio alvo: https://huggingface.co/amazon/chronos-2",
      `S\xE9rie OHLC estruturada dispon\xEDvel: ${hasSeries ? `sim (${candles.length} candles)` : `insuficiente (${candles.length} candles)`}.`,
      "Chronos-2 requer runtime compat\xEDvel para infer\xEAncia de s\xE9ries temporais (normalmente Python/modelo dedicado).",
      "N\xE3o \xE9 executado sobre imagem PNG; s\xF3 pode ser usado com dados OHLC estruturados.",
      "Mantido como adaptador opcional/desacoplado; o motor principal funciona sem ele."
    ]
  };
}
async function analyzeWithSmolVLM(_imageDataUrl) {
  const status = getSmolVLMStatus();
  return {
    id: "smolvlm",
    name: "IA Visual Opcional \u2014 SmolVLM-256M",
    role: "Interpreta\xE7\xE3o visual secund\xE1ria (opcional, n\xE3o bloqueante)",
    status: "unavailable",
    direction: "WAIT",
    technicalConfidence: 0,
    dataQuality: 0,
    evidences: status.details.map((d) => ({ label: "Status", value: d })),
    missing: [status.reason],
    justification: `${status.reason} Este m\xF3dulo n\xE3o emite confirma\xE7\xE3o financeira.`,
    meta: { optional: true, model: "HuggingFaceTB/SmolVLM-256M-Instruct" }
  };
}
async function analyzeWithChronos(candles) {
  const status = getChronosStatus(candles);
  return {
    id: "chronos",
    name: "IA Temporal Opcional \u2014 Chronos-2",
    role: "Previs\xE3o probabil\xEDstica de s\xE9rie temporal (opcional, n\xE3o bloqueante)",
    status: "unavailable",
    direction: "WAIT",
    technicalConfidence: 0,
    dataQuality: candles.length >= 64 ? 60 : 20,
    evidences: status.details.map((d) => ({ label: "Status", value: d })),
    missing: [status.reason],
    justification: `${status.reason} Quando integrado, deve receber OHLC estruturado (n\xE3o imagem).`,
    meta: { optional: true, model: "amazon/chronos-2", candles: candles.length }
  };
}

// src/lib/engine/macd.ts
function analyzeMacd(candles) {
  const closes = candles.map((c) => c.close);
  const series = macd(closes, 12, 26, 9);
  const last = series[series.length - 1] ?? null;
  const prev = series[series.length - 2] ?? null;
  const prev2 = series[series.length - 3] ?? null;
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (!last) {
    missing.push("MACD indispon\xEDvel (poucos candles para EMA 12/26/9).");
    return {
      series,
      result: {
        id: "macd",
        name: "IA 09 \u2013 MACD",
        role: "Converg\xEAncia/diverg\xEAncia de m\xE9dias (MACD, sinal e histograma)",
        status: "blocked",
        direction: "WAIT",
        technicalConfidence: 0,
        dataQuality: Math.min(40, Math.round(candles.length / 40 * 100)),
        evidences,
        missing,
        justification: "MACD n\xE3o p\xF4de ser calculado com seguran\xE7a."
      }
    };
  }
  evidences.push({ label: "MACD", value: formatNum(last.macd, 5) });
  evidences.push({ label: "Sinal", value: formatNum(last.signal, 5) });
  evidences.push({ label: "Histograma", value: formatNum(last.histogram, 5) });
  if (prev) evidences.push({ label: "Histograma anterior", value: formatNum(prev.histogram, 5) });
  let bull = 0;
  let bear = 0;
  if (prev) {
    const delta = last.histogram - prev.histogram;
    if (last.histogram > 0 && delta > 0) {
      bull += 1.5;
      reasons.push("Histograma MACD positivo e crescente (momentum comprador acelerando).");
    } else if (last.histogram > 0 && delta < 0) {
      bull += 0.4;
      reasons.push("Histograma MACD positivo, mas perdendo for\xE7a.");
    } else if (last.histogram < 0 && delta < 0) {
      bear += 1.5;
      reasons.push("Histograma MACD negativo e caindo (momentum vendedor acelerando).");
    } else if (last.histogram < 0 && delta > 0) {
      bear += 0.4;
      reasons.push("Histograma MACD negativo, mas perdendo for\xE7a de queda.");
    }
    if (prev.histogram <= 0 && last.histogram > 0) {
      bull += 2;
      reasons.push("Cruzamento bullish do MACD (histograma cruzou para cima do zero).");
    }
    if (prev.histogram >= 0 && last.histogram < 0) {
      bear += 2;
      reasons.push("Cruzamento bearish do MACD (histograma cruzou para baixo do zero).");
    }
    if (prev.macd <= prev.signal && last.macd > last.signal) {
      bull += 1.2;
      reasons.push("Linha MACD cruzou acima da linha de sinal.");
    }
    if (prev.macd >= prev.signal && last.macd < last.signal) {
      bear += 1.2;
      reasons.push("Linha MACD cruzou abaixo da linha de sinal.");
    }
  }
  if (last.macd > 0 && last.signal > 0) {
    bull += 0.4;
    reasons.push("MACD e sinal acima de zero (vi\xE9s comprador).");
  }
  if (last.macd < 0 && last.signal < 0) {
    bear += 0.4;
    reasons.push("MACD e sinal abaixo de zero (vi\xE9s vendedor).");
  }
  if (prev && prev2) {
    const d1 = prev.histogram - prev2.histogram;
    const d2 = last.histogram - prev.histogram;
    if (d2 > 0 && d1 > 0) {
      bull += 0.5;
      reasons.push("Acelera\xE7\xE3o positiva do histograma por 2 barras.");
    }
    if (d2 < 0 && d1 < 0) {
      bear += 0.5;
      reasons.push("Acelera\xE7\xE3o negativa do histograma por 2 barras.");
    }
  }
  const diff = Math.abs(bull - bear);
  let direction = "WAIT";
  if (diff < 0.6) {
    direction = "WAIT";
    reasons.push("MACD sem vantagem direcional clara no momento.");
  } else if (bull > bear) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  const dataQuality = clamp(Math.round(candles.length >= 60 ? 95 : candles.length >= 40 ? 75 : 45), 0, 100);
  const technicalConfidence = clamp(Math.round(45 + diff * 12 + (dataQuality - 50) * 0.1), 0, 93);
  return {
    series,
    result: {
      id: "macd",
      name: "IA 09 \u2013 MACD",
      role: "MACD (12,26,9), cruzamentos, histograma e acelera\xE7\xE3o",
      status: "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { macd: last.macd, signal: last.signal, histogram: last.histogram, bull, bear }
    }
  };
}

// src/lib/engine/stochastic.ts
function analyzeStochastic(candles) {
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const closes = candles.map((c) => c.close);
  const series = stochastic(highs, lows, closes, 14, 3, 3);
  const last = series[series.length - 1] ?? null;
  const prev = series[series.length - 2] ?? null;
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (!last) {
    missing.push("Estoc\xE1stico indispon\xEDvel (poucos candles).");
    return {
      series,
      result: {
        id: "stochastic",
        name: "IA 10 \u2013 Estoc\xE1stico",
        role: "Estoc\xE1stico (14,3,3) para sobrecompra/sobrevenda e cruzamentos r\xE1pidos",
        status: "blocked",
        direction: "WAIT",
        technicalConfidence: 0,
        dataQuality: Math.min(40, Math.round(candles.length / 25 * 100)),
        evidences,
        missing,
        justification: "Estoc\xE1stico n\xE3o p\xF4de ser calculado com seguran\xE7a."
      }
    };
  }
  evidences.push({ label: "%K", value: formatNum(last.k, 2) });
  evidences.push({ label: "%D", value: formatNum(last.d, 2) });
  if (prev) {
    evidences.push({ label: "%K anterior", value: formatNum(prev.k, 2) });
    evidences.push({ label: "%D anterior", value: formatNum(prev.d, 2) });
  }
  let bull = 0;
  let bear = 0;
  const inOversold = last.k < 20 || last.d < 20;
  const inOverbought = last.k > 80 || last.d > 80;
  const leavingOversold = prev ? (prev.k <= 20 || prev.d <= 20) && (last.k > prev.k && last.k > last.d) : false;
  const leavingOverbought = prev ? (prev.k >= 80 || prev.d >= 80) && (last.k < prev.k && last.k < last.d) : false;
  if (inOversold) {
    reasons.push("Estoc\xE1stico em regi\xE3o de sobrevenda (<20).");
    evidences.push({ label: "Zona", value: "Sobrevenda" });
  } else if (inOverbought) {
    reasons.push("Estoc\xE1stico em regi\xE3o de sobrecompra (>80).");
    evidences.push({ label: "Zona", value: "Sobrecompra" });
  } else {
    evidences.push({ label: "Zona", value: "Neutra" });
  }
  if (leavingOversold) {
    bull += 2.2;
    reasons.push("Estoc\xE1stico saindo da sobrevenda com cruzamento para cima (%K cruzou %D) \u2014 gatilho r\xE1pido de CALL.");
  }
  if (leavingOverbought) {
    bear += 2.2;
    reasons.push("Estoc\xE1stico saindo da sobrecompra com cruzamento para baixo (%K cruzou %D) \u2014 gatilho r\xE1pido de PUT.");
  }
  if (prev) {
    if (prev.k <= prev.d && last.k > last.d && last.k < 80) {
      bull += 1.2;
      reasons.push("Cruzamento bullish %K acima de %D.");
    }
    if (prev.k >= prev.d && last.k < last.d && last.k > 20) {
      bear += 1.2;
      reasons.push("Cruzamento bearish %K abaixo de %D.");
    }
    if (last.k > prev.k) {
      bull += 0.3;
      reasons.push("%K subindo.");
    }
    if (last.k < prev.k) {
      bear += 0.3;
      reasons.push("%K caindo.");
    }
  }
  if (!inOversold && !inOverbought) {
    if (last.k > last.d && last.k > 50) {
      bull += 0.5;
      reasons.push("Estoc\xE1stico acima de 50 com %K > %D (press\xE3o compradora).");
    }
    if (last.k < last.d && last.k < 50) {
      bear += 0.5;
      reasons.push("Estoc\xE1stico abaixo de 50 com %K < %D (press\xE3o vendedora).");
    }
  }
  if (last.k < 10 && prev && last.k > prev.k) {
    bull += 0.8;
    reasons.push("Rejei\xE7\xE3o extrema em sobrevenda profunda (revers\xE3o r\xE1pida poss\xEDvel).");
  }
  if (last.k > 90 && prev && last.k < prev.k) {
    bear += 0.8;
    reasons.push("Rejei\xE7\xE3o extrema em sobrecompra profunda (revers\xE3o r\xE1pida poss\xEDvel).");
  }
  const diff = Math.abs(bull - bear);
  let direction = "WAIT";
  if (diff < 0.6) {
    direction = "WAIT";
    reasons.push("Estoc\xE1stico sem gatilho direcional claro.");
  } else if (bull > bear) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  const dataQuality = clamp(Math.round(candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 45), 0, 100);
  const technicalConfidence = clamp(Math.round(44 + diff * 12 + (dataQuality - 50) * 0.1), 0, 94);
  return {
    series,
    result: {
      id: "stochastic",
      name: "IA 10 \u2013 Estoc\xE1stico",
      role: "Estoc\xE1stico (14,3,3), cruzamentos e zonas extremas para entrada r\xE1pida",
      status: "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { k: last.k, d: last.d, bull, bear, inOversold, inOverbought }
    }
  };
}

// src/lib/engine/scalper.ts
function analyzeScalper(candles) {
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (candles.length < 12) {
    return {
      result: {
        id: "scalper",
        name: "IA 11 \u2013 Scalper R\xE1pido",
        role: "Leitura r\xE1pida de micro-tend\xEAncia (EMA 9/21, RSI 7, momentum e candle atual)",
        status: "blocked",
        direction: "WAIT",
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing: ["Poucos candles para an\xE1lise r\xE1pida."],
        justification: "Dados insuficientes para o m\xF3dulo scalper."
      }
    };
  }
  const closes = candles.map((c) => c.close);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const prev2 = candles[candles.length - 3];
  const recent3 = candles.slice(-3);
  const recent5 = candles.slice(-5);
  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const rsi7 = rsi(closes, 7);
  const bb = bollingerBands(closes, 20, 2);
  const e9 = lastValue(ema9);
  const e9Prev = prevValue(ema9, 1);
  const e21 = lastValue(ema21);
  const e21Prev = prevValue(ema21, 1);
  const r7 = lastValue(rsi7);
  const r7Prev = prevValue(rsi7, 1);
  const bbLast = bb[bb.length - 1] ?? null;
  const microSlope = linearRegressionSlope(closes, Math.min(8, closes.length));
  const roc3 = roc(closes, 3);
  const roc3Last = lastValue(roc3);
  let bull = 0;
  let bear = 0;
  if (e9 !== null && e21 !== null) {
    evidences.push({ label: "EMA 9", value: formatNum(e9, 4) });
    evidences.push({ label: "EMA 21", value: formatNum(e21, 4) });
    if (e9 > e21) {
      bull += 1;
      reasons.push("EMA 9 acima da EMA 21 (micro-tend\xEAncia de alta).");
    } else if (e9 < e21) {
      bear += 1;
      reasons.push("EMA 9 abaixo da EMA 21 (micro-tend\xEAncia de baixa).");
    }
    if (e9Prev !== null && e21Prev !== null) {
      if (e9Prev <= e21Prev && e9 > e21) {
        bull += 1.8;
        reasons.push("Cruzamento r\xE1pido bullish EMA 9 x EMA 21 (gatilho de CALL).");
      }
      if (e9Prev >= e21Prev && e9 < e21) {
        bear += 1.8;
        reasons.push("Cruzamento r\xE1pido bearish EMA 9 x EMA 21 (gatilho de PUT).");
      }
    }
    if (last.close > e9 && e9 > e21) {
      bull += 0.5;
      reasons.push("Pre\xE7o acima da EMA 9 em alinhamento comprador.");
    }
    if (last.close < e9 && e9 < e21) {
      bear += 0.5;
      reasons.push("Pre\xE7o abaixo da EMA 9 em alinhamento vendedor.");
    }
  } else {
    missing.push("EMA 9/21 indispon\xEDvel para leitura r\xE1pida.");
  }
  if (r7 !== null) {
    evidences.push({ label: "RSI 7", value: formatNum(r7, 2) });
    if (r7Prev !== null) {
      if (r7Prev < 35 && r7 > r7Prev) {
        bull += 1.4;
        reasons.push("RSI 7 saindo de zona baixa (recupera\xE7\xE3o r\xE1pida para CALL).");
      }
      if (r7Prev > 65 && r7 < r7Prev) {
        bear += 1.4;
        reasons.push("RSI 7 saindo de zona alta (queda r\xE1pida para PUT).");
      }
      if (r7 > r7Prev && r7 >= 45 && r7 <= 70) {
        bull += 0.4;
        reasons.push("RSI 7 subindo em zona favor\xE1vel.");
      }
      if (r7 < r7Prev && r7 <= 55 && r7 >= 30) {
        bear += 0.4;
        reasons.push("RSI 7 caindo em zona favor\xE1vel.");
      }
    }
    if (r7 > 75) {
      reasons.push("RSI 7 em sobrecompra extrema (cautela para CALL).");
      if (directionHint(r7, r7Prev) !== "up") bear += 0.3;
    }
    if (r7 < 25) {
      reasons.push("RSI 7 em sobrevenda extrema (cautela para PUT).");
      if (directionHint(r7, r7Prev) !== "down") bull += 0.3;
    }
  } else {
    missing.push("RSI 7 indispon\xEDvel.");
  }
  if (microSlope !== null) {
    evidences.push({ label: "Inclina\xE7\xE3o micro (8 candles)", value: formatNum(microSlope, 6) });
    if (microSlope > 4e-4) {
      bull += 0.7;
      reasons.push("Micro-tend\xEAncia inclinada para cima.");
    } else if (microSlope < -4e-4) {
      bear += 0.7;
      reasons.push("Micro-tend\xEAncia inclinada para baixo.");
    }
  }
  if (roc3Last !== null) {
    evidences.push({ label: "ROC 3", value: `${formatNum(roc3Last, 3)}%` });
    if (roc3Last > 0.05) {
      bull += 0.5;
      reasons.push("ROC(3) positivo (press\xE3o compradora recente).");
    }
    if (roc3Last < -0.05) {
      bear += 0.5;
      reasons.push("ROC(3) negativo (press\xE3o vendedora recente).");
    }
  }
  const lastBodyPct = last.range > 0 ? last.body / last.range : 0;
  evidences.push({ label: "\xDAltimo candle", value: `${last.color.toUpperCase()} corpo ${formatNum(lastBodyPct * 100, 1)}%` });
  if (last.color === "green" && lastBodyPct >= 0.55) {
    bull += 0.8;
    reasons.push("\xDAltimo candle verde de for\xE7a (corpo dominante).");
  }
  if (last.color === "red" && lastBodyPct >= 0.55) {
    bear += 0.8;
    reasons.push("\xDAltimo candle vermelho de for\xE7a (corpo dominante).");
  }
  if (last.color === "green" && last.lowerWick > last.body * 0.8) {
    bull += 0.5;
    reasons.push("Rejei\xE7\xE3o inferior no \xFAltimo candle (pavio comprador).");
  }
  if (last.color === "red" && last.upperWick > last.body * 0.8) {
    bear += 0.5;
    reasons.push("Rejei\xE7\xE3o superior no \xFAltimo candle (pavio vendedor).");
  }
  const green3 = recent3.filter((c) => c.color === "green").length;
  const red3 = recent3.filter((c) => c.color === "red").length;
  evidences.push({ label: "\xDAltimos 3 candles", value: `${green3} verdes / ${red3} vermelhos` });
  if (green3 >= 2 && last.color === "green") {
    bull += 0.6;
    reasons.push("Sequ\xEAncia recente favor\xE1vel a CALL (maioria verde).");
  }
  if (red3 >= 2 && last.color === "red") {
    bear += 0.6;
    reasons.push("Sequ\xEAncia recente favor\xE1vel a PUT (maioria vermelha).");
  }
  const green5 = recent5.filter((c) => c.color === "green").length;
  const red5 = recent5.filter((c) => c.color === "red").length;
  if (green5 >= 4) {
    bull += 0.4;
    reasons.push("Press\xE3o compradora dominante nos \xFAltimos 5 candles.");
  }
  if (red5 >= 4) {
    bear += 0.4;
    reasons.push("Press\xE3o vendedora dominante nos \xFAltimos 5 candles.");
  }
  if (bbLast) {
    const pb = bbLast.percentB;
    evidences.push({ label: "BB %B (r\xE1pido)", value: formatNum(pb, 3) });
    if (pb <= 0.15 && last.close > prev.close) {
      bull += 0.8;
      reasons.push("Pre\xE7o reagindo na regi\xE3o inferior da Bollinger (%B baixo) \u2014 oportunidade de CALL.");
    }
    if (pb >= 0.85 && last.close < prev.close) {
      bear += 0.8;
      reasons.push("Pre\xE7o reagindo na regi\xE3o superior da Bollinger (%B alto) \u2014 oportunidade de PUT.");
    }
  }
  if (prev2) {
    if (prev.color === "red" && last.color === "green" && last.close >= prev.open && last.open <= prev.close) {
      bull += 1;
      reasons.push("Engolfo de alta no candle atual/anterior (gatilho r\xE1pido).");
    }
    if (prev.color === "green" && last.color === "red" && last.close <= prev.open && last.open >= prev.close) {
      bear += 1;
      reasons.push("Engolfo de baixa no candle atual/anterior (gatilho r\xE1pido).");
    }
  }
  const diff = Math.abs(bull - bear);
  let direction = "WAIT";
  if (diff < 0.8) {
    direction = "WAIT";
    reasons.push("Micro-sinal insuficiente para entrada r\xE1pida.");
  } else if (bull > bear) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  const dataQuality = clamp(Math.round(candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 50), 0, 100);
  const technicalConfidence = clamp(Math.round(46 + diff * 10 + (dataQuality - 50) * 0.1), 0, 94);
  return {
    result: {
      id: "scalper",
      name: "IA 11 \u2013 Scalper R\xE1pido",
      role: "Detec\xE7\xE3o r\xE1pida de oportunidade (EMA 9/21, RSI 7, ROC, sequ\xEAncia de candles)",
      status: "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { bull, bear, ema9: e9, ema21: e21, rsi7: r7, microSlope, roc3: roc3Last }
    }
  };
}
function directionHint(curr, prev) {
  if (prev === null) return "flat";
  if (curr > prev + 0.2) return "up";
  if (curr < prev - 0.2) return "down";
  return "flat";
}

// src/lib/engine/masterDecision.ts
function analyzeMasterDecision(candles) {
  const evidences = [];
  const missing = [];
  const reasons = [];
  if (candles.length < 15) {
    return {
      expirationMinutes: null,
      expirationAlt: null,
      signalSpeed: "LENTO",
      opportunityScore: 0,
      result: {
        id: "master",
        name: "IA 12 \u2013 Master Decision (Conflu\xEAncia)",
        role: "IA mestre que combina tend\xEAncia, momentum, volatilidade e padr\xE3o para decis\xE3o final",
        status: "blocked",
        direction: "WAIT",
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing: ["Poucos candles para decis\xE3o mestre."],
        justification: "Dados insuficientes para o motor mestre."
      }
    };
  }
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const ema9 = ema(closes, 9);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const e9 = lastValue(ema9);
  const e20 = lastValue(ema20);
  const e50 = lastValue(ema50);
  const rsi14 = rsi(closes, 14);
  const r7series = rsi(closes, 7);
  const r14 = lastValue(rsi14);
  const r14p = prevValue(rsi14, 1);
  const r7 = lastValue(r7series);
  const r7p = prevValue(r7series, 1);
  const macdSeries = macd(closes, 12, 26, 9);
  const m = macdSeries[macdSeries.length - 1] ?? null;
  const mp = macdSeries[macdSeries.length - 2] ?? null;
  const stoch = stochastic(highs, lows, closes, 14, 3, 3);
  const st = stoch[stoch.length - 1] ?? null;
  const stp = stoch[stoch.length - 2] ?? null;
  const bb = bollingerBands(closes, 20, 2);
  const bbLast = bb[bb.length - 1] ?? null;
  const atr14 = lastValue(atr(highs, lows, closes, 14));
  const adx14 = lastValue(adx(highs, lows, closes, 14));
  const slope8 = linearRegressionSlope(closes, Math.min(8, closes.length));
  const slope20 = linearRegressionSlope(closes, Math.min(20, closes.length));
  let bull = 0;
  let bear = 0;
  const tags = [];
  if (e9 !== null && e20 !== null && e50 !== null) {
    if (e9 > e20 && e20 > e50) {
      bull += 1.5;
      tags.push("tend\xEAncia alta alinhada (EMA9>20>50)");
    } else if (e9 < e20 && e20 < e50) {
      bear += 1.5;
      tags.push("tend\xEAncia baixa alinhada (EMA9<20<50)");
    } else if (e9 > e20) {
      bull += 0.5;
      tags.push("micro-alta EMA9>20");
    } else if (e9 < e20) {
      bear += 0.5;
      tags.push("micro-baixa EMA9<20");
    }
    evidences.push({ label: "Alinhamento EMAs", value: e9 > e20 && e20 > e50 ? "Alta" : e9 < e20 && e20 < e50 ? "Baixa" : "Misto" });
  } else {
    missing.push("EMAs insuficientes para alinhamento completo.");
  }
  if (e20 !== null) {
    if (last.close > e20) bull += 0.4;
    else bear += 0.4;
  }
  if (slope8 !== null) {
    if (slope8 > 3e-4) {
      bull += 0.6;
      reasons.push("Inclina\xE7\xE3o curta para cima.");
    } else if (slope8 < -3e-4) {
      bear += 0.6;
      reasons.push("Inclina\xE7\xE3o curta para baixo.");
    }
  }
  if (slope20 !== null) {
    if (slope20 > 4e-4) {
      bull += 0.4;
    } else if (slope20 < -4e-4) {
      bear += 0.4;
    }
  }
  if (r14 !== null) {
    evidences.push({ label: "RSI 14", value: formatNum(r14, 2) });
    if (r14p !== null) {
      if (r14p <= 35 && r14 > r14p) {
        bull += 1.2;
        reasons.push("RSI 14 recuperando de zona baixa.");
        tags.push("RSI recuperando");
      }
      if (r14p >= 65 && r14 < r14p) {
        bear += 1.2;
        reasons.push("RSI 14 caindo de zona alta.");
        tags.push("RSI rejeitando");
      }
    }
    if (r14 >= 50 && r14 <= 70) {
      bull += 0.3;
    }
    if (r14 <= 50 && r14 >= 30) {
      bear += 0.3;
    }
  }
  if (r7 !== null && r7p !== null) {
    if (r7 > r7p && r7 < 75) {
      bull += 0.4;
    }
    if (r7 < r7p && r7 > 25) {
      bear += 0.4;
    }
  }
  if (m) {
    evidences.push({ label: "MACD histograma", value: formatNum(m.histogram, 5) });
    if (m.histogram > 0) bull += 0.5;
    else bear += 0.5;
    if (mp) {
      if (mp.histogram <= 0 && m.histogram > 0) {
        bull += 1.4;
        reasons.push("Cruzamento MACD bullish.");
        tags.push("MACD cruzou pra cima");
      }
      if (mp.histogram >= 0 && m.histogram < 0) {
        bear += 1.4;
        reasons.push("Cruzamento MACD bearish.");
        tags.push("MACD cruzou pra baixo");
      }
      if (m.histogram > mp.histogram) bull += 0.3;
      if (m.histogram < mp.histogram) bear += 0.3;
    }
  } else {
    missing.push("MACD indispon\xEDvel.");
  }
  if (st) {
    evidences.push({ label: "Estoc\xE1stico %K/%D", value: `${formatNum(st.k, 1)} / ${formatNum(st.d, 1)}` });
    if (stp) {
      if (stp.k <= stp.d && st.k > st.d && st.k < 85) {
        bull += 1;
        reasons.push("Cruzamento estoc\xE1stico bullish.");
        tags.push("stoch cruzou pra cima");
      }
      if (stp.k >= stp.d && st.k < st.d && st.k > 15) {
        bear += 1;
        reasons.push("Cruzamento estoc\xE1stico bearish.");
        tags.push("stoch cruzou pra baixo");
      }
    }
    if (st.k < 20 && st.k > (stp?.k ?? st.k - 1)) {
      bull += 0.6;
      reasons.push("Estoc\xE1stico saindo de sobrevenda.");
    }
    if (st.k > 80 && st.k < (stp?.k ?? st.k + 1)) {
      bear += 0.6;
      reasons.push("Estoc\xE1stico saindo de sobrecompra.");
    }
  } else {
    missing.push("Estoc\xE1stico indispon\xEDvel.");
  }
  if (bbLast) {
    evidences.push({ label: "BB %B", value: formatNum(bbLast.percentB, 3) });
    if (bbLast.percentB <= 0.15 && last.close > prev.close) {
      bull += 0.9;
      reasons.push("Rea\xE7\xE3o na banda inferior de Bollinger.");
      tags.push("rea\xE7\xE3o banda inferior");
    }
    if (bbLast.percentB >= 0.85 && last.close < prev.close) {
      bear += 0.9;
      reasons.push("Rejei\xE7\xE3o na banda superior de Bollinger.");
      tags.push("rejei\xE7\xE3o banda superior");
    }
    if (bbLast.percentB > 0.55 && bbLast.percentB < 0.95 && last.close > prev.close) bull += 0.2;
    if (bbLast.percentB < 0.45 && bbLast.percentB > 0.05 && last.close < prev.close) bear += 0.2;
  }
  const lastBodyPct = last.range > 0 ? last.body / last.range : 0;
  if (last.color === "green" && lastBodyPct > 0.55) {
    bull += 0.7;
    reasons.push("Candle atual verde de for\xE7a.");
  }
  if (last.color === "red" && lastBodyPct > 0.55) {
    bear += 0.7;
    reasons.push("Candle atual vermelho de for\xE7a.");
  }
  if (prev.color === "red" && last.color === "green" && last.close >= prev.open) {
    bull += 0.9;
    reasons.push("Engolfo de alta recente.");
    tags.push("engolfo alta");
  }
  if (prev.color === "green" && last.color === "red" && last.close <= prev.open) {
    bear += 0.9;
    reasons.push("Engolfo de baixa recente.");
    tags.push("engolfo baixa");
  }
  if (last.lowerWick > last.body * 1.5 && last.close > last.open) {
    bull += 0.5;
    reasons.push("Rejei\xE7\xE3o inferior no candle atual.");
  }
  if (last.upperWick > last.body * 1.5 && last.close < last.open) {
    bear += 0.5;
    reasons.push("Rejei\xE7\xE3o superior no candle atual.");
  }
  const last3 = candles.slice(-3);
  const green3 = last3.filter((c) => c.color === "green").length;
  const red3 = last3.filter((c) => c.color === "red").length;
  if (green3 >= 2 && last.close > candles[candles.length - 3].close) {
    bull += 0.5;
    reasons.push("Sequ\xEAncia de 3 candles favorece alta.");
  }
  if (red3 >= 2 && last.close < candles[candles.length - 3].close) {
    bear += 0.5;
    reasons.push("Sequ\xEAncia de 3 candles favorece baixa.");
  }
  if (green3 === 3) {
    bull += 0.3;
    tags.push("3 candles verdes");
  }
  if (red3 === 3) {
    bear += 0.3;
    tags.push("3 candles vermelhos");
  }
  let regimeLabel = "Indefinido";
  if (adx14 !== null) {
    evidences.push({ label: "ADX 14", value: formatNum(adx14, 2) });
    if (adx14 >= 25) {
      reasons.push(`ADX ${formatNum(adx14, 1)} indica tend\xEAncia com for\xE7a.`);
      regimeLabel = "Tend\xEAncia";
    } else if (adx14 < 18) {
      reasons.push(`ADX ${formatNum(adx14, 1)} indica mercado lateral/fraco.`);
      regimeLabel = "Lateral";
    } else {
      regimeLabel = "Transi\xE7\xE3o";
    }
  }
  if (atr14 !== null) {
    const atrPct2 = atr14 / Math.max(Math.abs(last.close), 1e-4) * 100;
    evidences.push({ label: "ATR 14 (%)", value: `${formatNum(atrPct2, 3)}%` });
  }
  const total = bull + bear;
  const diff = Math.abs(bull - bear);
  const dominance = total > 0 ? diff / total : 0;
  let direction = "WAIT";
  if (diff < 0.8) {
    direction = "WAIT";
    reasons.push("Conflu\xEAncia insuficiente para sinal mestre.");
  } else if (bull > bear) {
    direction = "CALL";
  } else {
    direction = "PUT";
  }
  const rawOpportunity = 35 + diff * 8 + dominance * 25 + tags.length * 3;
  const opportunityScore = clamp(Math.round(rawOpportunity), 0, 98);
  let signalSpeed = "MODERADO";
  const hasFastTrigger = tags.some((t) => /cruzou|engolfo|reação banda|rejeição banda|RSI recuperando|RSI rejeitando/.test(t));
  if (hasFastTrigger && diff >= 2) signalSpeed = "RAPIDO";
  else if (diff < 1.5) signalSpeed = "LENTO";
  let expirationMinutes = null;
  let expirationAlt = null;
  const atrPct = atr14 !== null ? atr14 / Math.max(Math.abs(last.close), 1e-4) * 100 : null;
  const strongSignal = diff >= 2.5 && dominance >= 0.35;
  const mediumSignal = diff >= 1.2;
  if (direction !== "WAIT") {
    if (strongSignal && (atrPct ?? 0) >= 0.08) {
      expirationMinutes = 1;
      expirationAlt = "2 minutos (alternativa conservadora)";
      reasons.push("Expira\xE7\xE3o sugerida: 1 minuto (sinal forte + volatilidade suficiente).");
    } else if (strongSignal) {
      expirationMinutes = 2;
      expirationAlt = "1 minuto (agressiva) / 5 minutos (conservadora)";
      reasons.push("Expira\xE7\xE3o sugerida: 2 minutos (sinal forte, volatilidade moderada).");
    } else if (mediumSignal) {
      expirationMinutes = 5;
      expirationAlt = "2 minutos (apenas se houver confirma\xE7\xE3o adicional)";
      reasons.push("Expira\xE7\xE3o sugerida: 5 minutos (sinal moderado, melhor dar tempo ao movimento).");
    } else {
      expirationMinutes = 5;
      expirationAlt = "Aguardar confirma\xE7\xE3o";
      reasons.push("Expira\xE7\xE3o sugerida: 5 minutos (sinal fraco, priorizar confirma\xE7\xE3o).");
    }
  }
  evidences.push({ label: "Pontua\xE7\xE3o CALL", value: formatNum(bull, 2) });
  evidences.push({ label: "Pontua\xE7\xE3o PUT", value: formatNum(bear, 2) });
  evidences.push({ label: "Oportunidade", value: `${opportunityScore}/100` });
  evidences.push({ label: "Velocidade", value: signalSpeed });
  evidences.push({ label: "Tags de conflu\xEAncia", value: tags.length > 0 ? tags.slice(0, 6).join(", ") : "nenhuma" });
  const dataQuality = clamp(Math.round(candles.length >= 60 ? 96 : candles.length >= 30 ? 78 : 55) - missing.length * 6, 0, 100);
  const technicalConfidence = clamp(Math.round(48 + diff * 9 + dominance * 15 + (dataQuality - 50) * 0.1), 0, 96);
  return {
    expirationMinutes,
    expirationAlt,
    signalSpeed,
    opportunityScore,
    result: {
      id: "master",
      name: "IA 12 \u2013 Master Decision (Conflu\xEAncia)",
      role: "IA mestre que combina tend\xEAncia, momentum, volatilidade e padr\xE3o para decis\xE3o final",
      status: "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { bull, bear, diff, dominance, regimeLabel, tags, adx14, atr14, slope8, slope20, expirationMinutes, expirationAlt, signalSpeed, opportunityScore }
    }
  };
}

// src/lib/engine/advancedMomentum.ts
function analyzeAdvancedMomentum(candles) {
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const closes = candles.map((c) => c.close);
  const cciSeries = cci(highs, lows, closes, 20);
  const wrSeries = williamsR(highs, lows, closes, 14);
  const vwapSeries = vwapProxy(highs, lows, closes, 20);
  const roc5 = roc(closes, 5);
  const cciLast = lastValue(cciSeries);
  const cciPrev = prevValue(cciSeries, 1);
  const wrLast = lastValue(wrSeries);
  const wrPrev = prevValue(wrSeries, 1);
  const vwapLast = lastValue(vwapSeries);
  const vwapPrev = prevValue(vwapSeries, 1);
  const rocLast = lastValue(roc5);
  const rocPrev = prevValue(roc5, 1);
  const price = closes[closes.length - 1];
  const evidences = [];
  const missing = [];
  const reasons = [];
  let bull = 0;
  let bear = 0;
  if (cciLast == null) missing.push("CCI(20) indispon\xEDvel.");
  else {
    evidences.push({ label: "CCI (20)", value: formatNum(cciLast, 2) });
    if (cciLast > 100) {
      bull += 0.8;
      reasons.push("CCI acima de +100 (for\xE7a compradora).");
    }
    if (cciLast < -100) {
      bear += 0.8;
      reasons.push("CCI abaixo de -100 (for\xE7a vendedora).");
    }
    if (cciPrev != null) {
      if (cciPrev <= -100 && cciLast > cciPrev) {
        bull += 1.2;
        reasons.push("CCI saindo de zona vendida extrema.");
      }
      if (cciPrev >= 100 && cciLast < cciPrev) {
        bear += 1.2;
        reasons.push("CCI saindo de zona comprada extrema.");
      }
      if (cciPrev <= 0 && cciLast > 0) {
        bull += 0.8;
        reasons.push("CCI cruzou acima de zero.");
      }
      if (cciPrev >= 0 && cciLast < 0) {
        bear += 0.8;
        reasons.push("CCI cruzou abaixo de zero.");
      }
    }
  }
  if (wrLast == null) missing.push("Williams %R indispon\xEDvel.");
  else {
    evidences.push({ label: "Williams %R (14)", value: formatNum(wrLast, 2) });
    if (wrLast < -80) {
      bull += 0.6;
      reasons.push("Williams %R em sobrevenda (potencial rea\xE7\xE3o).");
    }
    if (wrLast > -20) {
      bear += 0.6;
      reasons.push("Williams %R em sobrecompra (potencial rea\xE7\xE3o).");
    }
    if (wrPrev != null) {
      if (wrPrev <= -80 && wrLast > wrPrev) {
        bull += 1;
        reasons.push("Williams %R saindo de sobrevenda.");
      }
      if (wrPrev >= -20 && wrLast < wrPrev) {
        bear += 1;
        reasons.push("Williams %R saindo de sobrecompra.");
      }
    }
  }
  if (vwapLast == null || price == null) missing.push("VWAP proxy indispon\xEDvel.");
  else {
    evidences.push({ label: "VWAP proxy (20)", value: formatNum(vwapLast, 5) });
    evidences.push({ label: "Pre\xE7o vs VWAP", value: price >= vwapLast ? "Acima" : "Abaixo" });
    if (price > vwapLast) {
      bull += 0.7;
      reasons.push("Pre\xE7o acima do VWAP proxy (press\xE3o compradora).");
    } else {
      bear += 0.7;
      reasons.push("Pre\xE7o abaixo do VWAP proxy (press\xE3o vendedora).");
    }
    if (vwapPrev != null) {
      if (vwapLast > vwapPrev) {
        bull += 0.2;
        reasons.push("VWAP proxy inclinando para cima.");
      } else if (vwapLast < vwapPrev) {
        bear += 0.2;
        reasons.push("VWAP proxy inclinando para baixo.");
      }
    }
  }
  if (rocLast == null) missing.push("ROC(5) indispon\xEDvel.");
  else {
    evidences.push({ label: "ROC (5)", value: `${formatNum(rocLast, 3)}%` });
    if (rocLast > 0.05) {
      bull += 0.5;
      reasons.push("ROC positivo (momentum de alta).");
    }
    if (rocLast < -0.05) {
      bear += 0.5;
      reasons.push("ROC negativo (momentum de baixa).");
    }
    if (rocPrev != null) {
      if (rocLast > rocPrev) bull += 0.2;
      if (rocLast < rocPrev) bear += 0.2;
    }
  }
  const diff = Math.abs(bull - bear);
  let direction = "WAIT";
  if (diff < 0.7) {
    direction = "WAIT";
    reasons.push("Momentum avan\xE7ado sem vantagem clara.");
  } else if (bull > bear) direction = "CALL";
  else direction = "PUT";
  const dataQuality = clamp(Math.round(candles.length >= 60 ? 95 : candles.length >= 30 ? 75 : 45) - missing.length * 8, 0, 100);
  const technicalConfidence = clamp(Math.round(45 + diff * 11 + (dataQuality - 50) * 0.1), 0, 94);
  return {
    result: {
      id: "advancedMomentum",
      name: "IA 13 \u2013 Momentum Avan\xE7ado",
      role: "CCI, Williams %R, VWAP proxy e ROC para confirma\xE7\xE3o de entrada",
      status: missing.length >= 3 ? "blocked" : "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { cci: cciLast, williamsR: wrLast, vwap: vwapLast, roc5: rocLast, bull, bear }
    }
  };
}

// src/lib/engine/volumeFlow.ts
function analyzeVolumeFlow(candles) {
  const closes = candles.map((c) => c.close);
  const ranges = candles.map((c) => c.range);
  const evidences = [];
  const missing = [];
  const reasons = [];
  let bull = 0;
  let bear = 0;
  if (candles.length < 10) {
    return {
      result: {
        id: "volumeFlow",
        name: "IA 14 \u2013 Fluxo/Volume Proxy",
        role: "Press\xE3o compradora/vendedora por range, corpo, pavios e OBV proxy",
        status: "blocked",
        direction: "WAIT",
        technicalConfidence: 0,
        dataQuality: 20,
        evidences,
        missing: ["Poucos candles para fluxo."],
        justification: "Dados insuficientes."
      }
    };
  }
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const recent5 = candles.slice(-5);
  const recent10 = candles.slice(-10);
  const greenVol = recent5.filter((c) => c.color === "green").reduce((a, c) => a + c.range, 0);
  const redVol = recent5.filter((c) => c.color === "red").reduce((a, c) => a + c.range, 0);
  const totalVol = greenVol + redVol || 1e-4;
  const buyPressure = greenVol / totalVol;
  const sellPressure = redVol / totalVol;
  evidences.push({ label: "Press\xE3o compra (5 candles)", value: `${formatNum(buyPressure * 100, 1)}%` });
  evidences.push({ label: "Press\xE3o venda (5 candles)", value: `${formatNum(sellPressure * 100, 1)}%` });
  if (buyPressure >= 0.62) {
    bull += 1.2;
    reasons.push("Press\xE3o compradora dominante nos \xFAltimos candles.");
  }
  if (sellPressure >= 0.62) {
    bear += 1.2;
    reasons.push("Press\xE3o vendedora dominante nos \xFAltimos candles.");
  }
  const avgBody = recent10.reduce((a, c) => a + c.body, 0) / recent10.length;
  const avgRange = recent10.reduce((a, c) => a + c.range, 0) / recent10.length || 1e-4;
  const bodyRatio = avgBody / avgRange;
  evidences.push({ label: "Body/Range m\xE9dio (10)", value: `${formatNum(bodyRatio * 100, 1)}%` });
  if (bodyRatio > 0.55) reasons.push("Corpos dominantes (mercado direcional).");
  else reasons.push("Muitos pavios/indecis\xE3o (mercado cauteloso).");
  if (last.color === "green" && last.body > avgBody * 1.1) {
    bull += 0.8;
    reasons.push("\xDAltimo candle verde com corpo acima da m\xE9dia (agress\xE3o compradora).");
  }
  if (last.color === "red" && last.body > avgBody * 1.1) {
    bear += 0.8;
    reasons.push("\xDAltimo candle vermelho com corpo acima da m\xE9dia (agress\xE3o vendedora).");
  }
  if (last.lowerWick > last.body * 1.3) {
    bull += 0.7;
    reasons.push("Rejei\xE7\xE3o de baixa forte no \xFAltimo candle.");
  }
  if (last.upperWick > last.body * 1.3) {
    bear += 0.7;
    reasons.push("Rejei\xE7\xE3o de alta forte no \xFAltimo candle.");
  }
  const obv = obvProxy(closes, ranges);
  const obvLast = lastValue(obv);
  const obvPrev = prevValue(obv, 1);
  const obvEma = ema(obv.map((v) => v ?? 0), 10);
  const obvEmaLast = lastValue(obvEma);
  if (obvLast != null && obvEmaLast != null) {
    evidences.push({ label: "OBV proxy", value: formatNum(obvLast, 4) });
    if (obvLast > obvEmaLast) {
      bull += 0.6;
      reasons.push("OBV proxy acima da m\xE9dia (fluxo comprador).");
    } else {
      bear += 0.6;
      reasons.push("OBV proxy abaixo da m\xE9dia (fluxo vendedor).");
    }
    if (obvPrev != null) {
      if (obvLast > obvPrev) bull += 0.2;
      if (obvLast < obvPrev) bear += 0.2;
    }
  } else {
    missing.push("OBV proxy indispon\xEDvel.");
  }
  let consecGreen = 0, consecRed = 0;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].color === "green") {
      if (consecRed > 0) break;
      consecGreen++;
    } else if (candles[i].color === "red") {
      if (consecGreen > 0) break;
      consecRed++;
    } else break;
  }
  if (consecGreen >= 3) {
    bull += 0.6;
    evidences.push({ label: "Sequ\xEAncia verde", value: String(consecGreen) });
    reasons.push(`${consecGreen} candles verdes consecutivos.`);
  }
  if (consecRed >= 3) {
    bear += 0.6;
    evidences.push({ label: "Sequ\xEAncia vermelha", value: String(consecRed) });
    reasons.push(`${consecRed} candles vermelhos consecutivos.`);
  }
  const diff = Math.abs(bull - bear);
  let direction = "WAIT";
  if (diff < 0.7) {
    direction = "WAIT";
    reasons.push("Fluxo sem domin\xE2ncia clara.");
  } else if (bull > bear) direction = "CALL";
  else direction = "PUT";
  const dataQuality = clamp(Math.round(candles.length >= 40 ? 95 : candles.length >= 20 ? 75 : 50), 0, 100);
  const technicalConfidence = clamp(Math.round(45 + diff * 12), 0, 93);
  return {
    result: {
      id: "volumeFlow",
      name: "IA 14 \u2013 Fluxo/Volume Proxy",
      role: "Press\xE3o compradora/vendedora (range, corpo, rejei\xE7\xE3o, OBV proxy)",
      status: "ok",
      direction,
      technicalConfidence,
      dataQuality,
      evidences,
      missing,
      justification: reasons.join(" "),
      meta: { buyPressure, sellPressure, bodyRatio, obv: obvLast, bull, bear }
    }
  };
}

// src/__test_full_analysis__.ts
function signalToTrend(signal) {
  if (signal === "BUY") return "ALTA";
  if (signal === "SELL") return "BAIXA";
  return "LATERAL";
}
async function runOne(item) {
  const rgba = fs.readFileSync(item.rgbaPath);
  const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const extraction = extractChartFromImageData(item.width, item.height, data);
  const visualRecognition = recognizeVisualIndicatorsFromPixels(item.width, item.height, data, extraction);
  const visualSpecialist = buildVisualSpecialist(extraction, visualRecognition);
  const candles = extraction.candles;
  const closes = candles.map((c) => c.close);
  const lastClose = closes[closes.length - 1] ?? null;
  const trend = analyzeTrend(candles, visualRecognition);
  const momentum = analyzeMomentum(candles, visualRecognition);
  const boll = analyzeBollinger(candles, visualRecognition);
  const advanced = analyzeAdvancedMomentum(candles);
  const macdRes = analyzeMacd(candles);
  const stochRes = analyzeStochastic(candles);
  const pa = analyzePriceAction(candles, visualRecognition);
  const structure = analyzeStructure(candles, visualRecognition);
  const regime = analyzeRegime(candles);
  const flow = analyzeVolumeFlow(candles);
  const scalper = analyzeScalper(candles);
  const master = analyzeMasterDecision(candles);
  const ml = analyzeML(candles);
  const smolvlm = await analyzeWithSmolVLM("data:image/png;base64,TEST");
  const chronos = await analyzeWithChronos(candles);
  const specialists = [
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
    chronos
  ];
  const consensus = buildConsensus({
    extraction,
    specialists,
    candles,
    support: structure.support,
    resistance: structure.resistance,
    analysisTime: /* @__PURE__ */ new Date("2026-12-04T12:00:00-03:00")
  });
  const signal = consensus.signal;
  const trendLabel = signalToTrend(signal);
  return {
    file: item.file,
    extraction: {
      ok: extraction.ok,
      candlesDetected: extraction.candles.length,
      qualityScore: extraction.qualityScore,
      qualityIssues: extraction.qualityIssues,
      timeframe: extraction.timeframe,
      marketType: extraction.marketType,
      scale: extraction.scale,
      chartArea: extraction.chartArea,
      notes: extraction.notes
    },
    visualRecognition: {
      status: visualRecognition.status,
      overallQuality: visualRecognition.overallQuality,
      indicators: visualRecognition.indicators.map((i) => ({ name: i.name, indicator: i.indicator, status: i.status, detectedColor: i.detectedColor, region: i.region, quality: i.quality, continuity: i.continuity, slope: i.slope })),
      warnings: visualRecognition.warnings,
      emaAlignment: visualRecognition.emaAlignment,
      bollingerVisual: visualRecognition.bollingerVisual,
      rsiVisual: visualRecognition.rsiVisual
    },
    consensus: {
      direction: consensus.direction,
      signal: consensus.signal,
      setupQuality: consensus.setupQuality,
      statisticalProbability: consensus.statisticalProbability,
      confidenceLabel: consensus.confidenceLabel,
      blocked: consensus.blocked,
      blockReasons: consensus.blockReasons,
      reasons: consensus.reasons,
      conflicts: consensus.conflicts,
      agreementCount: consensus.agreementCount,
      totalEvaluated: consensus.totalEvaluated,
      supportScore: consensus.supportScore,
      opposeScore: consensus.opposeScore,
      neutralScore: consensus.neutralScore,
      entryWindow: consensus.entryWindow,
      expirationSuggestion: consensus.expirationSuggestion,
      expirationBasis: consensus.expirationBasis,
      opportunityScore: consensus.opportunityScore,
      signalSpeed: consensus.signalSpeed,
      expirationMinutes: consensus.expirationMinutes,
      expirationSeconds: consensus.expirationSeconds,
      expirationAlt: consensus.expirationAlt,
      aiSummary: consensus.aiSummary,
      entryTimeExact: consensus.entryTimeExact,
      entryTimeBasis: consensus.entryTimeBasis
    },
    specialists: specialists.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      direction: s.direction,
      technicalConfidence: s.technicalConfidence,
      dataQuality: s.dataQuality,
      evidences: s.evidences,
      missing: s.missing,
      justification: s.justification,
      meta: s.meta
    })),
    derived: {
      lastClose,
      trendLabel,
      support: structure.support,
      resistance: structure.resistance,
      ema9: trend.result.meta?.ema9 ?? null,
      ema20: trend.result.meta?.ema20 ?? null,
      ema50: trend.result.meta?.ema50 ?? null,
      rsi14: momentum.result.meta?.rsi14 ?? null,
      rsi7: momentum.result.meta?.rsi7 ?? null,
      macdHist: macdRes.result.meta?.histogram ?? null,
      stochK: stochRes.result.meta?.k ?? null,
      stochD: stochRes.result.meta?.d ?? null,
      bbPercentB: boll.result.meta?.percentB ?? null,
      adx14: regime.result.meta?.adx14 ?? null,
      atr14: regime.result.meta?.atr14 ?? null
    }
  };
}
function toMarkdown(report) {
  const lines = [];
  lines.push("# Relat\xC3\xB3rio de Testes - Motor de An\xC3\xA1lise NEXUS (Local Engine)");
  lines.push("");
  lines.push(`Data: ${(/* @__PURE__ */ new Date()).toISOString()}`);
  lines.push(`Total de gr\xC3\xA1ficos testados: ${report.length}`);
  lines.push("");
  const calls = report.filter((r) => r.consensus.direction === "CALL").length;
  const puts = report.filter((r) => r.consensus.direction === "PUT").length;
  const waits = report.filter((r) => r.consensus.direction === "WAIT").length;
  lines.push(`## Resumo geral`);
  lines.push("");
  lines.push(`- CALL: ${calls}`);
  lines.push(`- PUT: ${puts}`);
  lines.push(`- WAIT: ${waits}`);
  lines.push(`- M\xC3\xA9dia de qualidade do setup: ${formatNum(report.reduce((a, r) => a + r.consensus.setupQuality, 0) / report.length, 1)}%`);
  lines.push(`- M\xC3\xA9dia de oportunidade: ${formatNum(report.reduce((a, r) => a + r.consensus.opportunityScore, 0) / report.length, 1)}%`);
  lines.push("");
  for (const r of report) {
    lines.push(`## ${r.file}`);
    lines.push("");
    lines.push(`- **Decis\xC3\xA3o:** ${r.consensus.direction} (${r.consensus.signal})`);
    lines.push(`- **Qualidade do setup:** ${r.consensus.setupQuality}%`);
    lines.push(`- **Oportunidade:** ${r.consensus.opportunityScore}%`);
    lines.push(`- **Velocidade:** ${r.consensus.signalSpeed}`);
    lines.push(`- **Expira\xC3\xA7\xC3\xA3o:** ${r.consensus.expirationSuggestion || "N/D"} ${r.consensus.expirationAlt ? `(alt: ${r.consensus.expirationAlt})` : ""}`);
    lines.push(`- **Entrada sugerida:** ${r.consensus.entryTimeExact || "N/D"}`);
    lines.push(`- **Bloqueado:** ${r.consensus.blocked ? "SIM" : "N\xC3\u0192O"}`);
    lines.push(`- **Acordo:** ${r.consensus.agreementCount}/${r.consensus.totalEvaluated} (support ${r.consensus.supportScore} / oppose ${r.consensus.opposeScore} / neutral ${r.consensus.neutralScore})`);
    lines.push(`- **Extra\xC3\xA7\xC3\xA3o:** ${r.extraction.candlesDetected} candles | qualidade ${r.extraction.qualityScore}% | timeframe ${r.extraction.timeframe} | market ${r.extraction.marketType}`);
    lines.push(`- **Visual:** status ${r.visualRecognition.status} | qualidade ${r.visualRecognition.overallQuality}% | EMA align ${JSON.stringify(r.visualRecognition.emaAlignment)}`);
    lines.push(`- **Indicadores-chave:** EMA9=${fmt(r.derived.ema9)} EMA20=${fmt(r.derived.ema20)} EMA50=${fmt(r.derived.ema50)} RSI14=${fmt(r.derived.rsi14)} RSI7=${fmt(r.derived.rsi7)} MACD_H=${fmt(r.derived.macdHist)} StochK=${fmt(r.derived.stochK)} StochD=${fmt(r.derived.stochD)} BB%B=${fmt(r.derived.bbPercentB)} ADX=${fmt(r.derived.adx14)} ATR=${fmt(r.derived.atr14)}`);
    lines.push(`- **S/R:** suporte=${r.derived.support ?? "N/D"} resist\xC3\xAAncia=${r.derived.resistance ?? "N/D"}`);
    lines.push("");
    lines.push("### Especialistas");
    for (const s of r.specialists) {
      lines.push(`- **${s.name}** [${s.status}] dir=${s.direction} conf=${s.technicalConfidence}% dq=${s.dataQuality}%`);
      if (s.evidences?.length) {
        for (const e of s.evidences.slice(0, 8)) {
          lines.push(`  - ${e.label}: ${e.value}${e.detail ? ` (${e.detail})` : ""}`);
        }
      }
      if (s.missing?.length) lines.push(`  - missing: ${s.missing.slice(0, 3).join(" | ")}`);
      if (s.justification) lines.push(`  - justificativa: ${String(s.justification).slice(0, 280)}`);
    }
    lines.push("");
    lines.push("### Consenso - raz\xC3\xB5es");
    for (const reason of r.consensus.reasons.slice(0, 12)) lines.push(`- ${reason}`);
    if (r.consensus.blockReasons?.length) {
      lines.push("");
      lines.push("### Bloqueios");
      for (const b of r.consensus.blockReasons) lines.push(`- ${b}`);
    }
    if (r.consensus.conflicts?.length) {
      lines.push("");
      lines.push("### Conflitos");
      for (const c of r.consensus.conflicts) lines.push(`- ${c}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
function fmt(v) {
  if (v == null || !Number.isFinite(v)) return "N/D";
  return Number(v).toFixed(4);
}
async function main() {
  const manifestPath = process.argv[2] || path.resolve("test-charts/_rgba/manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
  const report = [];
  for (const item of manifest) {
    console.log(`
=== TESTANDO ${item.file} ===`);
    try {
      const r = await runOne(item);
      report.push(r);
      console.log(`  -> ${r.consensus.direction} | qualidade ${r.consensus.setupQuality}% | oportunidade ${r.consensus.opportunityScore}% | vel ${r.consensus.signalSpeed}`);
      console.log(`  -> candles ${r.extraction.candlesDetected} | imgQ ${r.extraction.qualityScore}% | bloqueado ${r.consensus.blocked}`);
      console.log(`  -> resumo: ${r.consensus.aiSummary}`);
    } catch (e) {
      console.error(`  ERRO: ${e?.stack || e?.message || e}`);
      report.push({ file: item.file, error: String(e?.stack || e?.message || e) });
    }
  }
  const outDir = path.dirname(manifestPath);
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2), "utf-8");
  fs.writeFileSync(path.join(outDir, "report.md"), toMarkdown(report), "utf-8");
  console.log("\n\n=== RESUMO FINAL ===");
  for (const r of report) {
    if (r.error) {
      console.log(`${r.file}	ERRO`);
      continue;
    }
    console.log(`${r.file}	${r.consensus.direction}	Q=${r.consensus.setupQuality}	OP=${r.consensus.opportunityScore}	SPD=${r.consensus.signalSpeed}	CANDLES=${r.extraction.candlesDetected}	BLOCK=${r.consensus.blocked}`);
  }
  console.log(`
Report JSON: ${path.join(outDir, "report.json")}`);
  console.log(`Report MD:   ${path.join(outDir, "report.md")}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
