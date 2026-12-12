import { describe, expect, it } from 'vitest'
import { coworkerEmail, mentionNamesOf } from 'eigen-sdk/official/published/coworkers/handle'
import { renderMessageMarkdown } from './markdown'

// Ported from the core's src/lib/coworkers/handle.spec.ts: the names the messages page highlights
// (mentionNamesOf, the co-workers module's published rule) rendered by this module's markdown.

const CW_ID = '1a2b3c4d-0000-4000-8000-000000000001'
const nova = { id: CW_ID, name: 'Nova Lee', email: coworkerEmail('nova-lee', CW_ID), kind: 'coworker' as const }
const olga = { id: 'u-olga', name: 'Olga Owner', email: 'olga@example.com', kind: 'human' as const }

describe('@mention highlighting with mentionNamesOf', () => {
  it('a person: their email-local handle is highlighted', () => {
    const bea = { id: 'u-bea', name: 'Bea Marquez', email: 'bea.m@example.com', kind: 'human' as const }
    expect(renderMessageMarkdown('ask @bea.m now', { names: mentionNamesOf(bea) })).toContain('<span data-mention="other">@bea.m</span>')
  })

  it('highlights the whole handle of a co-worker, and not its first name alone', () => {
    const names = [...mentionNamesOf(olga), ...mentionNamesOf(nova)]
    const whole = renderMessageMarkdown('@nova-lee what is our story?', { names })
    expect(whole).toContain('<span data-mention="other">@nova-lee</span>')
    const first = renderMessageMarkdown('@Nova what is our story?', { names })
    expect(first).not.toContain('data-mention')
  })
})
