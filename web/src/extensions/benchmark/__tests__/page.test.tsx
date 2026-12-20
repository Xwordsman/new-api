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
import { readFileSync } from 'node:fs'

import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next, { type i18n } from 'i18next'
import postcss from 'postcss'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { formatTimestamp } from '@/lib/format'
import { createAppQueryClient } from '@/lib/query-client'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { Route as BenchmarkRoute } from '@/routes/_authenticated/benchmark/index'
import { useAuthStore } from '@/stores/auth-store'

import { groupStatus } from '../hooks/use-run-statuses'
import { BenchmarkPage } from '../index'
import type {
  BenchmarkGroup,
  BenchmarkRun,
  ProtocolStats,
  Snapshot,
} from '../types'

const clients: QueryClient[] = []
let stylesheet: HTMLStyleElement
beforeEach(() => {
  const css = postcss.parse(readFileSync('src/styles/benchmark.css', 'utf8'))
  // jsdom has no container layout; responsive behavior is checked in-browser.
  css.walkAtRules('container', (rule) => {
    rule.remove()
  })
  stylesheet = document.createElement('style')
  stylesheet.textContent = css.toString()
  document.head.append(stylesheet)
})
afterEach(() => {
  stylesheet.remove()
  clients.forEach((client) => client.clear())
  clients.length = 0
  useAuthStore.getState().auth.setUser(null)
})

const run: BenchmarkRun = {
  id: 21,
  kind: 'candy',
  status: 'wrong_answer',
  created_at: 1800000000,
  latency_ms: 1200,
  prompt_name: '',
  group: 'gpt-public',
  model: 'gpt-5',
  prompt: 'The saved candy question',
  expected: '21',
  output: '29',
  error_code: 'wrong_answer',
  finished_at: 1800000002,
  input_tokens: 30,
  output_tokens: 8,
  manual: false,
}
const group: BenchmarkGroup = {
  group: 'gpt-public',
  model: 'gpt-5',
  enabled: true,
  interval_minutes: 0,
  candy_enabled: true,
  svg_enabled: false,
  interval_seconds: 3600,
  next_at: 1800003600,
  runs: [run],
  totals: {
    candy_total: 1,
    candy_passed: 0,
    svg_total: 0,
    svg_passed: 0,
    anomalies: 1,
  },
}
const snapshot: Snapshot = {
  enabled: true,
  history_hours: 24,
  updated_at: 1800000000,
  refresh_seconds: 15,
  groups: [
    group,
    {
      ...group,
      group: 'gpt-fast',
      runs: [{ ...run, id: 22, status: 'passed' }],
      totals: { ...group.totals, candy_passed: 1, anomalies: 0 },
    },
  ],
  summary: {
    candy_total: 2,
    candy_passed: 1,
    svg_total: 0,
    svg_passed: 0,
    anomalies: 1,
  },
}

it('keeps a structurally valid but unreviewed SVG pending instead of claiming normal intelligence', () => {
  expect(
    groupStatus({
      ...group,
      svg_enabled: true,
      runs: [
        { ...run, status: 'passed' },
        { ...run, id: 23, kind: 'svg', status: 'passed' },
      ],
    })
  ).toBe('pending')
})

it('does not let a successful manual regeneration hide an automatic candy failure', () => {
  expect(
    groupStatus({
      ...group,
      runs: [
        {
          ...run,
          id: 23,
          status: 'passed',
          manual: true,
          source_run_id: run.id,
        },
        run,
      ],
    })
  ).toBe('suspected')
})

function renderPage(
  data = snapshot,
  {
    translations = i18next,
    details = [run],
    comparison = [],
  }: {
    translations?: i18n
    details?: BenchmarkRun[]
    comparison?: ProtocolStats[]
  } = {}
) {
  const client = createAppQueryClient()
  client.setDefaultOptions({
    queries: { retry: false, gcTime: 0 },
    mutations: { retry: false },
  })
  clients.push(client)
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/snapshot')) return { data: { success: true, data } }
    if (url.endsWith('/admin/comparison')) {
      return { data: { success: true, data: comparison } }
    }
    const detail = details.find((item) => url.endsWith(`/runs/${item.id}`))
    if (detail) return { data: { success: true, data: detail } }
    if (url.endsWith('/artworks')) {
      return {
        data: {
          success: true,
          data: { items: [], total: 0, page: 1, page_size: 15 },
        },
      }
    }
    throw new Error(`Unexpected URL ${url}`)
  })
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={translations}>
        <BenchmarkPage />
      </I18nextProvider>
    </QueryClientProvider>
  )
  return get
}

it.each([true, false])(
  'blocks direct links for members with cached admin-only flag %s',
  async (restricted) => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 2, username: 'member', role: ROLE.USER })
    const queryClient = createAppQueryClient()
    clients.push(queryClient)
    queryClient.setQueryData(STATUS_QUERY_KEY, {
      extension_features: { benchmark: true, benchmark_admin_only: restricted },
    })
    const get = vi
      .spyOn(api, 'get')
      .mockRejectedValue({ response: { status: 403 } })
    const root = createRootRouteWithContext<{ queryClient: QueryClient }>()()
    const page = createRoute({
      getParentRoute: () => root,
      path: '/benchmark',
      beforeLoad: BenchmarkRoute.options.beforeLoad as (args: {
        context: { queryClient: QueryClient }
      }) => Promise<void>,
      component: BenchmarkPage,
    })
    const forbidden = createRoute({
      getParentRoute: () => root,
      path: '/403',
      component: () => <div>Forbidden</div>,
    })
    const router = createRouter({
      context: { queryClient },
      routeTree: root.addChildren([page, forbidden]),
      history: createMemoryHistory({ initialEntries: ['/benchmark'] }),
    })
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    expect(await screen.findByText('Forbidden')).toBeVisible()
    if (restricted) {
      expect(get).not.toHaveBeenCalled()
    } else {
      expect(get).toHaveBeenCalledWith('/api/extensions/benchmark/snapshot')
      expect(queryClient.getQueryState(STATUS_QUERY_KEY)?.isInvalidated).toBe(
        true
      )
    }
  }
)

