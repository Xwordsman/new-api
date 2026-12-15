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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type VisibilityState,
} from '@tanstack/react-table'
import { act, render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { expect, it, vi } from 'vitest'

import fr from '@/i18n/locales/fr.json'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { useCommonLogsColumns } from '../columns/common-logs-columns'
import { UsageLogGroupColors } from '../usage-log-group-badge'
import { UsageLogsMobileList } from '../usage-logs-mobile-card'
import { UsageLogsProvider, useUsageLogsContext } from '../usage-logs-provider'

const longName = 'enterprise-production-failover-2026-without-any-short-alias'
const log = usageLogSchema.parse({
  id: 1,
  user_id: 2,
  created_at: 1788840000,
  type: 2,
  content: '',
  model_name: longName,
  username: 'production-admin',
  channel: 372,
  channel_name: longName,
  token_name: 'backend-production-token',
  group: 'enterprise-production',
  quota: 123456789,
  use_time: 1.5,
  prompt_tokens: 1200,
  completion_tokens: 800,
  other: JSON.stringify({
    cache_tokens: 300,
    cache_creation_tokens_5m: 200,
    model_ratio: 1,
  }),
})

function Fixture(props: {
  admin?: boolean
  visibility?: VisibilityState
  logs?: UsageLog[]
  loading?: boolean
  desktop?: boolean
}) {
  const columns = useCommonLogsColumns(props.admin ?? true, false)
  const context = useUsageLogsContext()
  const table = useReactTable({
    data: props.logs ?? [log],
    columns,
    getCoreRowModel: getCoreRowModel(),
    state: { columnVisibility: props.visibility ?? {} },
  })
  return (
    <>
      <button type='button' onClick={() => context.setSensitiveVisible(false)}>
        Hide sensitive data
      </button>
      {props.desktop ? (
        table.getRowModel().rows.map((row) => (
          <div key={row.id}>
            {row
              .getVisibleCells()
              .filter(({ column }) =>
                ['token_name', 'prompt_tokens'].includes(column.id)
              )
              .map((cell) => (
                <div key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </div>
              ))}
          </div>
        ))
      ) : (
        <UsageLogsMobileList
          table={table}
          isAdmin={props.admin ?? true}
          logCategory='common'
          isLoading={props.loading}
        />
      )}
    </>
  )
}

function renderLogs(
  props: Parameters<typeof Fixture>[0] = {},
  colors?: Record<string, string>
) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <UsageLogsProvider>
        <UsageLogGroupColors
          groups={['【GPT】Pro企业', '【GPT】PLUS']}
          logs={props.logs ?? [log]}
          colors={colors}
        >
          <Fixture {...props} />
        </UsageLogGroupColors>
      </UsageLogsProvider>
    </QueryClientProvider>
  )
}

it.each([false, true])(
  'uses distinct colors for different groups and reuses the same color across rows (desktop: %s)',
  (desktop) => {
    const plus = '【GPT】PLUS'
    const pro = '【GPT】Pro企业'
    const legacy = 'retired-group'
    renderLogs({
      desktop,
      logs: [
        { ...log, id: 1, group: plus },
        { ...log, id: 2, group: pro },
        { ...log, id: 3, group: '', other: JSON.stringify({ group: plus }) },
        { ...log, id: 4, group: '', other: JSON.stringify({ group: legacy }) },
      ],
    })

    const color = (label: HTMLElement) =>
      label
        .closest<HTMLElement>('[data-slot="status-badge"]')
        ?.style.getPropertyValue('--log-group-hue')
    const plusColors = screen.getAllByText(plus).map(color)
    expect(plusColors).toHaveLength(2)
    expect(plusColors[0]).toBe(plusColors[1])
    const colors = [
      plusColors[0],
      ...[pro, legacy].map((name) => color(screen.getByText(name))),
    ]
    expect(colors.every(Boolean)).toBe(true)
    expect(new Set(colors).size).toBe(3)
  }
)

it.each([false, true])(
  'applies saved colors to groups in the log list (desktop: %s)',
  (desktop) => {
    renderLogs({ desktop }, { [log.group]: '#a23abb' })
    const badge = screen
      .getByText(log.group)
      .closest('[data-slot="status-badge"]')
    expect(badge).toHaveStyle({ color: '#a23abb' })
  }
)

