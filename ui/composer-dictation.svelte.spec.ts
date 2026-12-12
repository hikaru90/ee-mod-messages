import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { FakeMediaRecorder, installVoiceDoubles } from 'eigen-sdk/official/ui/test-doubles'
import MessageComposer from './message-composer.svelte'
import MessageEdit from './message-edit.svelte'

// Ported from the core's src/lib/voice/voice-dictation.svelte.spec.ts ("dictation in the text boxes"):
// this module's composers; the mic itself (VoiceDictation) is the UI kit's and covered in the core.

const ok = (transcript: string) => new Response(JSON.stringify({ transcript }), { status: 200 })

describe('dictation in the text boxes', () => {
  let doubles: ReturnType<typeof installVoiceDoubles>
  const fetchMock = vi.fn()

  beforeEach(() => {
    doubles = installVoiceDoubles()
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(ok('and the dashboard'))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    doubles.restore()
    vi.unstubAllGlobals()
  })

  async function dictate(testid: string) {
    await page.getByTestId(`${testid}-mic`).click()
    await expect.element(page.getByTestId(`${testid}-bar`)).toBeInTheDocument()
    FakeMediaRecorder.instances.at(-1)!.emitChunk([1, 2, 3])
    await page.getByTestId(`${testid}-send`).click()
    await expect.element(page.getByTestId(`${testid}-mic`)).toBeInTheDocument()
  }

  it('message composer: the bar takes the bottom row; the transcript is appended to what was typed', async () => {
    render(MessageComposer, {
      value: 'Fix the login',
      placeholder: 'Message',
      label: 'Message',
      canSend: true,
      emoji: ['👍'],
      inputTestid: 'composer',
      sendTestid: 'composer-send',
      onsend: vi.fn(),
    })
    await page.getByTestId('composer-voice-mic').click()
    await expect.element(page.getByTestId('composer-send')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('composer-emoji')).not.toBeInTheDocument()
    FakeMediaRecorder.instances.at(-1)!.emitChunk([1])
    await page.getByTestId('composer-voice-send').click()
    await expect.element(page.getByTestId('composer')).toHaveValue('Fix the login and the dashboard')
    await expect.element(page.getByTestId('composer-send')).toBeInTheDocument()
  })

  it('message composer: the recording itself is handed on, to be sent with the transcript', async () => {
    const onrecording = vi.fn()
    render(MessageComposer, {
      placeholder: 'Message',
      label: 'Message',
      canSend: true,
      emoji: ['👍'],
      inputTestid: 'composer',
      sendTestid: 'composer-send',
      onsend: vi.fn(),
      onrecording,
    })
    await dictate('composer-voice')
    await expect.element(page.getByTestId('composer')).toHaveValue('and the dashboard')
    expect(onrecording).toHaveBeenCalledTimes(1)
    const [recording] = onrecording.mock.calls[0]!
    expect(recording.clip).toBeInstanceOf(Blob)
    expect(recording.clip.size).toBeGreaterThan(0)
    expect(recording.durationMs).toBeGreaterThan(0)
  })

  it('message edit: dictation appends to the edited body', async () => {
    const onsave = vi.fn()
    render(MessageEdit, { body: 'Moved the meeting', onsave, oncancel: vi.fn() })
    await dictate('messages-edit-voice')
    await expect.element(page.getByTestId('messages-edit-input')).toHaveValue('Moved the meeting and the dashboard')
    await page.getByTestId('messages-edit-save').click()
    expect(onsave).toHaveBeenCalledWith('Moved the meeting and the dashboard')
  })
})
