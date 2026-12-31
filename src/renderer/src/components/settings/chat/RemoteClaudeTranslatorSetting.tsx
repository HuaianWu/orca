import { useState } from 'react'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import {
  DEFAULT_REMOTE_CLAUDE_TRANSLATOR_CONFIG,
  type RemoteClaudeTranslatorConfig
} from '#shared/native-chat/settings/remote-claude-translator-settings'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SearchableSetting } from '../section-layout/SearchableSetting'

export function RemoteClaudeTranslatorSetting({
  settings,
  updateSettings,
  forceVisible
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
  forceVisible?: boolean
}): React.JSX.Element {
  const config: RemoteClaudeTranslatorConfig = {
    ...DEFAULT_REMOTE_CLAUDE_TRANSLATOR_CONFIG,
    ...settings.remoteClaudeTranslator
  }

  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{
    ok: boolean
    text: string
  } | null>(null)

  const patchConfig = (patch: Partial<RemoteClaudeTranslatorConfig>) => {
    void updateSettings({
      remoteClaudeTranslator: {
        ...config,
        ...patch
      }
    })
  }

  const handleTest = async () => {
    if (!window.api?.remoteTranslator) {
      setTestResult({ ok: false, text: 'Translator IPC bridge unavailable.' })
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.api.remoteTranslator.test(config)
      if (res.ok) {
        setTestResult({
          ok: true,
          text: `OK (${res.model}, ${res.latencyMs}ms): ${res.sample}`
        })
      } else {
        setTestResult({ ok: false, text: res.error })
      }
    } catch (error) {
      setTestResult({
        ok: false,
        text: error instanceof Error ? error.message : String(error)
      })
    } finally {
      setTesting(false)
    }
  }

  return (
    <SettingsGroup id="chat-remote-claude-translator" title="Remote Claude Translator">
      <SearchableSetting
        id="chat-remote-claude-translator-config"
        title="Remote Claude Translator"
        description="Locally translate Chinese prompts to English before sending to remote Claude, and translate English replies back to Chinese for display. Zero footprint on remote Claude CLI."
        keywords={['translate', 'translator', 'claude', 'remote', 'chinese', 'english', '翻译']}
        className="max-w-none"
        forceVisible={forceVisible}
      >
        <div className="space-y-4 rounded-lg border border-border/60 bg-card/40 p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="text-sm font-medium text-foreground">
                Enable local translation for remote Claude
              </div>
              <div className="text-xs text-muted-foreground">
                Translates user messages (ZH → EN) and assistant prose / questions (EN → ZH) locally
                in Electron. Skips thinking blocks, tool calls, diffs, and code blocks.
              </div>
            </div>
            <Switch
              checked={config.enabled}
              onCheckedChange={(checked) => patchConfig({ enabled: checked })}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-medium text-foreground">
                Target Remote Hosts (empty = all remote hosts)
              </span>
              <Input
                value={config.targetHosts}
                onChange={(e) => patchConfig({ targetHosts: e.target.value })}
                placeholder="nz.huaian.io"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-foreground">LLM Base URL</span>
              <Input
                value={config.baseUrl}
                onChange={(e) => patchConfig({ baseUrl: e.target.value })}
                placeholder="https://llm.jzxhnh.com"
              />
            </label>

            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-foreground">API Key (stored locally)</span>
              <div className="flex gap-2">
                <Input
                  type={showKey ? 'text' : 'password'}
                  value={config.apiKey}
                  onChange={(e) => patchConfig({ apiKey: e.target.value })}
                  placeholder="sk-..."
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowKey((prev) => !prev)}
                >
                  {showKey ? 'Hide' : 'Show'}
                </Button>
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-foreground">Primary Model</span>
              <Input
                value={config.primaryModel}
                onChange={(e) => patchConfig({ primaryModel: e.target.value })}
                placeholder="qwen3.8-27b-bf16"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-foreground">Fallback Model 1</span>
              <Input
                value={config.fallbackModel1}
                onChange={(e) => patchConfig({ fallbackModel1: e.target.value })}
                placeholder="qwen3.8-flash-next-fp8"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-foreground">Fallback Model 2</span>
              <Input
                value={config.fallbackModel2}
                onChange={(e) => patchConfig({ fallbackModel2: e.target.value })}
                placeholder="deepseek-v4-flash"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-foreground">
                Preserve Terms (optional, keep in English)
              </span>
              <Input
                value={config.preserveTerms}
                onChange={(e) => patchConfig({ preserveTerms: e.target.value })}
                placeholder="Orca, Worktree, Tailscale"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={testing}
              onClick={() => void handleTest()}
            >
              {testing ? 'Testing...' : 'Test Translation'}
            </Button>
            {testResult ? (
              <span
                className={
                  testResult.ok ? 'text-xs text-emerald-500' : 'text-xs text-destructive'
                }
              >
                {testResult.text}
              </span>
            ) : null}
          </div>
        </div>
      </SearchableSetting>
    </SettingsGroup>
  )
}