it('shows model mismatch evidence when tapping the mobile model badge', async () => {
  const user = userEvent.setup()
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({
          response_model: {
            requested_model: longName,
            upstream_model: 'mapped-model',
            returned_model: 'unexpected-model',
          },
        }),
      },
    ],
  })
  await user.click(
    screen.getByRole('button', {
      name: `Model: ${longName}, Response model: unexpected-model`,
    })
  )
  const dialog = await screen.findByRole('dialog', { name: 'Model' })
  expect(
    within(dialog).getByText('Response model: unexpected-model')
  ).toBeVisible()
  expect(within(dialog).getByText('mapped-model')).toBeVisible()
  expect(within(dialog).getByText('unexpected-model')).toBeVisible()
})

it('opens long channel text on tap and copies the complete value', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  renderLogs()
  await user.click(
    screen.getByRole('button', { name: `Channel: ${longName} #372` })
  )
  const dialog = await screen.findByRole('dialog', { name: 'Channel' })
  expect(within(dialog).getByText(`${longName} #372`)).toHaveClass(
    '[overflow-wrap:anywhere]'
  )
  await user.click(
    within(dialog).getByRole('button', { name: 'Copy to clipboard' })
  )
  expect(copy).toHaveBeenCalledWith(`${longName} #372`)
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(
    screen.getByRole('button', { name: `Channel: ${longName} #372` })
  ).toHaveFocus()
})

it.each([false, true])(
  'copies the full mobile model name with the keyboard without opening details when there is no mapping or difference (response observed: %s)',
  async (observed) => {
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    renderLogs({
      logs: [
        {
          ...log,
          other: observed
            ? JSON.stringify({
                response_model: {
                  requested_model: longName,
                  upstream_model: longName,
                  returned_model: longName,
                },
              })
            : log.other,
        },
      ],
    })
    const button = screen.getByRole('button', { name: `Model: ${longName}` })
    const modelText = within(button).getByText(longName)
    expect(modelText).toHaveClass(
      'line-clamp-2',
      'leading-5',
      '[overflow-wrap:anywhere]'
    )
    expect(modelText.closest('[data-slot="status-badge"]')).toHaveClass(
      'max-w-full',
      'min-h-6',
      'py-px'
    )
    button.focus()
    await user.keyboard('{Enter}')
    expect(copy).toHaveBeenCalledWith(longName)
    expect(
      screen.queryByRole('dialog', { name: 'Model' })
    ).not.toBeInTheDocument()
  }
)

it('hides sensitive names and disables full-text inspection when privacy is enabled', async () => {
  const user = userEvent.setup()
  renderLogs()
  await user.click(screen.getByRole('button', { name: 'Hide sensitive data' }))
  expect(screen.queryByText('production-admin')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Channel:/ })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Token:/ })
  ).not.toBeInTheDocument()
})

it('respects hidden columns and omits admin fields in the self view', () => {
  renderLogs({
    admin: false,
    visibility: { token_name: false, model_name: false },
  })
  expect(
    screen.queryByRole('button', {
      name: /Channel:|User:|Token:|Group:|Model:/,
    })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('enterprise-production')).not.toBeInTheDocument()
})

it('keeps input, output and cache quantities readable without empty metric cells', () => {
  renderLogs()
  expect(screen.getByText('Input')).toBeVisible()
  expect(screen.getByText('Output')).toBeVisible()
  expect(screen.getByText(/300/)).toBeVisible()
  expect(screen.getByText('Cache ↑ 200')).toBeVisible()
})

it.each([false, true])(
  'shows the cache hit rate next to cache reads using the recorded total input (desktop: %s)',
  async (desktop) => {
    renderLogs({
      desktop,
      logs: [
        {
          ...log,
          prompt_tokens: 68,
          other: JSON.stringify({
            cache_tokens: 932,
            input_tokens_total: 1000,
          }),
        },
      ],
    })

    const rate = screen.getByTitle('Cache hit rate')
    expect(rate).toHaveTextContent('(93.2%)')
    expect(rate.parentElement).toHaveTextContent(/Cache\s*↓\s*932/)

    try {
      i18next.addResourceBundle('fr', 'translation', fr.translation)
      await act(async () => {
        await i18next.changeLanguage('fr')
      })
      expect(screen.getByTitle('Taux de cache')).toHaveTextContent(/93,2\s%/)
    } finally {
      await act(async () => {
        await i18next.changeLanguage('en')
      })
    }
  }
)

