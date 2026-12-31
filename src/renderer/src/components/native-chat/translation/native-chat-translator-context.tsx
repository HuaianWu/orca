import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import type { AgentType } from '#shared/agent-status/contracts/agent-status-types'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import {
  needsTranslation,
  shouldTranslateRemoteClaude,
  type RemoteClaudeTranslatorConfig
} from '#shared/native-chat/settings/remote-claude-translator-settings'
import { useAppStoreKey } from '@/store/use-app-store-keys'

type CachedTranslation = {
  translated: string
  model: string
}

const ZH_CACHE_STORAGE_KEY = 'orca.remoteClaudeTranslator.zhCache.v1'
const USER_ZH_STORAGE_KEY = 'orca.remoteClaudeTranslator.userZhMap.v1'
const MAX_ZH_CACHE_ENTRIES = 1500
const MAX_USER_ZH_ENTRIES = 1000

function loadMapFromStorage<V>(storageKey: string, maxEntries: number): Map<string, V> {
  const map = new Map<string, V>()
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return map
    }
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) {
      return map
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return map
    }
    const start = Math.max(0, parsed.length - maxEntries)
    for (let i = start; i < parsed.length; i++) {
      const entry = parsed[i]
      if (Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string') {
        map.set(entry[0], entry[1] as V)
      }
    }
  } catch {
    // Ignore storage read/parse errors and start with an empty cache.
  }
  return map
}

let persistTimer: ReturnType<typeof setTimeout> | null = null

function persistMapToStorage<V>(storageKey: string, map: Map<string, V>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }
    const entries = [...map.entries()]
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(entries))
    } catch {
      // On QuotaExceededError, trim oldest half and retry once.
      const trimmed = entries.slice(Math.floor(entries.length / 2))
      map.clear()
      for (const [k, v] of trimmed) {
        map.set(k, v)
      }
      window.localStorage.setItem(storageKey, JSON.stringify(trimmed))
    }
  } catch {
    // Best-effort local persistence only.
  }
}

function schedulePersistCaches(): void {
  if (persistTimer !== null) {
    return
  }
  persistTimer = setTimeout(() => {
    persistTimer = null
    persistMapToStorage(ZH_CACHE_STORAGE_KEY, zhTranslationCache)
    persistMapToStorage(USER_ZH_STORAGE_KEY, sentOriginalChineseByEnglish)
  }, 500)
}

const zhTranslationCache = loadMapFromStorage<CachedTranslation>(
  ZH_CACHE_STORAGE_KEY,
  MAX_ZH_CACHE_ENTRIES
)
const inflightZhTranslations = new Map<string, Promise<CachedTranslation | null>>()
const sentOriginalChineseByEnglish = loadMapFromStorage<string>(
  USER_ZH_STORAGE_KEY,
  MAX_USER_ZH_ENTRIES
)

function normalizeLookupKey(text: string): string {
  return text.trim().replace(/\r\n/g, '\n')
}

export function rememberTranslatedUserPrompt(originalZh: string, sentEnglish: string): void {
  const key = normalizeLookupKey(sentEnglish)
  if (!key || !originalZh.trim()) {
    return
  }
  sentOriginalChineseByEnglish.delete(key)
  sentOriginalChineseByEnglish.set(key, originalZh)
  while (sentOriginalChineseByEnglish.size > MAX_USER_ZH_ENTRIES) {
    const firstKey = sentOriginalChineseByEnglish.keys().next().value
    if (firstKey === undefined) {
      break
    }
    sentOriginalChineseByEnglish.delete(firstKey)
  }
  schedulePersistCaches()
}

export function lookupOriginalUserPrompt(sentEnglish: string): string | undefined {
  return sentOriginalChineseByEnglish.get(normalizeLookupKey(sentEnglish))
}

export type NativeChatTranslatorContextValue = {
  active: boolean
  config: RemoteClaudeTranslatorConfig | undefined
}

const NativeChatTranslatorContext = createContext<NativeChatTranslatorContextValue>({
  active: false,
  config: undefined
})

export function useNativeChatTranslator(): NativeChatTranslatorContextValue {
  return useContext(NativeChatTranslatorContext)
}

