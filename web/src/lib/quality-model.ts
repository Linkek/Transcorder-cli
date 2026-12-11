/**
 * Quality estimation model for predicting transcode output size and quality.
 *
 * CQ value to size: exponential relationship. Reference: CQ 23 at 1080p = baseline.
 * Each CQ step ≈ 12-15% size change. Formula: 2^((23 - cqValue) / 6)
 *
 * Preset efficiency: p7 produces ~12% smaller files than p1 at same CQ.
 * Resolution: pixel count is roughly proportional to bitrate at same quality.
 */

/** Preset efficiency multipliers (p4 = baseline 1.0) */
const PRESET_FACTORS: Record<string, number> = {
  p1: 1.15,
  p2: 1.10,
  p3: 1.06,
  p4: 1.0,
  p5: 0.96,
  p6: 0.92,
  p7: 0.88,
}

/** CQ quality zone definitions */
export const CQ_ZONES = [
  { min: 0, max: 15, label: 'Visually Lossless', color: '#66bb6a' },
  { min: 16, max: 22, label: 'High Quality', color: '#42a5f5' },
  { min: 23, max: 28, label: 'Balanced', color: '#7c4dff' },
  { min: 29, max: 35, label: 'Moderate', color: '#ffa726' },
  { min: 36, max: 51, label: 'Low Quality', color: '#ef5350' },
] as const

/** Speed descriptions per preset */
const SPEED_LABELS: Record<string, string> = {
  p1: 'Very Fast',
  p2: 'Fast',
  p3: 'Moderately Fast',
  p4: 'Balanced',
  p5: 'Moderately Slow',
  p6: 'Slow',
  p7: 'Very Slow',
}

/**
 * Estimate output file size given source info and target settings.
 *
 * @param sourceSizeBytes Original file size in bytes
 * @param sourceW Source width
 * @param sourceH Source height
 * @param targetW Target width after downscale
 * @param targetH Target height after downscale
 * @param cqValue Constant quality value (0-51)
 * @param preset NVENC preset (p1-p7)
 * @param isHDR Source has HDR (tone-mapping adds overhead)
 * @param calibrationRatio Optional calibration from historical data (default 0.45 for HEVC)
 */
export function estimateOutputSize(
  sourceSizeBytes: number,
  sourceW: number,
  sourceH: number,
  targetW: number,
  targetH: number,
  cqValue: number,
  preset: string,
  isHDR = false,
  calibrationRatio = 0.45,
): number {
  // CQ factor: exponential around baseline CQ 23
  const cqFactor = Math.pow(2, (23 - cqValue) / 6)

  // Preset efficiency factor
  const presetFactor = PRESET_FACTORS[preset] ?? 1.0

  // Resolution factor: ratio of target pixels to source pixels
  const sourcePixels = sourceW * sourceH
  const targetPixels = targetW * targetH
  const resFactor = sourcePixels > 0 ? targetPixels / sourcePixels : 1.0

  // HDR tone-mapping typically increases file size slightly (more complex color grading)
  const hdrFactor = isHDR ? 1.05 : 1.0

  return Math.round(
    sourceSizeBytes * calibrationRatio * cqFactor * presetFactor * resFactor * hdrFactor,
  )
}

/**
 * Get quality zone label and color for a CQ value.
 */
export function getCqZone(cqValue: number) {
  return CQ_ZONES.find(z => cqValue >= z.min && cqValue <= z.max) ?? CQ_ZONES[2]
}

/**
 * Get human-readable quality label for a CQ value.
 */
export function getQualityLabel(cqValue: number): string {
  return getCqZone(cqValue).label
}

/**
 * Get speed description for an NVENC preset.
 */
export function getSpeedLabel(preset: string): string {
  return SPEED_LABELS[preset] ?? 'Unknown'
}

/**
 * Compute size reduction percentage.
 */
export function getSizeReduction(originalBytes: number, estimatedBytes: number): number {
  if (originalBytes <= 0) return 0
  return Math.round(((originalBytes - estimatedBytes) / originalBytes) * 100)
}

/**
 * Format bytes to human-readable string.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}