it.each([false, true])(
  'colors the displayed cache hit rate at each threshold (desktop: %s)',
  (desktop) => {
    const cases = [
      {
        cacheTokens: 4990,
        text: '(49.9%)',
        colors: ['text-red-700', 'dark:text-red-400'],
      },
      {
        cacheTokens: 5000,
        text: '(50%)',
        colors: ['text-amber-700', 'dark:text-amber-400'],
      },
      {
        cacheTokens: 6990,
        text: '(69.9%)',
        colors: ['text-amber-700', 'dark:text-amber-400'],
      },
      {
        cacheTokens: 7000,
        text: '(70%)',
        colors: ['text-blue-700', 'dark:text-blue-400'],
      },
      {
        cacheTokens: 7990,
        text: '(79.9%)',
        colors: ['text-blue-700', 'dark:text-blue-400'],
      },
      {
        cacheTokens: 8000,
        text: '(80%)',
        colors: ['text-cyan-700', 'dark:text-cyan-400'],
      },
      {
        cacheTokens: 8990,
        text: '(89.9%)',
        colors: ['text-cyan-700', 'dark:text-cyan-400'],
      },
      {
        cacheTokens: 8996,
        text: '(90%)',
        colors: ['text-green-700', 'dark:text-green-400'],
      },
    ]
    renderLogs({
      desktop,
      logs: cases.map(({ cacheTokens }, index) => ({
        ...log,
        id: index + 1,
        other: JSON.stringify({
          cache_tokens: cacheTokens,
          input_tokens_total: 10000,
        }),
      })),
    })

    const rates = screen.getAllByTitle('Cache hit rate')
    expect(rates.map((rate) => rate.textContent)).toEqual(
      cases.map(({ text }) => text)
    )
    cases.forEach(({ colors }, index) => {
      expect(rates[index]).toHaveClass(...colors)
    })
  }
)

it.each([false, true])(
  'uses the appropriate denominator for legacy OpenAI and Anthropic logs (desktop: %s)',
  (desktop) => {
    renderLogs({
      desktop,
      logs: [
        { ...log, id: 1, other: JSON.stringify({ cache_tokens: 0 }) },
        {
          ...log,
          id: 2,
          prompt_tokens: 1000,
          other: JSON.stringify({
            cache_tokens: 950,
            cache_creation_tokens: 100,
          }),
        },
        {
          ...log,
          id: 3,
          prompt_tokens: 60,
          other: JSON.stringify({
            claude: true,
            cache_tokens: 900,
            cache_creation_tokens: 40,
            cache_creation_tokens_5m: 30,
            cache_creation_tokens_1h: 10,
          }),
        },
      ],
    })

    expect(
      screen.getAllByTitle('Cache hit rate').map((rate) => rate.textContent)
    ).toEqual(['(0%)', '(95%)', '(90%)'])
  }
)

it.each([false, true])(
  'omits the rate for missing, inconsistent or locally counted usage (desktop: %s)',
  (desktop) => {
    renderLogs({
      desktop,
      logs: [
        { ...log, id: 1, other: '{}' },
        { ...log, id: 2, other: JSON.stringify({ cache_tokens: 1201 }) },
        {
          ...log,
          id: 3,
          other: JSON.stringify({
            cache_tokens: 0,
            admin_info: { usage_billing_path: 'local' },
          }),
        },
        {
          ...log,
          id: 4,
          other: JSON.stringify({
            cache_tokens: 0,
            admin_info: { local_count_tokens: true },
          }),
        },
      ],
    })

    expect(screen.queryByTitle('Cache hit rate')).not.toBeInTheDocument()
  }
)

