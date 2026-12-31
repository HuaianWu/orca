export type RemoteClaudeTranslatorConfig = {
  enabled: boolean
  /** Comma or newline separated SSH hostnames / environment names (e.g. "nz.huaian.io"). Empty matches all remote hosts. */
  targetHosts: string
  /** OpenAI-compatible base URL (e.g. "https://llm.jzxhnh.com"). */
  baseUrl: string
  /** Local-only API key (never synced to remote hosts). */
  apiKey: string
  /** Primary LLM model name. */
  primaryModel: string
  /** Fallback model 1. */
  fallbackModel1: string
  /** Fallback model 2. */
  fallbackModel2: string
  /** Optional comma or newline separated proper nouns/terms to keep in English. */
  preserveTerms: string
}

export type RemoteClaudeTranslatorGlobalSettings = {
  remoteClaudeTranslator?: RemoteClaudeTranslatorConfig
}

export const DEFAULT_REMOTE_CLAUDE_TRANSLATOR_CONFIG: RemoteClaudeTranslatorConfig = {
  enabled: false,
  targetHosts: '',
  baseUrl: '',
  apiKey: '',
  primaryModel: '',
  fallbackModel1: '',
  fallbackModel2: '',
  preserveTerms: ''
}

export type RemoteClaudeTranslatorDirection = 'to-en' | 'to-zh'

export type RemoteClaudeTranslateRequest = {
  direction: RemoteClaudeTranslatorDirection
  text: string
  config: RemoteClaudeTranslatorConfig
}

export type RemoteClaudeTranslateResult =
  | { ok: true; translated: string; model: string; skipped?: boolean }
  | { ok: false; error: string }

export type RemoteClaudeTranslatorTestResult =
  | { ok: true; model: string; latencyMs: number; sample: string }
  | { ok: false; error: string }

export function parseTranslatorList(raw: string | undefined): string[] {
  if (!raw) {
    return []
  }
  return raw
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

export function getTranslatorModelChain(config: RemoteClaudeTranslatorConfig): string[] {
  const candidates = [config.primaryModel, config.fallbackModel1, config.fallbackModel2]
    .map((m) => m.trim())
    .filter((m) => m.length > 0)
  return [...new Set(candidates)]
}

export function isRemoteClaudeTranslatorConfigured(
  config: RemoteClaudeTranslatorConfig | undefined
): config is RemoteClaudeTranslatorConfig {
  if (!config || !config.enabled) {
    return false
  }
  return (
    config.baseUrl.trim().length > 0 &&
    config.apiKey.trim().length > 0 &&
    getTranslatorModelChain(config).length > 0
  )
}

export function shouldTranslateRemoteClaude(
  config: RemoteClaudeTranslatorConfig | undefined,
  context: {
    agent: string
    isRemote: boolean
    hostIdentifiers: readonly string[]
  }
): boolean {
  if (!isRemoteClaudeTranslatorConfigured(config)) {
    return false
  }
  if (!context.isRemote) {
    return false
  }
  if (context.agent !== 'claude') {
    return false
  }
  const targetHosts = parseTranslatorList(config.targetHosts).map((h) => h.toLowerCase())
  if (targetHosts.length === 0) {
    return true
  }
  const normalizedIds = context.hostIdentifiers
    .map((id) => id.trim().toLowerCase())
    .filter((id) => id.length > 0)
  return targetHosts.some((pattern) =>
    normalizedIds.some((id) => id === pattern || id.includes(pattern))
  )
}

export type MarkdownTranslationSegment = {
  kind: 'code' | 'prose'
  text: string
}

/**
 * Splits Markdown into fenced code blocks (untouched) and prose segments.
 * Preserves exact separators/newlines so reassembly keeps original formatting intact.
 */
export function splitMarkdownForTranslation(markdown: string): MarkdownTranslationSegment[] {
  const lines = markdown.split('\n')
  const segments: MarkdownTranslationSegment[] = []
  let buffer: string[] = []
  let inFence = false
  let fenceChar = ''
  let fenceLen = 0

  const flush = (kind: 'code' | 'prose') => {
    if (buffer.length > 0) {
      segments.push({ kind, text: buffer.join('\n') })
      buffer = []
    }
  }

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (!inFence) {
      if (fenceMatch) {
        flush('prose')
        inFence = true
        fenceChar = fenceMatch[1][0]
        fenceLen = fenceMatch[1].length
        buffer.push(line)
      } else {
        buffer.push(line)
      }
    } else {
      buffer.push(line)
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`)
      if (closeRe.test(line)) {
        flush('code')
        inFence = false
        fenceChar = ''
        fenceLen = 0
      }
    }
  }

  flush(inFence ? 'code' : 'prose')
  return segments
}

const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/
const LATIN_WORD_RE = /[A-Za-z]{2,}/

export function containsCjk(text: string): boolean {
  return CJK_CHAR_RE.test(text)
}

export function needsTranslation(
  direction: RemoteClaudeTranslatorDirection,
  text: string
): boolean {
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    return false
  }
  if (direction === 'to-en') {
    // Only translate when the user input actually contains CJK characters.
    return containsCjk(trimmed)
  }
  // For English -> Chinese, translate when there are Latin words present.
  return LATIN_WORD_RE.test(trimmed)
}
