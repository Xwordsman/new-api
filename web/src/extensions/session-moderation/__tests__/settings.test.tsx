/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import type { Settings } from '../api'
import { RecordDetails } from '../record-details'
import { Records } from '../records'
import {
  ModerationPanel,
  SessionModerationSettingsPage,
} from '../settings-page'

const settings: Settings = {
  revision: 3,
  mode: 'shadow',
  external: false,
  reviewer: 'standard',
  gemini_channel: 0,
  channel: 0,
  model: '',
  api: 'chat_completions',
  fallback_channel: 0,
  fallback_model: '',
  max_output: 600,
  json_mode: 'text',
  context_chars: 6000,
  groups: [],
  block_message: '',
  warn_after: 0,
  additional_keywords: false,
  timeout: 10,
  workers: 4,
  capacity: 200,
  first: 5,
  interval: 20,
  max_interval: 200,
  sync_risk: false,
  require_urgent: false,
  system_action: false,
  template: 'balanced',
  instructions: '',
  targets: '',
  rules: {
    bio: {
      action: 'block_after',
      severity: 'high',
      confidence: 0.95,
      alert: true,
    },
  },
  keywords: ['ordinary'],
  priority: ['priority'],
  match: true,
  threshold: 3,
  window_hours: 24,
  refusals: 3,
  key_refusals: 6,
  window_minutes: 10,
  hold_minutes: 30,
  exempt: [42],
  retention: 30,
  store_excerpts: false,
  store_reasons: true,
  store_evidence: false,
  excerpt_unsafe: true,
  excerpt_uncertain: true,
  excerpt_upstream: true,
  excerpt_failures: true,
  excerpt_history: false,
  allow_sample_percent: 0,
  excerpt_retention: 7,
  notify_user: false,
  notify_admin: true,
  daily_limit: 3,
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('keeps reviewer settings and release actions out of read-only access', async () => {
  const client = createAppQueryClient()
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/overview')
        ? { days: [] }
        : {
            total: 1,
            items: [
              {
                id: 'active-session',
                user_id: 7,
                username: '',
                token_id: 42,
                scope: 'session',
                requests: 1,
                next_check: 2,
                last_seen: 86400,
                cause: 11,
                expires_at: 4102444800,
              },
            ],
          },
    },
  }))
  render(
    <QueryClientProvider client={client}>
      <ModerationPanel accessKey='staff' canRelease={false} />
    </QueryClientProvider>
  )
  await screen.findByRole('combobox', { name: 'Days' })
  expect(
    screen.queryByRole('tab', { name: 'Settings' })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('Review queue')).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Sessions' }))
  await screen.findByTitle('active-session')
  expect(screen.getByText('#7')).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Release' })
  ).not.toBeInTheDocument()
  expect(get.mock.calls.map(([url]) => url.split('/').pop())).toEqual([
    'overview',
    'records',
  ])
  client.clear()
})

it('opens ungrouped refusal and user records with the selected filters', async () => {
  const client = createAppQueryClient()
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url, opts) => {
    if (url.endsWith('/overview')) {
      const days = [{ day: 86400, refusals: 3, reviewed_refusals: 2 }]
      return { data: { success: true, data: { days } } }
    }
    const params = opts?.params as Record<string, string> | undefined
    const items =
      params?.view === 'users'
        ? [
            {
              user_id: 42,
              username: 'sample-user',
              incidents: 1,
              keys: 1,
              sessions: 1,
            },
          ]
        : []
    return { data: { success: true, data: { total: items.length, items } } }
  })
  render(
    <QueryClientProvider client={client}>
      <ModerationPanel accessKey='staff' canRelease={false} />
    </QueryClientProvider>
  )
  await user.click(
    await screen.findByRole('button', {
      name: 'Refusals without an AI verdict',
    })
  )
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(expect.stringContaining('/records'), {
      params: {
        p: 1,
        page_size: 20,
        view: 'upstream',
        ai_review: 'missing',
        from: 86400,
        until: 172800,
      },
    })
  )
  await user.click(screen.getByRole('tab', { name: 'Risk users' }))
  await user.click(
    await screen.findByRole('button', { name: 'Moderation records' })
  )
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(expect.stringContaining('/records'), {
      params: { p: 1, page_size: 20, view: 'records', user: '42' },
    })
  )
  client.clear()
})

