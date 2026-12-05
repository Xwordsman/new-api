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
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { useMemo } from 'react'
import { I18nextProvider } from 'react-i18next'
import { expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { useCommonLogsColumns } from '../columns/common-logs-columns'
import { CommonLogMobileCard } from '../common-log-mobile-card'
import { UsageLogsProvider } from '../usage-logs-provider'

vi.mock('@lobehub/icons', () => ({}))

function ModelLog(props: { log: UsageLog; mobile: boolean }) {
  const data = useMemo(() => [props.log], [props.log])
  const table = useReactTable({
    data,
    columns: useCommonLogsColumns(false, false),
    getCoreRowModel: getCoreRowModel(),
  })
  const cell = table
    .getRowModel()
    .rows[0].getAllCells()
    .find((entry) => entry.column.id === 'model_name')
  if (!cell) throw new Error('The log must have a model column')

  return props.mobile ? (
    <CommonLogMobileCard
      log={props.log}
      cells={new Map([['model_name', cell]])}
    />
  ) : (
    flexRender(cell.column.columnDef.cell, cell.getContext())
  )
}

async function renderModelLog(mobile: boolean, effort: unknown) {
  const i18n = createInstance()
  await i18n.init({
    lng: 'en',
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })
  const log = usageLogSchema.parse({
    id: 1,
    user_id: 1,
    created_at: 1,
    type: 2,
    content: '',
    model_name: 'gpt-6.2-sol',
    other: JSON.stringify({ reasoning_effort: effort }),
  })
  render(
    <I18nextProvider i18n={i18n}>
      <UsageLogsProvider>
        <ModelLog log={log} mobile={mobile} />
      </UsageLogsProvider>
    </I18nextProvider>
  )
  return i18n
}

test.each([
  { mobile: false, effort: 'high' },
  { mobile: false, effort: 'xhigh' },
  { mobile: false, effort: 'max' },
  { mobile: true, effort: 'xhigh' },
])(
  'shows recorded $effort below the model name with mobile=$mobile',
  async ({ mobile, effort }) => {
    await renderModelLog(mobile, effort)
    const label = screen.getByText(`Reasoning effort: ${effort}`)
    const model = screen.getByText('gpt-6.2-sol')
    expect(label).toBeVisible()
    expect(label.parentElement).toHaveClass('flex-col', 'items-start')
    expect(label.parentElement).toContainElement(model)
    expect(model.compareDocumentPosition(label)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(label.closest('[data-slot="status-badge"]')).toBeNull()
  }
)

test.each([undefined, '', '   ', 42, { effort: 'high' }])(
  'omits the extra line when the recorded effort is missing or invalid: %j',
  async (effort) => {
    await renderModelLog(false, effort)
    expect(screen.getByText('gpt-6.2-sol')).toBeVisible()
    expect(screen.queryByText(/Reasoning effort:/)).not.toBeInTheDocument()
  }
)

test('switches the effort label language while keeping the recorded tier', async () => {
  const i18n = await renderModelLog(false, ' xhigh ')
  expect(screen.getByText('Reasoning effort: xhigh')).toBeVisible()
  await act(() => i18n.changeLanguage('zh'))
  expect(screen.getByText('推理强度：xhigh')).toBeVisible()
  expect(screen.queryByText('Reasoning effort: xhigh')).not.toBeInTheDocument()
})

test('copies only the model name when a mobile request has a recorded effort', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  await renderModelLog(true, 'max')
  await user.click(screen.getByRole('button', { name: 'Model: gpt-6.2-sol' }))
  expect(copy).toHaveBeenCalledWith('gpt-6.2-sol')
  expect(screen.getByText('Reasoning effort: max')).toBeVisible()
})
