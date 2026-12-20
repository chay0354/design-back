// The teaser is a product editorial, not a scrambled reconstruction of the full-room render.
// Every photo tile must reference an approved product photo, including detail tiles.
export function planStudioTeaser(refs, sourceUrl) {
  const products = [...new Set((Array.isArray(refs) ? refs : []).filter(x => typeof x === 'string' && x && x !== sourceUrl))].slice(0, 9)
  if (!products.length) return []
  const details = [[.12,.12],[.48,.12],[.12,.48],[.48,.48],[.30,.30],[.48,.30],[.30,.48],[.12,.30]]
  return Array.from({length:9},(_,i) => ({
    url:products[i%products.length],
    detail:i<products.length?null:details[Math.floor((i-products.length)/products.length)%details.length],
  }))
}

export const STUDIO_ANGLE_PROMPT = 'Create a genuine second architectural photograph of the exact approved room. The approved source image is the only authority for room contents, furniture, architecture, scale, materials, colors and lighting. Change only the camera viewpoint by a clear lateral or angular movement (approximately 30–45 degrees when feasible). The result must not be a crop, zoom, or a nearly identical frame. Keep every visible object at its original world position; objects may naturally enter or leave the frame because of the changed camera, but they must not be moved, duplicated, replaced, or newly invented. If a requested target such as a bed or window is absent from the source, do not add it; move the camera toward the corresponding visible part of the existing room. Do not imagine new furniture or wall openings in unseen areas. Product references identify already-present items only; do not use them to furnish or modify the room. Output one photorealistic image, not a collage.'
