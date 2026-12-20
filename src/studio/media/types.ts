export const maxScenes = 24
export const outputFormats = ['mp4', 'png', 'vtt'] as const
export const sourceKinds = ['video', 'image', 'audio', 'font', 'transcript'] as const
export const sourceOrigins = [
  'product-capture', 'customer-recording', 'company', 'third-party', 'generated', 'unverified',
] as const

export type OutputFormat = typeof outputFormats[number]
export type SourceKind = typeof sourceKinds[number]
export type Range = { startMs: number; endMs: number }
export type Rect = { x: number; y: number; width: number; height: number }
export type Fit = 'cover' | 'contain'
export type Size = { width: number; height: number }
export type Source = {
  file: string
  kind: SourceKind
  revision: string
  origin: typeof sourceOrigins[number]
  sha256?: string
  use?: {
    rightsRefs?: string[]
    destinations?: string[]
    restrictions?: string[]
    disclosures?: string[]
  }
}
export type Framing = { crop?: Rect; zoom?: number; fit?: Fit }
export type Shot = Framing & {
  source: string
  startMs?: number
  volume?: number
  important?: Rect[]
  redactions?: { rect: Rect; range?: Range; redactCaptions?: boolean }[]
}
export type TextStyle = {
  box: Rect
  font?: string
  size?: number
  color?: string
  background?: string
  align?: 'left' | 'center' | 'right'
}
export type TextLayer = TextStyle & { text: string; range?: Range }
export type Graphic = {
  source: string
  box: Rect
  fit?: Fit
  important?: boolean
  range?: Range
}
export type Scene = {
  id: string
  durationMs: number
  background?: string
  shot?: Shot
  text?: TextLayer[]
  graphics?: Graphic[]
}
export type Caption = {
  range: Range
  text: string
  original?: { source: string; range: Range; text: string; transcript?: string }
}
export type Destination = {
  channel: string
  sizes: Size[]
  formats: OutputFormat[]
  safeArea?: { left: number; top: number; right: number; bottom: number }
}
export type Variant = Size & {
  id: string
  destination: string
  outputs: OutputFormat[]
  stillMs?: number
  previewMs?: number
  altText?: string
  framing?: Record<string, Framing>
  hook?: TextLayer
  cta?: TextLayer & { url: string }
  disclosures?: TextLayer[]
  captionStyle?: TextStyle | false
}
export type Timeline = {
  version: 1
  project: string
  revision: string
  fps?: 24 | 25 | 30 | 50 | 60
  sources: Record<string, Source>
  scenes: Scene[]
  audio?: { source: string; startMs?: number; range: Range; volume?: number }[]
  captions?: Caption[]
  destinations: Record<string, Destination>
  variants: Variant[]
}

export type Use = {
  source: string
  role: 'shot' | 'shot-audio' | 'graphic' | 'audio' | 'font' | 'caption-evidence' | 'transcript'
  timeline: Range
  original: Range | null
  framing?: { crop: Rect; target: Rect }
  element: string
}
export type Region = { element: string; range: Range; box: Rect; clipped?: boolean }
export type Issue = {
  code: 'DESTINATION_SIZE' | 'DESTINATION_FORMAT' | 'SAFE_AREA' | 'CONTENT_CROPPED' | 'TEXT_OVERFLOW' | 'DISCLOSURE_OVERLAP'
  element: string
  message: string
}
export type Placement = {
  safeArea: Rect
  regions: Region[]
  issues: Issue[]
}
export type Redaction = {
  source: string
  scene: string
  box: Rect
  timeline: Range
  original: Range | null
  redactCaptions?: boolean
}

export type Artifact = {
  file: string
  role: 'video' | 'still' | 'captions' | 'placement-preview'
  bytes: number
  sha256: string
  uses: number[]
  size?: Size
  atMs?: number
  range?: Range
}
export type Manifest = {
  version: 1
  operation: 'render' | 'preview'
  project: string
  revision: string
  timelineSha256: string
  variant: string
  destination: { id: string; channel: string }
  size: Size
  fps: number
  frames: number
  durationMs: number
  hook?: { text: string; range: Range }
  cta?: { text: string; url: string; range: Range }
  altText?: string
  disclosures: string[]
  redactions?: Redaction[]
  sources: Record<string, Omit<Source, 'file' | 'sha256'> & { sha256: string; bytes: number }>
  uses: Use[]
  placement: Placement
  artifacts: Artifact[]
}

export type Inspection = Omit<Manifest, 'artifacts' | 'operation'> & { operation: 'inspect' }
