export interface NextCandlePrediction {
  direction: 'CALL' | 'PUT'
  confidence: number  // 0.0 to 1.0
  probabilityLabel: string
  reasons: string[]
}

// Result from analyzing extracted candles to predict next candle
export interface NextCandleResult {
  direction: 'CALL' | 'PUT' | 'WAIT'
  confidence: number  // 0.0 to 1.0
  probabilityLabel: string
  reasons: string[]
}

/**
 * Predict next candle direction based on extracted candles from chart.
 * Analyzes: last candle, previous candles, EMA trend, body size, wick patterns.
 * 
 * @param candles Array of Candle objects with open, high, low, close values
 * @param timeframe Timeframe string (e.g., 'M1', 'M5', 'M15')
 * @returns Next candle prediction with direction, confidence, and reasons
 */
export async function analyzeNextCandleFromExtraction(
  candles: Candle[],
  timeframe: string = 'M5'
): Promise<NextCandleResult> {
  // Need at least 3 candles for meaningful prediction
  if (candles.length < 3) {
    return {
      direction: 'WAIT',
      confidence: 0.45,
      probabilityLabel: 'Insuficiente dados - precisa de no mínimo 3 candles',
      reasons: ['Mínimo de 3 candles necessários para análise de padrão']
    }
  }

  // Get last 3 candles: current, previous, second-previous
  const lastCandle = candles[candles.length - 1]
  const prevCandle = candles[candles.length - 2]
  const prev2Candle = candles[candles.length - 3]

  // Calculate body color and size
  const isGreenLast = lastCandle.close > lastCandle.open
  const isRedLast = lastCandle.close < lastCandle.open
  const bodySizeLast = Math.abs(lastCandle.close - lastCandle.open)

  const isGreenPrev = prevCandle.close > prevCandle.open
  const isRedPrev = prevCandle.close < prevCandle.open
  const bodySizePrev = Math.abs(prevCandle.close - prevCandle.open)

  // Calculate body size relative to range for last candle
  const rangeLast = lastCandle.high - lastCandle.low
  const bodyToRangeRatioLast = rangeLast === 0 ? 0 : bodySizeLast / rangeLast

  // Calculate body size relative to range for previous candle
  const rangePrev = prevCandle.high - prevCandle.low
  const bodyToRangeRatioPrev = rangePrev === 0 ? 0 : bodySizePrev / rangePrev

  // --- Trend analysis using simple EMA approximation ---
  // Use last 10 candles for rough EMA trend; if insufficient, use last 3
  const lookback = Math.min(10, candles.length)
  const closes = candles.slice(0, lookback).map(c => c.close)
  
  // Simple linear trend slope from last 5 closes
  const recentCloses = closes.slice(-5)
  let slopeSum = 0
  for (let i = 0; i < recentCloses.length; i++) {
    slopeSum += recentCloses[i] * (i - (recentCloses.length - 1) / 2)
  }
  const trendSlope = recentCloses.length > 0 ? slopeSum / Math.pow(recentCloses.length, 2) / 100 : 0

  // EMA-inspired: is recent close above/below earlier closes
  const firstOfRecent = recentCloses[0]
  const lastOfRecent = recentCloses[recentCloses.length - 1]
  const emaTrendUp = lastOfRecent > firstOfRecent
  const emaTrendDown = lastOfRecent < firstOfRecent

  // --- Pattern analysis ---
  const reasons: string[] = []
  let direction: 'CALL' | 'PUT' | 'WAIT' = 'WAIT'
  let confidence = 0.45

  // --- Pattern 1: Consecutive same-direction candles ---
  if (isGreenLast && isGreenPrev) {
    reasons.push('2 candles verdes consecutivos - momentum de alta em curso')
    direction = 'CALL'
    confidence = 0.55
  }
  if (isRedLast && isRedPrev) {
    reasons.push('2 candles vermelhos consecutivos - momentum de baixa em curso')
    if (direction === 'WAIT') {
      direction = 'PUT'
      confidence = 0.55
    } else {
      // Both consecutive patterns match
      confidence = Math.min(0.7, confidence + 0.15)
    }
  }

  // --- Pattern 2: Engulfing pattern ---
  const lastBodyOpen = lastCandle.open
  const lastBodyClose = lastCandle.close
  const prevBodyOpen = prevCandle.open
  const prevBodyClose = prevCandle.close
  
  const isBullishEngulfing = 
    isRedPrev && 
    lastCandle.open < prevCandle.close && 
    lastCandle.close > prevCandle.open
    
  const isBearishEngulfing = 
    isGreenPrev && 
    lastCandle.open > prevCandle.close && 
    lastCandle.close < prevCandle.open

  if (isBullishEngulfing) {
    reasons.push('Padrão engolfo bullish detectado - reversão para alta')
    if (direction === 'WAIT') {
      direction = 'CALL'
      confidence = 0.6
    } else {
      confidence = Math.min(0.75, confidence + 0.1)
    }
  }
  if (isBearishEngulfing) {
    reasons.push('Padrão engolfo bearish detectado - reversão para baixa')
    if (direction === 'WAIT') {
      direction = 'PUT'
      confidence = 0.6
    } else {
      confidence = Math.min(0.75, confidence + 0.1)
    }
  }

  // --- Pattern 3: Doji indecision ---
  if (bodyToRangeRatioLast < 0.25) {
    reasons.push('Candle com corpo pequeno (doji/indecisão) - mercado em espera')
    // Use previous candle direction + trend as tiebreaker
    if (emaTrendUp) {
      direction = 'CALL'
      confidence = 0.52
      reasons.push('EMA tendência de alta - breakout esperado para CALL')
    } else if (emaTrendDown) {
      direction = 'PUT'
      confidence = 0.52
      reasons.push('EMA tendência de baixa - breakout esperado para PUT')
    } else if (isGreenPrev) {
      direction = 'CALL'
      confidence = 0.52
    } else if (isRedPrev) {
      direction = 'PUT'
      confidence = 0.52
    }
  }

  // --- Pattern 4: Wick analysis (rejection) ---
  const upperWickLast = lastCandle.high - Math.max(lastCandle.open, lastCandle.close)
  const lowerWickLast = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low
  const maxWickLast = Math.max(upperWickLast, lowerWickLast)
  
  // Significant upper wick = rejection at higher price = possible PUT
  // Significant lower wick = rejection at lower price = possible CALL
  const upperToBodyRatioLast = bodySizeLast === 0 ? 0 : upperWickLast / bodySizeLast
  const lowerToBodyRatioLast = bodySizeLast === 0 ? 0 : lowerWickLast / bodySizeLast
  
  if (upperToBodyRatioLast > 1.5 && isRedLast) {
    reasons.push('Upper wick longo em candle vermelho - rejeição em alta, tendência PUT')
    if (direction === 'WAIT') {
      direction = 'PUT'
      confidence = 0.58
    } else {
      confidence = Math.min(0.72, confidence + 0.12)
    }
  }
  
  if (lowerToBodyRatioLast > 1.5 && isGreenLast) {
    reasons.push('Lower wick longo em candle verde - rejeição em baixa, tendência CALL')
    if (direction === 'WAIT') {
      direction = 'CALL'
      confidence = 0.58
    } else {
      confidence = Math.min(0.72, confidence + 0.12)
    }
  }

  // --- Pattern 5: Trend slope confirmation ---
  if (trendSlope > 0.0005 && direction !== 'WAIT') {
    // Upward slope confirms current direction
    if (direction === 'CALL') {
      confidence = Math.min(0.75, confidence + 0.1)
      reasons.push(`Tendência de alta confirmada (slope: ${trendSlope.toFixed(4)}) - alta probabilidade de continuidade`)
    }
  }
  
  if (trendSlope < -0.0005 && direction !== 'WAIT') {
    // Downward slope confirms current direction
    if (direction === 'PUT') {
      confidence = Math.min(0.75, confidence + 0.1)
      reasons.push(`Tendência de baixa confirmada (slope: ${trendSlope.toFixed(4)}) - alta probabilidade de continuidade`)
    }
  }

  // --- Pattern 6: EMA trend confirmation ---
  if (emaTrendUp && direction !== 'WAIT') {
    if (direction === 'CALL') {
      confidence = Math.min(0.72, confidence + 0.12)
      reasons.push('EMA tendência de alta confirmando dire CALL')
    } else if (direction === 'PUT') {
      // Against EMA trend - lower confidence
      confidence = Math.max(0.35, confidence - 0.1)
      reasons.push('Dire PUT contra EMA tendência de alta - menor probabilidade')
    }
  }
  
  if (emaTrendDown && direction !== 'WAIT') {
    if (direction === 'PUT') {
      confidence = Math.min(0.72, confidence + 0.12)
      reasons.push('EMA tendência de baixa confirmando dire PUT')
    } else if (direction === 'CALL') {
      confidence = Math.max(0.35, confidence - 0.1)
      reasons.push('Dire CALL contra EMA tendência de baixa - menor probabilidade')
    }
  }

  // --- Default: if still WAIT, use last candle direction ---
  if (direction === 'WAIT') {
    direction = isGreenLast ? 'CALL' : isRedLast ? 'PUT' : 'CALL'
    confidence = 0.48
    reasons.push('Nenhum padrão claro detectado - usando direção do último candle como padrão')
  }

  // --- Cap probabilityLabel ---
  let probabilityLabel: string
  if (confidence >= 0.65) {
    probabilityLabel = `Alta - ${Math.round(confidence * 100)}% de chance de ${direction === 'CALL' ? 'CALL' : 'PUT'}`
  } else if (confidence >= 0.55) {
    probabilityLabel = `Moderada - ${Math.round(confidence * 100)}% de chance de ${direction === 'CALL' ? 'CALL' : 'PUT'}`
  } else {
    probabilityLabel = `Baixa - ${Math.round(confidence * 100)}% de chance de ${direction === 'CALL' ? 'CALL' : 'PUT'}`
  }

  return {
    direction,
    confidence: Math.round(confidence * 100) / 100, // 2 decimal places
    probabilityLabel,
    reasons: reasons.slice(0, 5) // Max 5 reasons
  }
}