it('previews enforcement and excerpt changes before applying them', async () => {
  const user = userEvent.setup()
  const client = createAppQueryClient()
  const configured = {
    ...settings,
    external: true,
    channel: 33,
    model: 'review',
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/channels')
        ? [{ id: 33, type: 1, models: 'review', name: 'Reviewer' }]
        : { days: [] },
    },
  }))
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: configured } })
  render(
    <QueryClientProvider client={client}>
      <ModerationPanel settings={configured} canRelease accessKey='root' />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('tab', { name: 'Settings' }))
  await user.click(
    screen.getByRole('button', { name: 'Apply enforcement preset' })
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('alertdialog')).toHaveTextContent('100%')
  expect(save).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      '/api/extensions/session-moderation/admin/settings',
      expect.objectContaining({
        mode: 'enforce',
        sync_risk: true,
        require_urgent: true,
        system_action: false,
        store_excerpts: true,
        allow_sample_percent: 100,
        excerpt_history: false,
        channel: 33,
        model: 'review',
        exempt: [42],
        first: 1,
        max_interval: 20,
        rules: { bio: { ...settings.rules.bio, action: 'block' } },
      })
    )
  )
  client.clear()
})

it('uses independent modes and confirms enforcement across tabs', async () => {
  const user = userEvent.setup()
  const client = createAppQueryClient()
  const updated = { ...settings, mode: 'enforce', revision: 4 }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/overview')
        ? {
            queue: { pending: 0, running: 0, dropped: 0, checked: 602 },
            gateway: [{ day: 86400, requests: 10, covered: 1 }],
            sampling: [{ day: 86400, since: 87000, requests: 9, inputs: 6 }],
            days: [
              {
                day: 86400,
                reviews: 2,
                allowed: 1,
                blocked: 3,
                attempts: 4,
                submitted: 3,
                excerpts: 2,
                complete: 1,
                refusals: 5,
                reviewed_refusals: 3,
                blocked_retries: 2,
                risks: 1,
                tokens: 60,
                old_only: 1,
                new_only: 1,
              },
            ],
            timings: [],
            failures: [{ verdict: 'invalid_review', partial: '', hits: 2 }],
          }
        : settings,
    },
  }))
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: updated } })
  render(
    <QueryClientProvider client={client}>
      <SessionModerationSettingsPage />
    </QueryClientProvider>
  )
  await screen.findByText('1970-01-02')
  expect(
    screen.getAllByText('Gateway requests')[0].nextElementSibling
  ).toHaveTextContent(/^10$/)
  expect(
    screen.getAllByText('Requests with new user text')[0].nextElementSibling
  ).toHaveTextContent(/^6$/)
  expect(
    screen.getAllByText('Sent to AI')[0].nextElementSibling
  ).toHaveTextContent(/^3$/)
  expect(
    screen.getAllByText('AI review coverage')[0].nextElementSibling
  ).toHaveTextContent(/^10%$/)
  expect(
    screen.getAllByText('Available excerpts')[0].nextElementSibling
  ).toHaveTextContent(/^2$/)
  expect(screen.getByText('Checked').nextElementSibling).toHaveTextContent(
    /^2$/
  )
  expect(
    screen.getByText('Blocked requests').nextElementSibling
  ).toHaveTextContent(/^3$/)
  expect(
    screen.getByRole('button', { name: 'Refusals with an AI verdict' })
      .parentElement?.nextElementSibling
  ).toHaveTextContent(/^3$/)
  expect(
    screen.getByRole('button', { name: 'Refusals without an AI verdict' })
      .parentElement?.nextElementSibling
  ).toHaveTextContent(/^2$/)
  expect(
    screen.getByRole('button', { name: 'Blocked retries' }).parentElement
      ?.nextElementSibling
  ).toHaveTextContent(/^2$/)
  expect(screen.queryByText('602')).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('Observe only')
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Excerpt sampling for allowed requests is off.'
  )
  expect(screen.getByText('50%')).toBeInTheDocument()
  expect(screen.getByText('25%')).toBeInTheDocument()
  expect(
    screen.getByText('Review response is incomplete or invalid')
  ).toBeInTheDocument()
  expect(screen.queryByText(/legacy/i)).not.toBeInTheDocument()
  await user.click(await screen.findByRole('tab', { name: 'Settings' }))
  const mode = screen.getByRole('combobox', {
    name: 'Mode',
  }) as HTMLSelectElement
  expect(Array.from(mode.options, (option) => option.text)).toEqual([
    'Off',
    'Observe only',
    'Enforce rules',
  ])
  expect(
    screen.getByText(/Observation mode records results/)
  ).toHaveTextContent('can alert subscribed root administrators')
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Mode' }),
    'enforce'
  )
  await user.click(screen.getByRole('tab', { name: 'Moderation policy' }))
  expect(screen.getByRole('spinbutton', { name: 'Confidence' })).toHaveValue(
    0.95
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  const confirm = await screen.findByRole('button', { name: 'Continue' })
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Enforce rules')
  expect(screen.getByRole('alertdialog')).not.toHaveTextContent(/legacy/i)
  expect(save).not.toHaveBeenCalled()
  await user.click(confirm)
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      '/api/extensions/session-moderation/admin/settings',
      { ...settings, mode: 'enforce' }
    )
  )
  client.clear()
})