it('shows the local schedule and grading without a source selector or badge', async () => {
  const user = userEvent.setup()
  renderPage({ ...snapshot, groups: [group] })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  expect(await screen.findByText('Expected answer')).toBeVisible()
  expect(screen.getByText(/^Next check \d{2}:\d{2}$/)).toBeVisible()
  expect(screen.queryByText('Local checks')).not.toBeInTheDocument()
  expect(screen.queryByText('Sync upstream results')).not.toBeInTheDocument()
})

it('translates Chinese benchmark labels and statuses and updates them when the language changes', async () => {
  const translations = i18next.createInstance()
  await translations.use(initReactI18next).init({
    lng: 'zh',
    fallbackLng: 'en',
    keySeparator: false,
    nsSeparator: false,
    resources: { en, zh },
  })
  renderPage(snapshot, { translations })
  expect(await screen.findByRole('heading', { name: '降智检测' })).toBeVisible()
  expect(
    await screen.findByRole('combobox', { name: '筛选检测分组' })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: /糖果逻辑 · .*答案不符/ })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: /^待评估/ })).toBeVisible()
  expect(screen.getByRole('region', { name: 'SVG结构通过率' })).toBeVisible()
  await act(() => translations.changeLanguage('en'))
  expect(screen.getByRole('heading', { name: 'Model benchmark' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: /Candy logic · .*Answer mismatch/ })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: /^Awaiting visual review/ })
  ).toBeVisible()
  expect(
    screen.getByRole('region', { name: 'SVG structure pass rate' })
  ).toBeVisible()
})

it('filters groups by status and selection, then opens the saved question and original answer from the timeline', async () => {
  const user = userEvent.setup()
  renderPage()
  expect(
    await screen.findByRole('button', { name: 'gpt-public' })
  ).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('button', { name: 'gpt-fast' })).toBeVisible()
  await user.click(
    within(screen.getByRole('group', { name: 'All statuses' })).getByRole(
      'button',
      { name: /Suspected degradation/ }
    )
  )
  expect(
    screen.queryByRole('button', { name: 'gpt-fast' })
  ).not.toBeInTheDocument()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Benchmark group filter' }),
    'gpt-fast'
  )
  expect(screen.getByText('No matching groups')).toBeVisible()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Benchmark group filter' }),
    'gpt-public'
  )
  await user.click(
    screen.getByRole('button', { name: /Candy logic · .*Answer mismatch/ })
  )
  expect(await screen.findByText('The saved candy question')).toBeVisible()
  expect(screen.queryByText('wrong_answer')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'gpt-public' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(
    screen.getByRole('button', { name: /Candy logic · .*Answer mismatch/ })
  ).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', { name: 'View original output' }))
  const dialog = await screen.findByRole('dialog', { name: 'Benchmark result' })
  expect(
    await within(dialog).findByText('The saved candy question')
  ).toBeVisible()
  expect(within(dialog).getByText('Expected answer')).toBeVisible()
  expect(within(dialog).getByText('21', { exact: true })).toBeVisible()
  expect(within(dialog).getAllByText('29', { exact: true })).toHaveLength(2)
  expect(
    within(dialog).getByRole('button', { name: 'Copy prompt' })
  ).toBeEnabled()
})

it('expands and collapses group results from the keyboard', async () => {
  const user = userEvent.setup()
  renderPage()
  const toggle = await screen.findByRole('button', { name: 'gpt-public' })
  toggle.focus()
  await user.keyboard('{Enter}')
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(await screen.findByText('The saved candy question')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('The saved candy question')).not.toBeInTheDocument()
})

