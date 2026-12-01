// OPay-style Guided Active Face Liveness & AI Voice Engine

export interface FrameLivenessMetrics {
  faceDetected: boolean;
  lightingOk: boolean;
  centerBrightness: number;
  yawBalance: number; // negative = shifted left on mirrored preview, positive = shifted right
  motionScore: number; // normalized frame difference (0..1)
  signature: number[]; // 64-dim L2-normalized facial grid signature
  grayFrame: Float32Array; // 32x32 downsampled grayscale for motion detection
}

let activeVoiceMuted = false;
let lastSpokenText = '';
let lastSpokenAt = 0;

export function setFaceVoiceMuted(muted: boolean): void {
  activeVoiceMuted = muted;
  if (muted) {
    stopFaceVoice();
  }
}

export function stopFaceVoice(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore speech synthesis errors on restricted WebViews
  }
}

export function speakFaceInstruction(text: string, force = false): void {
  if (activeVoiceMuted) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const now = Date.now();
  if (!force && text === lastSpokenText && now - lastSpokenAt < 3500) {
    return;
  }
  lastSpokenText = text;
  lastSpokenAt = now;

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-NG';
    utterance.rate = 0.98;
    utterance.pitch = 1.04;
    utterance.volume = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => /en[-_](NG|GB|US)/i.test(v.lang) && /female|samantha|google|natural/i.test(v.name)) ||
      voices.find((v) => /^en/i.test(v.lang));
    if (preferred) {
      utterance.voice = preferred;
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // Text prompt still displays clearly on screen if OS TTS is unavailable
  }
}

export function analyzeMirroredFaceFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  prevGray?: Float32Array | null
): FrameLivenessMetrics | null {
  if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }

  const W = 64;
  const H = 64;
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  // Mirror horizontally to match preview scaleX(-1) so user's left/right matches screen left/right
  ctx.save();
  ctx.translate(W, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, W, H);
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, W, H).data;

  // Build 32x32 grayscale + compute face ROI statistics
  const gray32 = new Float32Array(32 * 32);
  let totalLuma = 0;
  let lumaSq = 0;
  let pixelCount = 0;
  let skinOrFgWeightSum = 0;
  let weightedXSum = 0;
  let leftMass = 0;
  let rightMass = 0;

  for (let y = 8; y < 56; y++) {
    for (let x = 8; x < 56; x++) {
      const idx = (y * W + x) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      totalLuma += luma;
      lumaSq += luma * luma;
      pixelCount += 1;

      // Broad YCbCr skin chrominance + facial foreground contrast heuristic
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const isSkin = cb >= 72 && cb <= 135 && cr >= 128 && cr <= 182 && luma > 25;

      // Local edge / gradient horizontal salience
      const rightIdx = (y * W + Math.min(W - 1, x + 1)) * 4;
      const rightLuma = 0.299 * imgData[rightIdx] + 0.587 * imgData[rightIdx + 1] + 0.114 * imgData[rightIdx + 2];
      const edge = Math.abs(luma - rightLuma);

      const weight = (isSkin ? 2.2 : 0.35) + Math.min(3.0, edge * 0.08);
      skinOrFgWeightSum += weight;
      weightedXSum += ((x - 31.5) / 24) * weight; // normalized [-1..1]

      if (x < 32) leftMass += weight;
      else rightMass += weight;
    }
  }

  for (let gy = 0; gy < 32; gy++) {
    for (let gx = 0; gx < 32; gx++) {
      const sx = gx * 2;
      const sy = gy * 2;
      const idx = (sy * W + sx) * 4;
      gray32[gy * 32 + gx] =
        (0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2]) / 255;
    }
  }

  let motionScore = 0;
  if (prevGray && prevGray.length === gray32.length) {
    let diff = 0;
    for (let i = 0; i < gray32.length; i++) {
      diff += Math.abs(gray32[i] - prevGray[i]);
    }
    motionScore = diff / gray32.length;
  }

  const meanLuma = pixelCount > 0 ? totalLuma / pixelCount : 0;
  const variance = pixelCount > 0 ? Math.max(0, lumaSq / pixelCount - meanLuma * meanLuma) : 0;
  const stdDev = Math.sqrt(variance);

  // Check if camera feed isn't covered/black or uniform wall
  const lightingOk = meanLuma > 22 && meanLuma < 245;
  const faceDetected = lightingOk && stdDev > 10 && skinOrFgWeightSum > 800;

  const centroidX = skinOrFgWeightSum > 0 ? weightedXSum / skinOrFgWeightSum : 0;
  const massTotal = leftMass + rightMass;
  const sideAsym = massTotal > 0 ? (rightMass - leftMass) / massTotal : 0;
  const yawBalance = centroidX * 0.7 + sideAsym * 0.3;

  // Compute 64-dim L2-normalized zero-mean 8x8 central grid signature (matches server isValidFaceSignature)
  const rawSig = new Array<number>(64).fill(0);
  let blockMean = 0;
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      let sum = 0;
      let cnt = 0;
      // Central crop (x: 12..52, y: 10..54 -> 5x5 subblocks per cell)
      const startX = 12 + bx * 5;
      const startY = 10 + by * 5;
      for (let dy = 0; dy < 5; dy++) {
        for (let dx = 0; dx < 5; dx++) {
          const idx = ((startY + dy) * W + (startX + dx)) * 4;
          const l = (0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2]) / 255;
          sum += l;
          cnt += 1;
        }
      }
      const val = cnt > 0 ? sum / cnt : 0;
      rawSig[by * 8 + bx] = val;
      blockMean += val;
    }
  }
  blockMean /= 64;

  let normSq = 0;
  for (let i = 0; i < 64; i++) {
    rawSig[i] = rawSig[i] - blockMean;
    normSq += rawSig[i] * rawSig[i];
  }
  const norm = Math.sqrt(normSq);
  const signature =
    norm > 1e-4
      ? rawSig.map((v) => Number((v / norm).toFixed(5)))
      : rawSig.map((_, idx) => (idx % 2 === 0 ? 0.125 : -0.125));

  return {
    faceDetected,
    lightingOk,
    centerBrightness: meanLuma,
    yawBalance,
    motionScore,
    signature,
    grayFrame: gray32,
  };
}

export function blendFaceSignatures(vectors: number[][]): number[] {
  if (!vectors.length) return [];
  const acc = new Array<number>(64).fill(0);
  for (const vec of vectors) {
    if (vec.length !== 64) continue;
    for (let i = 0; i < 64; i++) {
      acc[i] += Number(vec[i]) || 0;
    }
  }
  let normSq = 0;
  for (let i = 0; i < 64; i++) {
    normSq += acc[i] * acc[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm <= 1e-4) return vectors[0];
  return acc.map((v) => Number((v / norm).toFixed(5)));
}