it.each([false, true])(
  'shows input and output but hides cache details in the self view (desktop: %s)',
  (desktop) => {
    renderLogs({ desktop, admin: false })
    if (desktop) {
      expect(screen.getByText('1,200 / 800')).toBeVisible()
    } else {
      expect(screen.getByText('1,200')).toBeVisible()
      expect(screen.getByText('800')).toBeVisible()
    }
    expect(screen.queryByText(/Cache\s*↓|↑\s*200/)).not.toBeInTheDocument()
    expect(screen.queryByTitle('Cache hit rate')).not.toBeInTheDocument()
  }
)

it('shows the established empty state when no logs exist', () => {
  renderLogs({ logs: [] })
  expect(screen.getByText('No Logs Found')).toBeVisible()
})

it.each([false, true])(
  'keeps timing in the right column for streaming=%s',
  (streaming) => {
    renderLogs({
      logs: [
        {
          ...log,
          is_stream: streaming,
          use_time: 58,
          other: JSON.stringify({ frt: 58000 }),
        },
      ],
    })
    const row = screen
      .getByRole('button', { name: /^Time:/ })
      .closest('[data-slot="log-time-and-timing"]')
    expect(row).toHaveClass('grid', 'grid-cols-2')
    expect(
      screen.getByRole('button', { name: /^Time:/ }).parentElement
    ).toHaveClass('flex-col', 'justify-between')
    expect(
      within(row as HTMLElement)
        .getByText('Duration')
        .closest('.col-start-2')
    ).not.toBeNull()
    if (streaming) {
      expect(within(row as HTMLElement).getByText('First token')).toBeVisible()
    }
  }
)

it('retains the user avatar and model badge in the mobile summary', () => {
  renderLogs()
  expect(screen.getByText('P')).toBeVisible()
  const modelButton = screen.getByRole('button', { name: `Model: ${longName}` })
  expect(modelButton.querySelector('[data-slot="status-badge"]')).not.toBeNull()
})

it('omits unused token and throughput placeholders for async jobs', () => {
  renderLogs({
    logs: [
      {
        ...log,
        prompt_tokens: 0,
        completion_tokens: 0,
        other: JSON.stringify({ is_task: true }),
      },
    ],
  })
  expect(screen.getByText('Async')).toBeVisible()
  expect(screen.queryByText('Input')).not.toBeInTheDocument()
  const timing = screen
    .getByRole('button', { name: /^Time:/ })
    .closest('[data-slot="log-time-and-timing"]')
  expect(within(timing as HTMLElement).queryByText('—')).not.toBeInTheDocument()
})

it('labels a task whose result was returned in the response as synchronous', () => {
  renderLogs({
    logs: [
      {
        ...log,
        prompt_tokens: 0,
        completion_tokens: 0,
        other: JSON.stringify({ is_task: true, task_sync: true }),
      },
    ],
  })
  expect(screen.getByText('Sync')).toBeVisible()
  expect(screen.queryByText('Async')).not.toBeInTheDocument()
})

it('shows mapped model names in full when inspecting a mobile model badge', async () => {
  const user = userEvent.setup()
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({
          is_model_mapped: true,
          upstream_model_name:
            'provider-production-mapped-model-with-a-long-name',
        }),
      },
    ],
  })
  await user.click(screen.getByRole('button', { name: `Model: ${longName}` }))
  const dialog = await screen.findByRole('dialog', { name: 'Model' })
  expect(within(dialog).getByText('Actual Model')).toBeVisible()
  expect(
    within(dialog).getByText(
      'provider-production-mapped-model-with-a-long-name'
    )
  ).toBeVisible()
})

it('shows loading placeholders without displaying stale log fields', () => {
  renderLogs({ loading: true })
  expect(screen.getByRole('status', { name: 'Loading' })).toHaveAttribute(
    'aria-busy',
    'true'
  )
  expect(
    screen.queryByRole('button', { name: /^Model:/ })
  ).not.toBeInTheDocument()
})

it('labels a no-output upstream failure apart from other errors', () => {
  const errorLog = { ...log, type: 5, quota: 0, content: 'status_code=500' }
  renderLogs({
    logs: [
      { ...errorLog, id: 11 },
      {
        ...errorLog,
        id: 12,
        content: 'status_code=400, Invalid signature',
        other: JSON.stringify({ empty_failure: true }),
      },
    ],
  })
  expect(screen.getAllByText('Error')).toHaveLength(1)
  expect(screen.getAllByText('No-output failure')).toHaveLength(1)
})