it('lets root view saved results and refresh the page without allowing a manual detection', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  renderPage()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { queued: true } } })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  expect(await screen.findByText('The saved candy question')).toBeVisible()
  expect(screen.getByText('Expected answer')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Regenerate result' })
  ).toBeEnabled()
  expect(
    screen.queryByRole('button', { name: 'Retest group' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(post).not.toHaveBeenCalled()
  expect(screen.getByRole('switch', { name: 'Auto refresh' })).toBeChecked()
})

it('keeps empty hourly slots visible instead of stretching a single result across the day', async () => {
  renderPage()
  const lanes = await screen.findAllByRole('region', { name: 'Candy logic' })
  const lane = lanes[0]
  expect(within(lane).getAllByRole('button')).toHaveLength(24)
  expect(
    within(lane).getAllByRole('button', { name: /No checks yet/ })
  ).toHaveLength(23)
  expect(
    within(lane).getByRole('button', { name: /Answer mismatch/ })
  ).toHaveAttribute('aria-pressed', 'false')
  const cells = within(lane).getAllByRole('button')[0]
    .parentElement as HTMLElement
  expect(getComputedStyle(cells).justifyContent).toBe('flex-start')
  expect(getComputedStyle(cells).gap).toBe('var(--benchmark-cell-gap)')
  for (const cell of within(lane).getAllByRole('button')) {
    const style = getComputedStyle(cell)
    expect(style.height).toBe('28px')
    expect(style.maxWidth).toBe('16px')
    expect(style.flexShrink).toBe('1')
  }
})

it('marks deleted slots in yellow without opening a missing run or counting a timeout', async () => {
  const user = userEvent.setup()
  const get = renderPage({
    ...snapshot,
    groups: [
      {
        ...group,
        svg_enabled: true,
        deleted_slots: [
          { kind: 'svg', created_at: run.created_at },
          { kind: 'candy', created_at: run.created_at },
        ],
      },
    ],
  })
  const svg = within(await screen.findByRole('region', { name: 'SVG drawing' }))
  const cell = svg.getByRole('button', { name: / · Timed out$/ })
  expect(cell).toHaveAttribute('data-status', 'timeout')
  expect(cell).toHaveAttribute('aria-disabled', 'true')
  expect(svg.getByText('0/0')).toBeVisible()
  expect(svg.getAllByRole('button', { name: /No checks yet/ })).toHaveLength(23)
  await user.hover(cell)
  expect(await screen.findByText(/ · Timed out$/)).toBeVisible()
  await user.click(cell)
  expect(cell).toHaveAttribute('aria-expanded', 'false')
  expect(get.mock.calls.some(([url]) => url.includes('/runs/'))).toBe(false)
  expect(
    screen.getByRole('button', { name: /Answer mismatch/ })
  ).toHaveAttribute('data-status', 'wrong_answer')
})

it('uses the configured 72-hour range with local scrolling and keeps detection frequency unchanged', async () => {
  renderPage({ ...snapshot, history_hours: 72, groups: [group] })
  const lane = await screen.findByRole('region', { name: 'Candy logic' })
  expect(within(lane).getAllByRole('button')).toHaveLength(72)
  expect(screen.getByText('Every 60 min')).toBeVisible()
  expect(screen.getByText('−36 hours')).toBeVisible()
  expect(
    screen.getByText(formatTimestamp(snapshot.updated_at - 72 * 3600))
  ).toBeVisible()
  const scroller = lane.closest('.benchmark-lanes') as HTMLElement
  expect(getComputedStyle(scroller).overflowX).toBe('auto')
})

it('keeps daily latency statistics unchanged when older results are included in the display range', async () => {
  renderPage({
    ...snapshot,
    history_hours: 72,
    groups: [
      {
        ...group,
        runs: [
          run,
          {
            ...run,
            id: 24,
            created_at: run.created_at - 49 * 3600,
            latency_ms: 100000,
          },
        ],
      },
    ],
  })
  expect(await screen.findByText('1.2s')).toBeVisible()
  const lane = screen.getByRole('region', { name: 'Candy logic' })
  expect(
    within(lane).getAllByRole('button', { name: /Answer mismatch/ })
  ).toHaveLength(2)
})

it('preserves saved question line breaks and caps the expanded SVG preview at 400 by 300 without limiting the dialog', async () => {
  const user = userEvent.setup()
  const question =
    'Saved question\n\n| Shape | Apple |\n| Circle | 7 |\n\nReturn one number.'
  const svg: BenchmarkRun = {
    ...run,
    id: 23,
    kind: 'svg',
    status: 'passed',
    prompt_name: 'Giraffe on a skateboard',
    output: '<svg><circle r="10"/></svg>',
  }
  const data = {
    ...snapshot,
    groups: [{ ...group, svg_enabled: true, runs: [run, svg] }],
  }
  renderPage(data, { details: [{ ...run, prompt: question }, svg] })
  const svgCell = await screen.findByRole('button', {
    name: /^SVG drawing · .*Awaiting visual review/,
  })
  const candyCell = screen.getByRole('button', {
    name: /^Candy logic · (?!.*No checks)/,
  })
  await user.click(svgCell)
  const prompt = await screen.findByLabelText('Saved prompt')
  expect(candyCell).toHaveAttribute('aria-pressed', 'true')
  expect(svgCell).toHaveAttribute('aria-pressed', 'true')
  expect(prompt.textContent).toBe(question)
  expect(getComputedStyle(prompt).whiteSpace).toBe('pre-wrap')
  expect(screen.getByText('Model final answer')).toBeVisible()
  expect(screen.getByText(/final answer must exactly match 21/)).toBeVisible()
  const firstArtwork = await screen.findByRole('figure', {
    name: 'Giraffe on a skateboard',
  })
  expect(
    prompt.compareDocumentPosition(firstArtwork) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  await user.click(svgCell)
  await waitFor(() =>
    expect(screen.queryByLabelText('Saved prompt')).not.toBeInTheDocument()
  )
  expect(candyCell).toHaveAttribute('aria-pressed', 'false')
  await user.click(candyCell)
  const artwork = await screen.findByRole('figure', {
    name: 'Giraffe on a skateboard',
  })
  const preview = within(artwork)
    .getByTitle('SVG artwork preview')
    .closest('.benchmark-preview')
  expect(preview).not.toBeNull()
  expect(getComputedStyle(preview as Element).maxWidth).toBe('400px')
  expect(getComputedStyle(preview as Element).aspectRatio).toBe('4 / 3')
  expect(within(artwork).getByText('gpt-public')).toBeVisible()
  expect(within(artwork).getByText('1.2s')).toBeVisible()
  const zoom = within(artwork).getByRole('button', { name: 'View details' })
  expect(getComputedStyle(zoom).cursor).toBe('zoom-in')
  await user.click(zoom)
  const dialog = await screen.findByRole('dialog', { name: 'Benchmark result' })
  const enlarged = within(dialog)
    .getByTitle('SVG artwork preview')
    .closest('.benchmark-preview')
  expect(enlarged).not.toBeNull()
  expect(getComputedStyle(enlarged as Element).maxWidth).not.toBe('400px')
  expect(screen.getAllByTitle('SVG artwork preview')).toHaveLength(1)
})

it('keeps the question, failure codes and artwork caption when both probes return no output', async () => {
  const user = userEvent.setup()
  const candy: BenchmarkRun = {
    ...run,
    status: 'request_failed',
    error_code: 'request_failed',
    output: '',
    input_tokens: 0,
    output_tokens: 0,
  }
  const svg: BenchmarkRun = {
    ...candy,
    id: 23,
    kind: 'svg',
    prompt_name: 'Polar bear on a bike',
    error_code: 'group_unavailable',
    latency_ms: 0,
  }
  const data = {
    ...snapshot,
    groups: [{ ...group, svg_enabled: true, runs: [candy, svg] }],
  }
  renderPage(data, { details: [candy, svg] })
  await user.click(
    await screen.findByRole('button', {
      name: /^SVG drawing · .*Request failed/,
    })
  )
  expect(await screen.findByText(candy.prompt)).toBeVisible()
  expect(screen.getByText(candy.expected)).toBeVisible()
  expect(screen.getByText(candy.error_code)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'View original output' })
  ).not.toBeInTheDocument()
  const artwork = within(
    await screen.findByRole('figure', { name: svg.prompt_name })
  )
  const placeholder = artwork.getByRole('status')
  expect(getComputedStyle(placeholder).aspectRatio).toBe('4 / 3')
  expect(placeholder).toHaveTextContent(
    'No complete SVG was received for this check.'
  )
  expect(placeholder).toHaveTextContent(svg.error_code)
  expect(artwork.getByText(svg.prompt_name)).toBeVisible()
  expect(artwork.getByText(svg.group)).toBeVisible()
  expect(artwork.getByText('0s')).toBeVisible()
  expect(
    artwork.getByText(formatTimestamp(svg.created_at).slice(5, 16))
  ).toBeVisible()
})