it('loads records and review channels only through session moderation', async () => {
  const client = createAppQueryClient()
  const user = userEvent.setup()
  const base = '/api/extensions/session-moderation/admin'
  const responses: Record<string, unknown> = {
    [`${base}/settings`]: settings,
    [`${base}/overview`]: {
      queue: { pending: 0, running: 0, dropped: 0 },
      days: [],
      timings: [],
    },
    [`${base}/channels`]: [
      { id: 5, name: 'Reviewer', type: 1, models: 'sample' },
      { id: 6, name: 'Backup', type: 1, models: 'fallback' },
    ],
    [`${base}/records`]: {
      total: 30,
      items: [
        {
          id: 7,
          username: 'sample-user',
          user_id: 42,
          created: 86400,
          request_id: 'session-123',
          preview: 'Review this example',
          reason: 'Example assessment',
          mode: 'shadow',
          action: 'allow',
          verdict: 'allow',
          old_decision: 'previous-result',
        },
      ],
    },
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: { success: true, data: responses[url] },
  }))
  render(
    <QueryClientProvider client={client}>
      <SessionModerationSettingsPage />
    </QueryClientProvider>
  )
  await user.click(
    await screen.findByRole('tab', { name: 'Moderation records' })
  )
  await screen.findByText('session-123')
  expect(screen.getByText('Review this example')).toBeInTheDocument()
  expect(screen.getByText('Example assessment')).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'sample-user' })
  ).toBeInTheDocument()
  expect(screen.getByText('#42')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(`${base}/records`, {
      params: { view: 'records', p: 2, page_size: 20 },
    })
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Username' }),
    ' sample-user {Enter}'
  )
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(`${base}/records`, {
      params: { view: 'records', p: 1, page_size: 20, username: 'sample-user' },
    })
  )
  await user.click(screen.getByRole('button', { name: 'With excerpts only' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(`${base}/records`, {
      params: {
        view: 'records',
        p: 1,
        page_size: 20,
        username: 'sample-user',
        with_excerpt: true,
      },
    })
  )
  await user.click(screen.getByRole('button', { name: 'Group by hour' }))
  await screen.findByText('Requests / Sessions')
  expect(screen.queryByText('previous-result')).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Settings' }))
  await user.click(
    screen.getByRole('switch', { name: 'Enable semantic review' })
  )
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Review channel' }),
    await screen.findByRole('option', { name: 'Reviewer (#5)' })
  )
  const fallback = screen.getByRole('combobox', {
    name: 'Fallback review channel',
  })
  await user.selectOptions(fallback, '6')
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Fallback review model' }),
    'fallback'
  )
  expect(
    screen.getByRole('combobox', { name: 'Fallback review model' })
  ).toHaveValue('fallback')
  await user.selectOptions(fallback, '0')
  expect(
    screen.getByRole('combobox', { name: 'Fallback review model' })
  ).toBeDisabled()
  await user.click(screen.getByRole('tab', { name: 'Restrictions' }))
  expect(
    screen.getByRole('switch', { name: 'Save redacted review reasons' })
  ).toBeChecked()
  expect(
    screen.getByRole('switch', { name: 'Save redacted evidence' })
  ).not.toBeChecked()
  await user.click(
    screen.getByRole('switch', { name: 'Store redacted excerpts for replay' })
  )
  expect(screen.getByRole('switch', { name: 'Flagged by AI' })).toBeChecked()
  expect(
    screen.getByRole('spinbutton', { name: /Allowed requests to sample/ })
  ).toHaveValue(0)
  expect(
    screen.getByRole('spinbutton', {
      name: /Excerpt, evidence and reason retention/,
    })
  ).toHaveValue(7)
  expect(get.mock.calls.every(([url]) => url.startsWith(`${base}/`))).toBe(true)
  client.clear()
})

