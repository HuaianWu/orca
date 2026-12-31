import { useEffect, useMemo, useState, type RefObject } from 'react'
import {
  translatePromptToEnglish,
  translateTextToZhOnce,
  useNativeChatTranslator
} from '../translation/native-chat-translator-context'
import { containsCjk } from '#shared/native-chat/settings/remote-claude-translator-settings'
import type { AgentJournalQuestion } from '#shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionPromptResponse } from '#shared/agent-session/requests/prompts/agent-session-question-answer'
import {
  structuredQuestionAnswers,
  structuredQuestionCard
} from '#shared/native-chat/input/questions/structured-agent-question-card'
import { NativeChatQuestionCard } from './NativeChatQuestionCard'
import { nativeChatQuestionsAskedKey } from './native-chat-question-answer-draft'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { AGENT_SESSION_QUESTION_ANSWER_ATTACHMENTS_RUNTIME_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import {
  useNativeChatQuestionAttachments,
  type NativeChatQuestionAttachments,
  type NativeChatQuestionAttachTo
} from './use-native-chat-question-attachments'

type Props = {
  questions: readonly AgentJournalQuestion[]
  /** This prompt's occurrence in its chat, so a half-made answer survives a released view. */
  memoryKey?: string
  onAnswer: (response: AgentSessionPromptResponse) => void
  onCancel: () => void
  onCollapse?: () => void
  isSubmitting?: boolean
  shouldFocus?: boolean
  takesFocusedKeys?: boolean
  answerInputRef?: RefObject<HTMLTextAreaElement | null>
  joinedAbove?: React.ReactNode
  attachTo?: NativeChatQuestionAttachTo
  collapsed?: boolean
}

export function NativeChatStructuredQuestionCard(props: Props): React.JSX.Element {
  // Probed only while a question is open, so empty and approval slots watch nothing.
  const takesFiles =
    useStructuredAgentSessionHostCapabilityState(
      props.attachTo?.target ?? null,
      AGENT_SESSION_QUESTION_ANSWER_ATTACHMENTS_RUNTIME_CAPABILITY
    ) === 'supported'
  return props.attachTo && takesFiles ? (
    <StructuredQuestionCardWithFiles {...props} attachTo={props.attachTo} />
  ) : (
    <StructuredQuestionCard {...props} />
  )
}

function StructuredQuestionCardWithFiles(
  props: Props & { attachTo: NativeChatQuestionAttachTo }
): React.JSX.Element {
  const attachments = useNativeChatQuestionAttachments({
    memoryKey: props.memoryKey,
    attachTo: props.attachTo,
    disabled: props.isSubmitting === true,
    collapsed: props.collapsed === true
  })
  return <StructuredQuestionCard {...props} attachments={attachments} />
}

function StructuredQuestionCard({
  questions,
  onAnswer,
  onCancel,
  onCollapse,
  isSubmitting,
  shouldFocus,
  takesFocusedKeys,
  answerInputRef,
  memoryKey,
  joinedAbove,
  attachTo,
  attachments
}: Props & { attachments?: NativeChatQuestionAttachments }): React.JSX.Element {
  const translator = useNativeChatTranslator()
  const [translatedQuestions, setTranslatedQuestions] = useState<readonly AgentJournalQuestion[]>(
    questions
  )

  useEffect(() => {
    if (!translator.active || !translator.config) {
      setTranslatedQuestions(questions)
      return
    }
    let cancelled = false
    const cfg = translator.config
    void Promise.all(
      questions.map(async (q) => ({
        ...q,
        header: q.header ? await translateTextToZhOnce(q.header, cfg) : q.header,
        question: await translateTextToZhOnce(q.question, cfg),
        options: await Promise.all(
          q.options.map(async (opt) => ({
            ...opt,
            label: await translateTextToZhOnce(opt.label, cfg),
            description: opt.description
              ? await translateTextToZhOnce(opt.description, cfg)
              : opt.description
          }))
        )
      }))
    ).then((next) => {
      if (!cancelled) {
        setTranslatedQuestions(next)
      }
    })
    return () => {
      cancelled = true
    }
  }, [questions, translator.active, translator.config])

  const displayQuestions = translator.active ? translatedQuestions : questions
  const card = structuredQuestionCard(displayQuestions)
  const asked = useMemo(() => nativeChatQuestionsAskedKey(questions), [questions])
  return (
    <NativeChatQuestionCard
      prompt={card.prompt}
      memoryKey={memoryKey}
      savedAnswer={
        attachTo && memoryKey !== undefined
          ? { sessionId: attachTo.sessionId, promptKey: memoryKey, asked }
          : undefined
      }
      allowOther={card.allowOther}
      freeTextInputs={card.freeTextInputs}
      onAnswer={(selections) => {
        const answers = structuredQuestionAnswers(questions, selections)
        if (!answers) {
          return
        }
        if (translator.active && translator.config) {
          const cfg = translator.config
          void (async () => {
            const nextAnswers = []
            for (const ans of answers) {
              if (ans.other && containsCjk(ans.other)) {
                const res = await translatePromptToEnglish(ans.other, cfg)
                if (res.error) {
                  return
                }
                nextAnswers.push({ ...ans, other: res.text })
              } else {
                nextAnswers.push(ans)
              }
            }
            onAnswer({ kind: 'answers', answers: nextAnswers })
          })()
          return
        }
        onAnswer({ kind: 'answers', answers })
      }}
      onCancel={onCancel}
      onCollapse={onCollapse}
      isSubmitting={isSubmitting}
      shouldFocus={shouldFocus}
      takesFocusedKeys={takesFocusedKeys}
      answerInputRef={answerInputRef}
      joinedAbove={joinedAbove}
      attachments={attachments}
    />
  )
}