it('shows truncated SVG as a failure and keeps the partial response readable only as text', async () => {
  const user = userEvent.setup()
  const svg: BenchmarkRun = {
    ...run,
    kind: 'svg',
    status: 'truncated',
    prompt_name: 'Unfinished sketch',
    prompt: 'Draw a tree',
    output: '<svg><path d="M0',
    error_code: '',
  }
  const data = {
    ...snapshot,
    groups: [
      { ...group, candy_enabled: false, svg_enabled: true, runs: [svg] },
    ],
  }
  renderPage(data, { details: [svg] })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  const artwork = within(
    await screen.findByRole('figure', { name: svg.prompt_name })
  )
  expect(artwork.queryByTitle('SVG artwork preview')).not.toBeInTheDocument()
  expect(artwork.getByRole('status')).toHaveTextContent('Output truncated')
  await user.click(artwork.getByRole('button', { name: 'View details' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Benchmark result' })
  )
  expect(await dialog.findByText(svg.prompt)).toBeVisible()
  expect(dialog.getByRole('status')).toHaveTextContent('Output truncated')
  expect(dialog.queryByTitle('SVG artwork preview')).not.toBeInTheDocument()
  expect(
    dialog.queryByRole('button', { name: 'Pause previews' })
  ).not.toBeInTheDocument()
  await user.click(
    dialog.getByRole('button', { name: 'Model response (archived)' })
  )
  expect(dialog.getByLabelText('Raw output')).toHaveTextContent(svg.output)
})

it('shows an active SVG check as checking when the candy check has already passed', async () => {
  const user = userEvent.setup()
  const svg: BenchmarkRun = {
    ...run,
    kind: 'svg',
    id: 23,
    status: 'running',
    prompt_name: 'Landscape',
    error_code: '',
    output: '',
  }
  const candy: BenchmarkRun = {
    ...run,
    status: 'passed',
    output: run.expected,
    error_code: '',
  }
  renderPage(
    {
      ...snapshot,
      groups: [{ ...group, svg_enabled: true, runs: [svg, candy] }],
    },
    { details: [candy, svg] }
  )
  const toggle = await screen.findByRole('button', { name: 'gpt-public' })
  const running = screen.getByRole('button', {
    name: /^SVG drawing · .*Checking/,
  })
  expect(getComputedStyle(running).animation).toContain('benchmark-breathe')
  expect(
    within(
      toggle.closest('[data-slot="accordion-item"]') as HTMLElement
    ).getAllByText('Checking').length
  ).toBeGreaterThan(0)
  await user.click(running)
  const artwork = within(
    await screen.findByRole('figure', { name: svg.prompt_name })
  )
  expect(artwork.getByText('Checking')).toBeVisible()
  expect(artwork.queryByText('Failed')).not.toBeInTheDocument()
  expect(
    artwork.queryByRole('button', { name: 'View details' })
  ).not.toBeInTheDocument()
})

it.each([false, true])(
  'autoplays the group SVG before hover and after resuming unless reduced motion is enabled (reduced: %s)',
  async (reduced) => {
    const matchMedia = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...matchMedia(query),
      matches: reduced && query.includes('prefers-reduced-motion'),
    }))
    const user = userEvent.setup()
    const svg: BenchmarkRun = {
      ...run,
      kind: 'svg',
      status: 'passed',
      output:
        '<svg><circle><animate attributeName="r" from="1" to="5" dur="1s"/></circle></svg>',
    }
    renderPage(
      { ...snapshot, groups: [{ ...group, svg_enabled: true, runs: [svg] }] },
      { details: [svg] }
    )
    const frame = await screen.findByTitle('SVG artwork preview')
    const source = frame.getAttribute('srcdoc')
    expect(source).toContain(svg.output)
    expect(source?.includes('pauseAnimations')).toBe(reduced)
    const zoom = screen.getByRole('button', { name: 'View artwork' })
    await user.hover(zoom)
    await user.unhover(zoom)
    expect(frame).toHaveAttribute('srcdoc', source)
    await user.click(screen.getByRole('button', { name: 'Pause previews' }))
    expect(screen.queryByTitle('SVG artwork preview')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Resume previews' }))
    expect(await screen.findByTitle('SVG artwork preview')).toHaveAttribute(
      'srcdoc',
      source
    )
  }
)