it('shows text truncation with the result and retention status in the request column', async () => {
  const client = createAppQueryClient()
  const review = {
    created: 86400,
    user_id: 42,
    verdict: 'allow',
    partial: 'text_limit',
    action: 'observe',
    mode: 'shadow',
  }
  const items = [
    { ...review, id: 1, excerpt_status: 'missing', reason: 'Routine request' },
    {
      ...review,
      id: 2,
      source: 'upstream',
      verdict: 'cyber_policy',
      category: 'cyber',
      excerpt_status: 'available',
      preview: 'Saved excerpt',
    },
    { ...review, id: 3, partial: '', excerpt_status: 'restricted' },
    { ...review, id: 4, partial: '', excerpt_status: 'expired' },
  ]
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items, total: items.length } },
  })
  render(
    <QueryClientProvider client={client}>
      <Records
        view='records'
        settings={{ ...settings, store_excerpts: true }}
        accessKey='root'
        canRelease
      />
    </QueryClientProvider>
  )
  await screen.findByText('Routine request')
  expect(
    screen.getByText('Excerpt sampling for allowed requests is off.')
  ).toBeInTheDocument()
  for (const name of [
    /^Allow\s*Review input truncated$/,
    /^Upstream refusal\s*Review input truncated$/,
    'cyber_policy',
    'Potential cybersecurity risk',
    'No excerpt saved',
    'Saved excerpt',
    'You do not have permission to view excerpts.',
    'Expired',
  ]) {
    expect(screen.getByRole('cell', { name })).toBeInTheDocument()
  }
  const user = userEvent.setup()
  await user.click(screen.getByRole('combobox', { name: 'Category' }))
  expect(
    await screen.findByRole('option', { name: 'Potential cybersecurity risk' })
  ).toBeInTheDocument()
  client.clear()
})

it.each([
  ['available', 'Example from the current user'],
  ['restricted', 'You do not have permission to view excerpts.'],
  ['expired', 'This excerpt has expired.'],
  ['missing', 'No excerpt was saved for this request.'],
] as const)(
  'explains %s excerpts and only offers replay for stored text',
  async (status, message) => {
    const client = createAppQueryClient()
    const excerpt =
      status === 'available'
        ? JSON.stringify([
            { source: 'current', text: message, matches: ['current'] },
            { source: 'omitted', text: '' },
          ])
        : undefined
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 7,
          user_id: 42,
          created: 86400,
          source: 'upstream',
          verdict: 'content_filter',
          local_verdict: 'allow',
          excerpt_status: status,
          excerpt,
        },
      },
    })
    render(
      <QueryClientProvider client={client}>
        <RecordDetails
          id={7}
          settings={{ ...settings, external: true }}
          accessKey='root'
          onReview={vi.fn()}
          onUser={vi.fn()}
        />
      </QueryClientProvider>
    )
    expect(await screen.findByText(message)).toBeInTheDocument()
    const replay = screen.queryByRole('button', {
      name: 'Replay with review model',
    })
    if (status === 'available') {
      expect(screen.getByText('Current input')).toBeInTheDocument()
      expect(
        screen.getByText(/Matched keywords · current \(#18\)/)
      ).toBeInTheDocument()
      expect(
        screen.getByText('Only part of the reviewed context was saved.')
      ).toBeInTheDocument()
      expect(screen.getByText('Allow')).toBeInTheDocument()
      expect(replay).toBeEnabled()
    } else expect(replay).toBeNull()
    client.clear()
  }
)

