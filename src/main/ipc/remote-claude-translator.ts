import { ipcMain } from 'electron'
import { isFullTrustUIRenderer } from './ui'
import {
  getTranslatorModelChain,
  needsTranslation,
  parseTranslatorList,
  splitMarkdownForTranslation,
  type RemoteClaudeTranslateRequest,
  type RemoteClaudeTranslateResult,
  type RemoteClaudeTranslatorConfig,
  type RemoteClaudeTranslatorDirection,
  type RemoteClaudeTranslatorTestResult
} from '#shared/native-chat/settings/remote-claude-translator-settings'

const TRANSLATE_TIMEOUT_MS = 25_000

let registered = false

function buildCompletionsUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '')
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed
  }
  if (trimmed.endsWith('/v1')) {
    return `${trimmed}/chat/completions`
  }
  return `${trimmed}/v1/chat/completions`
}

function buildSystemPrompt(
  direction: RemoteClaudeTranslatorDirection,
  preserveTerms: readonly string[]
): string {
  const preserveClause =
    preserveTerms.length > 0
      ? `\n- Always keep these specific terms untranslated in English: ${preserveTerms.join(', ')}.`
      : ''

  if (direction === 'to-en') {
    return [
      'You are a precise translator converting a user message into clear, natural, idiomatic English for an AI coding assistant.',
      'Rules:',
      '- Handle both software engineering / AI topics and everyday life / news topics accurately.',
      '- Preserve all code snippets, inline code (`...`), file paths, URLs, CLI commands, flags, identifiers, JSON/YAML, and Markdown formatting verbatim.',
      '- Preserve the user intent, tone, and technical precision without adding extra commentary.',
      '- If the input is already pure English, return it unchanged.',
      '- Output ONLY the translated English text. Do not wrap it in quotes or explanations.' +
        preserveClause
    ].join('\n')
  }

  return [
    'You are a fast, technical translator helping a developer who reads English well understand English responses faster in concise, natural Simplified Chinese.',
    'Rules:',
    '- Translate explanations and prose into clear, natural Simplified Chinese.',
    '- Keep technical proper nouns, library/framework/tool names, API/symbol names, filenames, file paths, CLI flags, inline code (`...`), URLs, and standard dev terms (such as worktree, PR, hook, token, build, cache, diff, commit, branch, CI/CD, SSH, Keychain, Electron, React, TypeScript) in English — do NOT force awkward literal Chinese translations.',
    '- Preserve all Markdown structure (headings, bullet lists, numbered lists, bold/italic, links, tables) exactly.',
    '- Output ONLY the translated text. Do not add notes, prefixes, or explanations.' +
      preserveClause
  ].join('\n')
}

async function callSingleModel(
  url: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userContent: string
): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      }),
      signal: controller.signal
    })
    if (!response.ok) {
      const bodyText = await response.text().catch(() => '')
      throw new Error(`HTTP ${response.status}: ${bodyText.slice(0, 200)}`)
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>
    }
    const content = data.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('Empty translation response')
    }
    return content.trim()
  } finally {
    clearTimeout(timer)
  }
}

async function translateTextWithFailover(
  direction: RemoteClaudeTranslatorDirection,
  text: string,
  config: RemoteClaudeTranslatorConfig
): Promise<RemoteClaudeTranslateResult> {
  const models = getTranslatorModelChain(config)
  if (!config.baseUrl.trim() || !config.apiKey.trim() || models.length === 0) {
    return { ok: false, error: 'Translator is not fully configured (base URL, API key, or model missing).' }
  }
  if (!needsTranslation(direction, text)) {
    return { ok: true, translated: text, model: models[0], skipped: true }
  }

  const url = buildCompletionsUrl(config.baseUrl)
  const preserveTerms = parseTranslatorList(config.preserveTerms)
  const systemPrompt = buildSystemPrompt(direction, preserveTerms)

  const segments = splitMarkdownForTranslation(text)
  const proseIndices: number[] = []
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    if (seg.kind === 'prose' && needsTranslation(direction, seg.text)) {
      proseIndices.push(i)
    }
  }
  if (proseIndices.length === 0) {
    return { ok: true, translated: text, model: models[0], skipped: true }
  }

  const errors: string[] = []
  for (const model of models) {
    try {
      const outSegments = segments.map((s) => s.text)
      if (proseIndices.length === 1) {
        const idx = proseIndices[0]
        const original = segments[idx].text
        const leadingWs = original.match(/^\s*/)?.[0] ?? ''
        const trailingWs = original.match(/\s*$/)?.[0] ?? ''
        const translated = await callSingleModel(
          url,
          config.apiKey,
          model,
          systemPrompt,
          original.trim()
        )
        outSegments[idx] = `${leadingWs}${translated}${trailingWs}`
      } else {
        // Translate prose segments in parallel for speed while preserving fenced code blocks untouched.
        await Promise.all(
          proseIndices.map(async (idx) => {
            const original = segments[idx].text
            const leadingWs = original.match(/^\s*/)?.[0] ?? ''
            const trailingWs = original.match(/\s*$/)?.[0] ?? ''
            const translated = await callSingleModel(
              url,
              config.apiKey,
              model,
              systemPrompt,
              original.trim()
            )
            outSegments[idx] = `${leadingWs}${translated}${trailingWs}`
          })
        )
      }
      return { ok: true, translated: outSegments.join('\n'), model }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${model}: ${message}`)
    }
  }

  return { ok: false, error: errors.join(' | ') }
}

export function registerRemoteClaudeTranslatorHandlers(): void {
  if (registered) {
    return
  }
  registered = true

  ipcMain.handle(
    'remoteTranslator:translate',
    async (event, req: RemoteClaudeTranslateRequest): Promise<RemoteClaudeTranslateResult> => {
      if (!isFullTrustUIRenderer(event.sender)) {
        return { ok: false, error: 'Unauthorized renderer' }
      }
      if (!req || typeof req.text !== 'string' || !req.config) {
        return { ok: false, error: 'Invalid translate request' }
      }
      return translateTextWithFailover(req.direction, req.text, req.config)
    }
  )

  ipcMain.handle(
    'remoteTranslator:test',
    async (event, config: RemoteClaudeTranslatorConfig): Promise<RemoteClaudeTranslatorTestResult> => {
      if (!isFullTrustUIRenderer(event.sender)) {
        return { ok: false, error: 'Unauthorized renderer' }
      }
      const started = Date.now()
      const result = await translateTextWithFailover(
        'to-en',
        '请帮我检查当前分支的 TypeScript 编译错误。',
        config
      )
      if (!result.ok) {
        return { ok: false, error: result.error }
      }
      return {
        ok: true,
        model: result.model,
        latencyMs: Date.now() - started,
        sample: result.translated
      }
    }
  )
}