it('opens the clicked SVG, navigates the gallery and keeps archived code collapsed for each artwork', async () => {
  const user = userEvent.setup()
  const items = ['Sunrise', 'Night sky'].map((name, index): BenchmarkRun => ({
    ...run,
    id: 45 - index,
    kind: 'svg',
    status: 'passed',
    prompt_name: name,
    prompt: `Draw ${name}`,
    output: `<svg><text>${name}</text></svg>`,
  }))
  const data = {
    ...snapshot,
    groups: [{ ...group, svg_enabled: true, runs: [items[0], run] }],
  }
  const get = renderPage(data)
  get.mockImplementation(async (url) => {
    if (url.endsWith('/snapshot')) return { data: { success: true, data } }
    if (url.endsWith('/artworks')) {
      return {
        data: { success: true, data: { items, total: 2, page_size: 18 } },
      }
    }
    return {
      data: {
        success: true,
        data: items.find((item) => url.endsWith(`/${item.id}`)),
      },
    }
  })
  const gallery = within(
    await screen.findByRole('region', { name: 'SVG artwork gallery' })
  )
  const toggle = gallery.getByRole('button', { name: 'View past artworks' })
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await user.click(toggle)
  expect(gallery.queryByRole('button', { name: 'Sunrise' })).toBeNull()
  await user.click(toggle)
  const thumb = await gallery.findByRole('button', { name: 'Sunrise' })
  expect(getComputedStyle(thumb).cursor).toBe('zoom-in')
  await user.click(thumb)
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Benchmark result' })
  )
  expect(await dialog.findByText('Draw Sunrise')).toBeVisible()
  expect(dialog.getByText('1 / 2')).toBeVisible()
  expect(
    dialog.getByRole('button', { name: 'Previous artwork' })
  ).toBeDisabled()
  expect(dialog.getByRole('button', { name: 'Copy output' })).toBeEnabled()
  const reply = dialog.getByRole('button', {
    name: 'Model response (archived)',
  })
  expect(reply).toHaveAttribute('aria-expanded', 'false')
  expect(dialog.queryByText(items[0].output)).toBeNull()
  await user.click(reply)
  expect(dialog.getByText(items[0].output)).toBeVisible()
  await user.click(reply)
  expect(reply).toHaveAttribute('aria-expanded', 'false')
  await user.click(dialog.getByRole('button', { name: 'View original HTML' }))
  expect(dialog.getByText(items[0].output)).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Next artwork' }))
  expect(await dialog.findByText('Draw Night sky')).toBeVisible()
  expect(dialog.getByText('2 / 2')).toBeVisible()
  expect(dialog.getByRole('button', { name: 'Next artwork' })).toBeDisabled()
  expect(
    dialog.getByRole('button', { name: 'Model response (archived)' })
  ).toHaveAttribute('aria-expanded', 'false')
  await user.keyboard('{Escape}')
  const groupZoom = await screen.findByRole('button', { name: 'View artwork' })
  expect(getComputedStyle(groupZoom).cursor).toBe('zoom-in')
  await user.click(groupZoom)
  const groupDialog = within(
    await screen.findByRole('dialog', { name: 'Benchmark result' })
  )
  expect(await groupDialog.findByText('Draw Sunrise')).toBeVisible()
  expect(groupDialog.getByText('1 / 1')).toBeVisible()
  expect(groupDialog.queryByText(items[0].output)).toBeNull()
})

it('paginates the artwork gallery and resets to the first page when the group filter changes', async () => {
  const user = userEvent.setup()
  const get = renderPage()
  get.mockImplementation(async (url, config) => {
    if (url.endsWith('/snapshot')) {
      return { data: { success: true, data: snapshot } }
    }
    if (url.endsWith('/artworks')) {
      const params = config?.params as { page?: number } | undefined
      const page = params?.page ?? 1
      return {
        data: {
          success: true,
          data: {
            items: [
              {
                ...run,
                id: 30 + page,
                kind: 'svg',
                status: 'passed',
                prompt_name: `Artwork page ${page}`,
              },
            ],
            total: 16,
            page,
            page_size: 15,
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: { ...run, output: '<svg><circle r="10"/></svg>' },
      },
    }
  })
  const gallery = await screen.findByRole('region', {
    name: 'SVG artwork gallery',
  })
  await waitFor(() =>
    expect(within(gallery).getByRole('button', { name: 'Next' })).toBeEnabled()
  )
  expect(
    within(gallery).getByRole('button', { name: 'Previous' })
  ).toBeDisabled()
  await user.click(within(gallery).getByRole('button', { name: 'Next' }))
  expect(
    await within(gallery).findByRole('button', { name: 'Artwork page 2' })
  ).toBeVisible()
  expect(within(gallery).getByRole('button', { name: 'Next' })).toBeDisabled()
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Benchmark group filter' }),
    'gpt-fast'
  )
  expect(
    await within(
      screen.getByRole('region', { name: 'SVG artwork gallery' })
    ).findByRole('button', { name: 'Artwork page 1' })
  ).toBeVisible()
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/extensions/benchmark/artworks', {
      params: { page: 1, group: 'gpt-fast', page_size: 18 },
    })
  )
})

it('offers retry after an API failure and explains when the feature is disabled', async () => {
  const user = userEvent.setup()
  const get = renderPage({ ...snapshot, enabled: false, groups: [] })
  get.mockRejectedValueOnce(new Error('Network unavailable'))
  // The initial request is already in flight; explicitly refresh to exercise
  // the same failure path that a later automatic refresh would take.
  expect(
    await screen.findByText('Model benchmark is not enabled')
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  await user.click(retry)
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument()
  )
  expect(
    screen.getByText(
      'The administrator can configure checks in Plugins → Model benchmark.'
    )
  ).toBeVisible()
})

