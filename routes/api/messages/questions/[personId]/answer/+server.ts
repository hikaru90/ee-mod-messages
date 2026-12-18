import { toolError } from 'eigen-sdk/official'
import { messagesMessages } from '../../../../../../messages'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { questionsRoute } from '../../../../../../questions-run'

/** { question_id, text } — answer a question from the DM's questions pop-up (questions.answer as the person). */
export const POST: RequestHandler = ({ locals, request }) =>
  questionsRoute(
    { request, locals },
    'Answering a question in a DM (/api/messages)',
    'questions.answer',
    async (locale) => {
      const body = (await request.json().catch(() => null)) as { question_id?: unknown; text?: unknown } | null
      if (!body || typeof body.question_id !== 'string' || !body.question_id)
        throw toolError('invalid_input', messagesMessages.t('messages_error_question_id_required', locale))
      if (typeof body.text !== 'string' || !body.text.trim()) throw toolError('invalid_input', messagesMessages.t('messages_error_text_required', locale))
      return { question_id: body.question_id, text: body.text.trim() }
    },
    (question) => ({ question }),
  )
