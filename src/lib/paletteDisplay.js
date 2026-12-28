/**
 * The approved six display colours per scale (QA V3), the same list the site shows
 * (design-front src/data/colorScales.ts › PALETTE_DISPLAY). A scale without one keeps its own colours.
 */
export const DISPLAY_SWATCHES = {
  'warm-natural': ['#A9B086', '#D9C7AF', '#F2E3D0', '#D9D9C1', '#7A5F44', '#C39C73'],
  'fresh-greens': ['#C0C29D', '#D3D3B9', '#E2E1CD', '#F2EEE3', '#879061', '#A8AE80'],
  'soft-pinks': ['#E6C0BF', '#F1D4D6', '#F7E1E3', '#F3E9E0', '#C88E8C', '#DBADAD'],
  'calm-neutrals': ['#D0C0B0', '#E4D6C9', '#EFE6DD', '#F7F2EC', '#A08D7C', '#B7A798'],
}

export function displayPalette(scaleId, colors = []) {
  return DISPLAY_SWATCHES[scaleId] || colors.map((c) => c.hex).slice(0, 6)
}

/** The six colours the studio set for this exact version, when all of them are valid. */
export const exactPalette = (details) => Array.isArray(details?.palette) && details.palette.length === 6 && details.palette.every((hex) => /^#[0-9a-f]{6}$/i.test(hex))