it('loads the selected protocol comparison on demand and distinguishes zero cache hits from missing data', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  const sample: ProtocolStats = {
    channel_id: 9,
    model: group.model,
    prompt_id: 20,
    prompt_name: 'Octopus',
    protocol: 'chat',
    attempts: 3,
    passed: 2,
    cache_samples: 2,
    input_tokens: 500,
    cached_tokens: 0,
    billed: 2,
    quota: 5000,
    timed: 2,
    ttft_ms: 620,
  }
  const get = renderPage(
    {
      ...snapshot,
      groups: [{ ...group, svg_enabled: true }, snapshot.groups[1]],
    },
    {
      comparison: [
        sample,
        { ...sample, protocol: 'responses', cache_samples: 0, input_tokens: 0 },
      ],
    }
  )
  const button = await screen.findByRole('button', {
    name: 'Compare protocols',
  })
  await waitFor(() => expect(button).toBeEnabled())
  const endpoint = '/api/extensions/benchmark/admin/comparison'
  expect(get).not.toHaveBeenCalledWith(endpoint, expect.anything())
  await user.click(button)
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Compare protocols' })
  )
  expect(await dialog.findByText('0%')).toBeVisible()
  expect(dialog.getByText('250')).toBeVisible()
  expect(dialog.getAllByText('310 ms')).toHaveLength(2)
  expect(dialog.getAllByText('—')).toHaveLength(2)
  expect(get).toHaveBeenCalledWith(endpoint, {
    params: { group: group.group, kind: 'svg' },
  })
  await user.selectOptions(dialog.getByLabelText('Group'), 'gpt-fast')
  await user.selectOptions(dialog.getByLabelText('Type'), 'candy')
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(endpoint, {
      params: { group: 'gpt-fast', kind: 'candy' },
    })
  )
})

const reportedRun: BenchmarkRun = {
  ...run,
  admin_metrics: {
    channel_id: 39,
    protocol: 'responses',
    cached_tokens: 24,
    quota: 500,
    ttft_ms: 92,
  },
}

it('shows cache reads, missed input and first token timing in administrator details', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  renderPage(snapshot, { details: [reportedRun] })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  expect(await screen.findByText('Responses')).toBeVisible()
  expect(screen.getByText('#39')).toBeVisible()
  expect(screen.getByText('80%')).toBeVisible()
  expect(
    screen.getByText('Uncached input tokens').nextElementSibling
  ).toHaveTextContent('6')
  expect(screen.getByText('92 ms')).toBeVisible()
})

it('keeps saved output readable but hides regeneration for a paused check', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  renderPage(snapshot, { details: [{ ...run, can_regenerate: false }] })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  expect(await screen.findByText('The saved candy question')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Regenerate result' })
  ).not.toBeInTheDocument()
})

it('hides regeneration and protocol metrics from ordinary users even when an original result is open', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 2, username: 'member', role: ROLE.USER })
  renderPage(snapshot, { details: [reportedRun] })
  expect(
    screen.queryByRole('button', { name: 'Clean up history' })
  ).not.toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  expect(await screen.findByText('The saved candy question')).toBeVisible()
  expect(screen.queryByText('Cache hit rate')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Compare protocols' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Regenerate result' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'View original output' }))
  const dialog = await screen.findByRole('dialog', { name: 'Benchmark result' })
  expect(
    within(dialog).queryByRole('button', { name: 'Delete result' })
  ).not.toBeInTheDocument()
  expect(
    within(dialog).queryByRole('button', { name: 'Review visual quality' })
  ).not.toBeInTheDocument()
  expect(
    within(dialog).queryByRole('button', { name: 'Regenerate result' })
  ).not.toBeInTheDocument()
})

