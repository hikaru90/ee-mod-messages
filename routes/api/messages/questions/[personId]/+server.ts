import { toolError } from 'eigen-sdk/official'
import { messagesMessages } from '../../../../../messages'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { questionsRoute } from '../../../../../questions-run'

/** The open questions the person and this member asked each other by name (questions.list with_person). */
export const GET: RequestHandler = ({ locals, params, request }) =>
  questionsRoute({ request, locals }, 'Loading the questions in a DM (/api/messages)', 'questions.list', async (locale) => ({
    with_person: params.personId,
    status: 'open',
  }))

/** { text } — ask this member a question from the DM (questions.ask to that one person). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  questionsRoute(
    { request, locals },
    'Asking a question in a DM (/api/messages)',
    'questions.ask',
    async (locale) => {
      const body = (await request.json().catch(() => null)) as { text?: unknown } | null
      if (!body || typeof body.text !== 'string' || !body.text.trim())
        throw toolError('invalid_input', messagesMessages.t('messages_error_text_required', locale))
      return { text: body.text.trim(), person_ids: [params.personId] }
    },
    (question) => ({ question }),
  )