it('switches reviewers, tests the selected Gemini channel and keeps the DeepSeek settings', async () => {
  const client = createAppQueryClient()
  const user = userEvent.setup()
  const current = {
    ...settings,
    external: true,
    channel: 5,
    model: 'deepseek-v4.1-flash',
    fallback_channel: 6,
    fallback_model: 'backup',
  }
  const selected = {
    ...current,
    reviewer: 'gemini-decision-2',
    gemini_channel: 8,
  }
  const channels = [
    { id: 5, name: 'DeepSeek', type: 1, models: current.model },
    { id: 6, name: 'Backup', type: 1, models: current.fallback_model },
    { id: 7, name: 'Other Gemini', type: 24, models: 'gemini-flash' },
    {
      id: 8,
      name: 'Decisions',
      type: 24,
      models: 'gemini-flash,gemini-decision-2',
    },
    { id: 9, name: 'Wrong API', type: 1, models: 'gemini-decision-2' },
  ]
  const base = '/api/extensions/session-moderation/admin'
  const responses: Record<string, unknown> = {
    [`${base}/settings`]: current,
    [`${base}/channels`]: channels,
    [`${base}/overview`]: { days: [] },
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: { success: true, data: responses[url] },
  }))
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        reviewer: '#8 gemini-decision-2',
        sample: {},
        assessment: { verdict: 'review_filtered' },
        action: 'observe',
        prompt: 'Gemini questions',
        tokens: 0,
        latency_ms: 10,
      },
    },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: selected } })
  render(
    <QueryClientProvider client={client}>
      <SessionModerationSettingsPage />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('tab', { name: 'Settings' }))
  const provider = () =>
    screen.getByRole('combobox', { name: 'Review provider' })
  const channel = () => screen.getByRole('combobox', { name: 'Review channel' })
  await screen.findByRole('option', { name: 'DeepSeek (#5)' })
  expect(provider()).toHaveValue('standard')
  await user.selectOptions(provider(), 'gemini-decision-2')
  expect(
    screen.queryByRole('combobox', { name: 'Fallback review channel' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('combobox', { name: 'Response format' })
  ).not.toBeInTheDocument()
  expect(channel().querySelectorAll('option')).toHaveLength(2)
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(put).not.toHaveBeenCalled()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  await user.selectOptions(channel(), '8')
  await user.click(screen.getByRole('tab', { name: 'Test current policy' }))
  await user.click(screen.getByRole('button', { name: 'Test review model' }))
  await screen.findByText('The review provider declined to evaluate this input')
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith(
    `${base}/test`,
    expect.objectContaining({ settings: selected, semantic: true })
  )
  await user.click(screen.getByRole('tab', { name: 'Review model' }))
  await user.selectOptions(provider(), 'standard')
  expect(channel()).toHaveValue('5')
  expect(screen.getByRole('combobox', { name: 'Review model' })).toHaveValue(
    current.model
  )
  expect(
    screen.getByRole('combobox', { name: 'Fallback review model' })
  ).toHaveValue('backup')
  await user.click(screen.getByRole('tab', { name: 'Test current policy' }))
  expect(screen.queryByText('Gemini questions')).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Review model' }))
  await user.selectOptions(provider(), 'gemini-decision-2')
  expect(channel()).toHaveValue('8')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('alertdialog')).toHaveTextContent(
    'gemini-decision-2 (#8)'
  )
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(`${base}/settings`, selected)
  )
  client.clear()
})