async function openVisualReview() {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  let svg: BenchmarkRun = {
    ...run,
    kind: 'svg',
    status: 'passed',
    output: '<svg><circle/></svg>',
    quality: 'suspected',
    quality_reason: 'missing_motion',
  }
  const data = {
    ...snapshot,
    groups: [
      { ...group, candy_enabled: false, svg_enabled: true, runs: [svg] },
    ],
  }
  const get = renderPage(data)
  get.mockImplementation(async (url) => {
    if (url.endsWith('/snapshot')) return { data: { success: true, data } }
    if (url.endsWith('/artworks')) {
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    return { data: { success: true, data: svg } }
  })
  const put = vi.spyOn(api, 'put').mockImplementation(async (_, body) => {
    const review = body as { quality: BenchmarkRun['quality']; reason: string }
    svg = {
      ...svg,
      quality: review.quality,
      quality_reason: review.reason,
      reviewed_at: 1800000010,
    }
    return { data: { success: true, data: { reviewed_at: svg.reviewed_at } } }
  })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  expect(
    await screen.findByText(
      'The prompt asks for motion, but no animation was detected.'
    )
  ).toBeVisible()
  await user.click(
    await screen.findByRole('button', { name: 'Review visual quality' })
  )
  const dialog = await screen.findByRole('dialog', {
    name: 'Review visual quality',
  })
  return { user, dialog: within(dialog), put }
}

it('shows four inline choices and saves an adverse visual review without a reason', async () => {
  const { user, dialog, put } = await openVisualReview()
  const choices = dialog.getByRole('radiogroup', { name: 'Visual quality' })
  expect(choices).toHaveClass('grid-cols-4')
  expect(within(choices).getAllByRole('radio')).toHaveLength(4)
  expect(dialog.getByRole('radio', { name: 'Suspected issue' })).toBeChecked()
  await user.click(dialog.getByText('Unrated'))
  expect(dialog.getByRole('radio', { name: 'Unrated' })).toBeChecked()
  await user.keyboard('{ArrowRight}')
  expect(dialog.getByRole('radio', { name: 'Normal' })).toBeChecked()
  await user.click(dialog.getByText('Abnormal'))
  expect(dialog.getByRole('radio', { name: 'Abnormal' })).toBeChecked()
  const reason = dialog.getByRole('textbox', {
    name: 'Review reason (optional)',
  })
  expect(reason).toHaveValue('')
  expect(reason).not.toBeRequired()
  await user.click(dialog.getByRole('button', { name: 'Save review' }))
  expect(await screen.findByText(/Administrator review/)).toBeVisible()
  expect(screen.queryByText(/^Review reason:/)).not.toBeInTheDocument()
  expect(put).toHaveBeenCalledExactlyOnceWith(
    '/api/extensions/benchmark/admin/runs/21/quality',
    { quality: 'abnormal', reason: '', reviewed_at: 0 }
  )
})

it('displays a supplied review reason without changing structural status', async () => {
  const { user, dialog, put } = await openVisualReview()
  await user.click(dialog.getByRole('radio', { name: 'Abnormal' }))
  await user.type(
    dialog.getByRole('textbox', { name: 'Review reason (optional)' }),
    'Detached wheels'
  )
  await user.click(dialog.getByRole('button', { name: 'Save review' }))
  expect(
    await screen.findByText('Review reason: Detached wheels')
  ).toBeVisible()
  const result = screen
    .getByText('Review reason: Detached wheels')
    .closest('article')
  if (!result) throw new Error('The review must remain attached to its result')
  expect(within(result).getByText('Visual quality abnormal')).toBeVisible()
  expect(within(result).getByText('SVG structure passed')).toBeVisible()
  expect(put).toHaveBeenCalledExactlyOnceWith(
    '/api/extensions/benchmark/admin/runs/21/quality',
    { quality: 'abnormal', reason: 'Detached wheels', reviewed_at: 0 }
  )
})

it('shows the latest result by default and lets a user switch to the original version', async () => {
  const user = userEvent.setup()
  const get = renderPage()
  const latest: BenchmarkRun = {
    ...run,
    id: 31,
    manual: true,
    source_run_id: run.id,
    status: 'passed',
    output: '21',
  }
  const versions = [latest, run]
  get.mockImplementation(async (url, config) => {
    if (url.endsWith('/snapshot')) {
      return { data: { success: true, data: snapshot } }
    }
    if (url.endsWith('/artworks')) {
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    const params = config?.params as { latest?: boolean } | undefined
    return {
      data: {
        success: true,
        data: { ...(params?.latest ? latest : run), versions },
      },
    }
  })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  const select = await screen.findByRole('combobox', {
    name: 'Result versions',
  })
  expect(select).toHaveValue('latest')
  expect(screen.getByText('Manual regeneration')).toBeVisible()
  await user.selectOptions(select, '21')
  expect(await screen.findByText('29', { exact: true })).toBeVisible()
  expect(select).toHaveValue('21')
  expect(get).toHaveBeenCalledWith('/api/extensions/benchmark/runs/21', {
    params: { latest: false },
  })
})

it('keeps deletion confirmation open on failure and closes a deleted result after a successful retry', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  const get = renderPage()
  const remove = vi
    .spyOn(api, 'delete')
    .mockResolvedValueOnce({
      data: { success: false, message: 'Unable to load benchmark data' },
    })
    .mockImplementation(async () => {
      get.mockImplementation(async (url) => ({
        data: {
          success: true,
          data: url.endsWith('/artworks')
            ? { items: [], total: 0 }
            : { ...snapshot, groups: [] },
        },
      }))
      return {
        data: { success: true, data: { deleted_count: 1, next_run_id: 0 } },
      }
    })
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  await user.click(
    await screen.findByRole('button', { name: 'View original output' })
  )
  const result = await screen.findByRole('dialog', { name: 'Benchmark result' })
  await user.click(
    await within(result).findByRole('button', { name: 'Delete result' })
  )
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Delete this benchmark result?',
  })
  expect(remove).not.toHaveBeenCalled()
  await user.click(
    within(confirm).getByRole('button', { name: 'Delete result' })
  )
  await waitFor(() =>
    expect(
      within(confirm).getByRole('button', { name: 'Delete result' })
    ).toBeEnabled()
  )
  expect(confirm).toBeVisible()
  await user.click(
    within(confirm).getByRole('button', { name: 'Delete result' })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Benchmark result' })
    ).not.toBeInTheDocument()
  )
  expect(remove).toHaveBeenLastCalledWith(
    '/api/extensions/benchmark/admin/runs/21'
  )
})

it('previews a group history selection and deletes exactly those versions after confirmation', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  renderPage()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: { success: true, data: { count: 2, ids: [21, 31] } },
    })
    .mockResolvedValueOnce({
      data: { success: true, data: { deleted_count: 2 } },
    })
  await user.click(
    await screen.findByRole('button', { name: 'Clean up history' })
  )
  const dialog = await screen.findByRole('dialog', {
    name: 'Clean up benchmark history',
  })
  await user.selectOptions(
    within(dialog).getByRole('combobox', { name: 'Group' }),
    'gpt-public'
  )
  await user.click(
    within(dialog).getByRole('button', { name: 'Preview cleanup' })
  )
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Delete selected benchmark results?',
  })
  expect(post).toHaveBeenCalledTimes(1)
  const selection = post.mock.calls[0][1] as {
    group: string
    after: number
    before: number
    preview: boolean
  }
  expect(selection).toMatchObject({ group: 'gpt-public', preview: true })
  await user.click(
    within(confirm).getByRole('button', { name: 'Delete results' })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Clean up benchmark history' })
    ).not.toBeInTheDocument()
  )
  expect(post).toHaveBeenLastCalledWith(
    '/api/extensions/benchmark/admin/cleanup',
    { ...selection, preview: false, ids: [21, 31] }
  )
})

