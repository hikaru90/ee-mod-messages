import { json } from '@sveltejs/kit'
import { pageHost, pageRefusal, readerLocale, teamQuestionErrorCode, toolError, toolErrorStatus, type Locale, type ReaderRequestEvent, type TeamQuestionErrorCode } from 'eigen-sdk/official'
import { messagesMessages } from './messages'

/**
 * Questions in a DM (wish: "I don't see questions in Messages, for each person"):
 * the DM header shows the open team questions the two asked each other and asks
 * one in place. Messages owns no questions: every read and write runs the
 * memory module's questions.* registry tools as the signed-in person, by name
 * (no module import), the same tools the CLI and the assistant use.
 */
export async function liveRunTool(userId: string, tool: string, input: Record<string, unknown>, locale: Locale): Promise<unknown> {
  const host = pageHost()
  const member = await host.member(userId)
  if (!member) throw toolError('permission_denied', messagesMessages.t('messages_error_questions_members_only', locale))
  return host.run(tool, input, {
    principal: { id: userId, kind: 'human', roles: member.roles },
    requestId: crypto.randomUUID(),
  })
}

const QUESTION_STATUS: Record<TeamQuestionErrorCode, number> = {
  invalid: 400,
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  brain_failed: 502,
}

function statusOf(err: unknown): number | null {
  const refused = toolErrorStatus(err)
  if (refused !== null) return refused
  const question = teamQuestionErrorCode(err)
  return question === null ? null : QUESTION_STATUS[question]
}

/** Signed-in only; runs one questions.* tool and answers its output (or the one error shape with the tool's status). */
export async function questionsRoute(
  event: ReaderRequestEvent & { locals: App.Locals },
  attempted: string,
  tool: string,
  /** The tool's input; refusals in `locale` (the reader's language). */
  input: (locale: Locale) => Promise<Record<string, unknown>>,
  shape: (out: unknown) => unknown = (out) => out,
): Promise<Response> {
  const user = event.locals.user
  const locale = await readerLocale(event)
  if (!user) return json(pageRefusal(messagesMessages.t('messages_error_sign_in_first', locale), { attempted }), { status: 401 })
  let args: Record<string, unknown> | undefined
  try {
    args = await input(locale)
    return json(shape(await liveRunTool(user.id, tool, args, locale)))
  } catch (err) {
    const report = pageHost().errorReport(err, {
      attempted,
      tool,
      input: args,
      plain: (e) => (e instanceof Error ? e.message : String(e)),
    })
    const status = statusOf(err)
    if (status === null) console.error('[messages] questions request failed', err)
    return json(report, { status: status ?? 500 })
  }
}