export function NativeChatTranslatorProvider({
  agent,
  target,
  children
}: {
  agent: AgentType
  target: RuntimeClientTarget
  children: ReactNode
}): React.JSX.Element {
  const settings = useAppStoreKey('settings')
  const runtimeEnvironments = useAppStoreKey('runtimeEnvironments')
  const [sshHostnames, setSshHostnames] = useState<string[]>([])

  const config = settings?.remoteClaudeTranslator
  const isRemote = target.kind === 'environment'
  const environmentId = target.kind === 'environment' ? target.environmentId : null

  const environment = useMemo(
    () =>
      environmentId
        ? runtimeEnvironments.find((entry) => entry.id === environmentId)
        : undefined,
    [environmentId, runtimeEnvironments]
  )

  const orcadDeployment = environment?.orcadDeployment
  const sshTargetId =
    (orcadDeployment && 'sshTargetId' in orcadDeployment ? orcadDeployment.sshTargetId : null) ??
    environment?.sshAccess?.sshTargetId ??
    null

  useEffect(() => {
    if (!isRemote || !sshTargetId || !window.api?.ssh?.listTargets) {
      setSshHostnames([])
      return
    }
    let cancelled = false
    void window.api.ssh
      .listTargets()
      .then((targets) => {
        if (cancelled) {
          return
        }
        const match = targets.find((t) => t.id === sshTargetId)
        if (!match) {
          setSshHostnames([])
          return
        }
        const ids = [match.host, match.label, match.configHost].filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0
        )
        setSshHostnames(ids)
      })
      .catch(() => {
        if (!cancelled) {
          setSshHostnames([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [isRemote, sshTargetId])

  const hostIdentifiers = useMemo(() => {
    const ids: string[] = []
    if (environmentId) {
      ids.push(environmentId)
    }
    if (environment) {
      if (environment.name) {
        ids.push(environment.name)
      }
      for (const ep of environment.endpoints ?? []) {
        if (ep.endpoint) {
          ids.push(ep.endpoint)
        }
      }
    }
    ids.push(...sshHostnames)
    return ids
  }, [environment, environmentId, sshHostnames])

  const value = useMemo<NativeChatTranslatorContextValue>(() => {
    const active = shouldTranslateRemoteClaude(config, {
      agent,
      isRemote,
      hostIdentifiers
    })
    return { active, config }
  }, [agent, config, hostIdentifiers, isRemote])

  return (
    <NativeChatTranslatorContext.Provider value={value}>
      {children}
    </NativeChatTranslatorContext.Provider>
  )
}

export async function translatePromptToEnglish(
  text: string,
  config: RemoteClaudeTranslatorConfig
): Promise<{ text: string; translated: boolean; error?: string }> {
  if (!needsTranslation('to-en', text) || !window.api?.remoteTranslator) {
    return { text, translated: false }
  }
  const result = await window.api.remoteTranslator.translate({
    direction: 'to-en',
    text,
    config
  })
  if (!result.ok) {
    return { text, translated: false, error: result.error }
  }
  if (result.skipped) {
    return { text, translated: false }
  }
  rememberTranslatedUserPrompt(text, result.translated)
  return { text: result.translated, translated: true }
}

function makeCacheKey(text: string, config: RemoteClaudeTranslatorConfig): string {
  return `${config.primaryModel}|${config.preserveTerms}|${text}`
}

async function fetchZhTranslation(
  text: string,
  config: RemoteClaudeTranslatorConfig
): Promise<CachedTranslation | null> {
  const key = makeCacheKey(text, config)
  const cached = zhTranslationCache.get(key)
  if (cached) {
    return cached
  }
  const inflight = inflightZhTranslations.get(key)
  if (inflight) {
    return inflight
  }
  const api = window.api?.remoteTranslator
  if (!api) {
    return null
  }
  const promise = api
    .translate({ direction: 'to-zh', text, config })
    .then((result) => {
      if (result.ok && !result.skipped) {
        const entry = { translated: result.translated, model: result.model }
        zhTranslationCache.delete(key)
        zhTranslationCache.set(key, entry)
        while (zhTranslationCache.size > MAX_ZH_CACHE_ENTRIES) {
          const firstKey = zhTranslationCache.keys().next().value
          if (firstKey === undefined) {
            break
          }
          zhTranslationCache.delete(firstKey)
        }
        schedulePersistCaches()
        return entry
      }
      return null
    })
    .catch(() => null)
    .finally(() => {
      inflightZhTranslations.delete(key)
    })

  inflightZhTranslations.set(key, promise)
  return promise
}

export function useTranslatedAssistantText(
  text: string,
  streaming: boolean
): {
  active: boolean
  translatedText: string | null
  translating: boolean
  model: string | null
} {
  const { active, config } = useNativeChatTranslator()
  const [state, setState] = useState<{
    source: string
    translated: string | null
    model: string | null
    translating: boolean
  }>({ source: '', translated: null, model: null, translating: false })

  useEffect(() => {
    if (!active || !config || !text || !needsTranslation('to-zh', text)) {
      return
    }
    const key = makeCacheKey(text, config)
    const cached = zhTranslationCache.get(key)
    if (cached) {
      setState({
        source: text,
        translated: cached.translated,
        model: cached.model,
        translating: false
      })
      return
    }

    let cancelled = false
    // While streaming, debounce slightly so we translate stable chunks instead of every token.
    const delayMs = streaming ? 900 : 80
    const timer = setTimeout(() => {
      if (cancelled) {
        return
      }
      setState((prev) => ({
        source: text,
        translated: prev.source === text ? prev.translated : prev.translated,
        model: prev.model,
        translating: true
      }))
      void fetchZhTranslation(text, config).then((entry) => {
        if (cancelled) {
          return
        }
        setState({
          source: text,
          translated: entry?.translated ?? null,
          model: entry?.model ?? null,
          translating: false
        })
      })
    }, delayMs)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [active, config, streaming, text])

  if (!active || !config || !text || !needsTranslation('to-zh', text)) {
    return { active: false, translatedText: null, translating: false, model: null }
  }

  const cachedNow = zhTranslationCache.get(makeCacheKey(text, config))
  if (cachedNow) {
    return {
      active: true,
      translatedText: cachedNow.translated,
      translating: false,
      model: cachedNow.model
    }
  }

  return {
    active: true,
    translatedText: state.translated,
    translating: state.translating,
    model: state.model
  }
}

export async function translateTextToZhOnce(
  text: string,
  config: RemoteClaudeTranslatorConfig
): Promise<string> {
  if (!needsTranslation('to-zh', text)) {
    return text
  }
  const entry = await fetchZhTranslation(text, config)
  return entry?.translated ?? text
}