it('returns the artwork gallery to the last available page after history deletion reduces its page count', async () => {
  const user = userEvent.setup()
  let total = 16
  const get = renderPage()
  get.mockImplementation(async (url, config) => {
    if (url.endsWith('/snapshot')) {
      return { data: { success: true, data: snapshot } }
    }
    if (url.endsWith('/artworks')) {
      const params = config?.params as { page?: number } | undefined
      const page = params?.page ?? 1
      return {
        data: {
          success: true,
          data: {
            items:
              page === 1 || total > 15
                ? [
                    {
                      ...run,
                      id: 30 + page,
                      kind: 'svg',
                      status: 'passed',
                      prompt_name: `Artwork page ${page}`,
                    },
                  ]
                : [],
            total,
            page,
            page_size: 15,
          },
        },
      }
    }
    return { data: { success: true, data: run } }
  })
  const gallery = await screen.findByRole('region', {
    name: 'SVG artwork gallery',
  })
  await waitFor(() =>
    expect(within(gallery).getByRole('button', { name: 'Next' })).toBeEnabled()
  )
  await user.click(within(gallery).getByRole('button', { name: 'Next' }))
  expect(
    await within(gallery).findByRole('button', { name: 'Artwork page 2' })
  ).toBeVisible()
  total = 1
  await act(async () => {
    await clients[0].invalidateQueries({ queryKey: ['benchmark', 'artworks'] })
  })
  expect(
    await within(gallery).findByRole('button', { name: 'Artwork page 1' })
  ).toBeVisible()
  expect(
    within(gallery).getByRole('button', { name: 'Previous' })
  ).toBeDisabled()
})

it('queues an administrator regeneration once, opens the new record and preserves access to the original result and automatic schedule', async () => {
  const user = userEvent.setup()
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  const get = renderPage()
  const queued: BenchmarkRun = {
    ...run,
    id: 31,
    source_run_id: run.id,
    manual: true,
    status: 'running',
    output: '',
    error_code: '',
    finished_at: 0,
  }
  get.mockImplementation(async (url) => {
    if (url.endsWith('/snapshot')) {
      return { data: { success: true, data: snapshot } }
    }
    if (url.endsWith('/artworks')) {
      return {
        data: {
          success: true,
          data: { items: [], total: 0, page: 1, page_size: 15 },
        },
      }
    }
    return {
      data: { success: true, data: url.endsWith('/runs/31') ? queued : run },
    }
  })
  let complete: (value: unknown) => void = () => {}
  const post = vi.spyOn(api, 'post').mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
  await user.click(
    await screen.findByRole('button', { name: 'Regenerate result' })
  )
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Regenerate this result?',
  })
  expect(
    within(confirm).getByText(/Scheduled checks run as usual/)
  ).toBeVisible()
  await user.click(
    within(confirm).getByRole('button', { name: 'Regenerate result' })
  )
  expect(
    within(confirm).getByRole('button', { name: 'Regenerate result' })
  ).toBeDisabled()
  expect(within(confirm).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/extensions/benchmark/admin/runs/21/regenerate'
  )
  await act(async () => {
    complete({ data: { success: true, data: queued } })
  })
  const dialog = await screen.findByRole('dialog', { name: 'Benchmark result' })
  expect(await within(dialog).findByText('Manual regeneration')).toBeVisible()
  expect(
    within(dialog).getByRole('button', { name: 'Regenerate result' })
  ).toBeDisabled()
  expect(
    within(dialog).getByRole('button', { name: 'Delete result' })
  ).toBeDisabled()
  expect(
    within(dialog).queryByRole('button', { name: 'Review visual quality' })
  ).not.toBeInTheDocument()
  expect(
    clients[0].getQueryData<Snapshot>(['benchmark', 'snapshot', ROLE.ADMIN])
      ?.groups[0].next_at
  ).toBe(group.next_at)
  await user.click(
    within(dialog).getByRole('button', { name: 'View original result' })
  )
  expect(
    await within(dialog).findByText('The saved candy question')
  ).toBeVisible()
  expect(within(dialog).getAllByText('29', { exact: true })).toHaveLength(2)
  expect(
    within(dialog).getByRole('button', { name: 'Regenerate result' })
  ).toBeEnabled()
  expect(post).toHaveBeenCalledTimes(1)
})

it.each(['passed', 'request_failed'] as const)(
  'lets an administrator regenerate a %s SVG result and keeps the confirmation open on a rejected request',
  async (status) => {
    const user = userEvent.setup()
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
    const svg: BenchmarkRun = {
      ...run,
      kind: 'svg',
      status,
      prompt_name: 'Saved drawing',
      output: status === 'passed' ? '<svg><circle/></svg>' : '',
    }
    const data = {
      ...snapshot,
      groups: [
        { ...group, candy_enabled: false, svg_enabled: true, runs: [svg] },
      ],
    }
    const get = renderPage(data)
    get.mockImplementation(async (url) => {
      if (url.endsWith('/snapshot')) return { data: { success: true, data } }
      if (url.endsWith('/artworks')) {
        return { data: { success: true, data: { items: [], total: 0 } } }
      }
      return { data: { success: true, data: svg } }
    })
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: false,
        message: 'A benchmark regeneration is already running or queued',
      },
    })
    await user.click(await screen.findByRole('button', { name: 'gpt-public' }))
    await user.click(
      await screen.findByRole('button', { name: 'Regenerate result' })
    )
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Regenerate this result?',
    })
    await user.click(
      within(confirm).getByRole('button', { name: 'Regenerate result' })
    )
    await waitFor(() =>
      expect(
        within(confirm).getByRole('button', { name: 'Regenerate result' })
      ).toBeEnabled()
    )
    expect(confirm).toBeVisible()
    expect(screen.queryByText('Manual regeneration')).not.toBeInTheDocument()
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/extensions/benchmark/admin/runs/21/regenerate'
    )
  }
)
