import { ipcRenderer } from 'electron'
import type {
  RemoteClaudeTranslateRequest,
  RemoteClaudeTranslateResult,
  RemoteClaudeTranslatorConfig,
  RemoteClaudeTranslatorTestResult
} from '../../../shared/native-chat/settings/remote-claude-translator-settings'

export type RemoteClaudeTranslatorApi = {
  translate: (req: RemoteClaudeTranslateRequest) => Promise<RemoteClaudeTranslateResult>
  test: (config: RemoteClaudeTranslatorConfig) => Promise<RemoteClaudeTranslatorTestResult>
}

export const remoteTranslatorApi: RemoteClaudeTranslatorApi = {
  translate: (req) => ipcRenderer.invoke('remoteTranslator:translate', req),
  test: (config) => ipcRenderer.invoke('remoteTranslator:test', config)
}
