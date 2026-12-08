import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next, { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import zh from '@/i18n/locales/zh.json'

import { studio, type Choice, type Work } from '../api'
import { NoteComposer } from '../note-composer'

const writer: Choice = {
  kind: 'text',
  model: 'note-writer',
  group: 'default',
  group_label: 'Default',
}
const cover: Choice = {
  kind: 'image',
  model: 'note-cover',
  group: 'creative',
  group_label: 'Creative',
  sizes: ['768x1024', '1536x2048'],
  max_images: 2,
}
const noteText = 'A weekend coffee guide'
const savedNote: Work = {
  id: 'saved-note',
  created_at: 0,
  kind: 'text',
  status: 'completed',
  model: writer.model,
  group: writer.group,
  prompt: 'Write about coffee',
  source: 'note',
  text: noteText,
}

afterEach(() => vi.restoreAllMocks())

async function openNote(
  models = [writer, cover],
  history: Work[] = [],
  translations = i18next
) {
  const user = userEvent.setup()
  const works = vi
    .spyOn(studio, 'works')
    .mockResolvedValue({ items: history, more: false })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TooltipProvider>
          <NoteComposer
            catalog={{ models, templates: null, compose: false }}
            initial={{ prompt: 'My draft' }}
            active
          />
        </TooltipProvider>
      ),
    }),
    history: createMemoryHistory(),
  })
  render(
    <I18nextProvider i18n={translations}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  const prompt = await screen.findByRole('textbox', {
    name: translations.t('Prompt'),
  })
  return { user, prompt, works }
}

test('switching writing scenes preserves the draft', async () => {
  const { user, prompt } = await openNote()
  const article = screen.getByRole('button', {
    name: /^Turn a long article into a note/,
  })
  await user.click(article)
  expect(article).toHaveAttribute('aria-pressed', 'true')
  expect(prompt).toHaveValue('My draft')
})

test('each Chinese example inserts its own formatted text and selects its scene', async () => {
  const translations = createInstance()
  await translations.init({
    lng: 'zhCN',
    resources: { zhCN: zh },
    keySeparator: false,
    nsSeparator: false,
  })
  const { user, prompt } = await openNote(undefined, [], translations)
  const examples = [
    {
      scene: '一句话生成',
      content: /^租房党 30㎡ 小户型收纳改造，只花 300 元让房间大一倍$/,
    },
    {
      scene: '长文转图文笔记',
      content:
        /^上个月我开始每天早起跑步[^\n]+(?:\n\n[^\n]+){3}\n\n给想开始跑步的人三点建议：[^\n]+。$/,
    },
    {
      scene: '爆款微创新',
      content:
        /^标题：后悔没早点知道！打工人带饭的 6 个神仙搭配\n正文：\n[^\n]+\n1\. [^\n]+(?:\n[2-5]\. [^\n]+){4}\n6\. [^\n]+\n[^\n]+\n#带饭 #打工人午餐 #减脂餐 #一人食$/,
    },
    {
      scene: '提供素材创作',
      content:
        /^产品：便携挂脖风扇\n卖点：[^\n]+\n参数：[^\n]+\n使用体验：[^\n]+\n目标人群：[^\n]+\n活动：首发价 79 元，前 500 名送收纳袋$/,
    },
  ]

  for (const { scene, content } of examples) {
    await user.click(screen.getByRole('button', { name: `插入示范: ${scene}` }))
    expect(prompt).toHaveProperty('value', expect.stringMatching(content))
    expect(prompt).toHaveFocus()
    expect(
      screen.getByRole('button', { name: new RegExp(`^${scene}`) })
    ).toHaveAttribute('aria-pressed', 'true')
  }
})

test('generates covers with supported options and attaches them to the same note', async () => {
  const media = { id: 'note-cover-image', mime: 'image/png', size: 12 }
  const submit = vi
    .spyOn(studio, 'generate')
    .mockImplementation(async (operation) => {
      return operation === 'text'
        ? savedNote
        : {
            ...savedNote,
            id: 'covers',
            kind: 'image',
            text: undefined,
            media: [media],
          }
    })
  const blob = vi
    .spyOn(studio, 'blob')
    .mockResolvedValue(new Blob([], { type: media.mime }))
  const { user, works } = await openNote(
    [writer, cover],
    [{ ...savedNote, id: 'previous-note', text: 'Previously generated note' }]
  )

  expect(await screen.findByText('Previously generated note')).toBeVisible()
  expect(works).toHaveBeenCalledWith(
    { page: 0, source: 'note', kind: 'text' },
    expect.any(AbortSignal)
  )
  await user.click(screen.getByRole('button', { name: /^Cover settings:/ }))
  const settings = within(
    screen.getByRole('dialog', { name: 'Cover settings' })
  )
  expect(settings.getByRole('button', { name: '4K' })).toBeDisabled()
  expect(settings.getByRole('button', { name: '3 img' })).toBeDisabled()
  await user.click(settings.getByRole('button', { name: '1K' }))
  await user.type(
    settings.getByRole('textbox', { name: 'Cover requirements' }),
    'Muted purple'
  )
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Generate' }))

  expect(await screen.findByText(noteText)).toBeVisible()
  expect(submit).toHaveBeenNthCalledWith(
    1,
    'text',
    expect.objectContaining({
      source: 'note',
      group: writer.group,
      model: writer.model,
      prompt: expect.stringContaining('My draft'),
    })
  )
  expect(submit).toHaveBeenNthCalledWith(
    2,
    'image',
    expect.objectContaining({
      source: 'note',
      group: cover.group,
      model: cover.model,
      parent_id: savedNote.id,
      count: 2,
      size: '768x1024',
      prompt: expect.stringContaining('Muted purple'),
    })
  )
  expect(blob).toHaveBeenCalledWith(media.id, expect.any(AbortSignal))
})

test('with no cover model the cover options remain editable and generation sends only text', async () => {
  const submit = vi.spyOn(studio, 'generate').mockResolvedValue(savedNote)
  const { user } = await openNote([writer])
  await user.click(screen.getByRole('button', { name: /^Cover settings:/ }))
  const settings = within(
    screen.getByRole('dialog', { name: 'Cover settings' })
  )
  await user.click(settings.getByRole('button', { name: '9:16' }))
  await user.click(settings.getByRole('button', { name: '4K' }))
  await user.click(settings.getByRole('button', { name: '4 img' }))
  await user.keyboard('{Escape}')
  expect(
    screen.getByRole('button', {
      name: 'Cover settings: Cover · 9:16 · 4K · 4 img',
    })
  ).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Generate' }))
  expect(await screen.findByText(noteText)).toBeVisible()
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit.mock.calls[0]?.[0]).toBe('text')
})

test('keeps the generated note visible when the cover request fails', async () => {
  const error = new Error('Cover provider unavailable')
  vi.spyOn(studio, 'generate')
    .mockResolvedValueOnce(savedNote)
    .mockRejectedValueOnce(error)
  const recover = vi.spyOn(studio, 'work').mockRejectedValue(error)
  const { user } = await openNote()
  const button = screen.getByRole('button', { name: 'Generate' })
  await user.click(button)
  expect(await screen.findByText(noteText)).toBeVisible()
  expect(await screen.findByRole('button', { name: 'Generate' })).toBeEnabled()
  expect(recover).toHaveBeenCalledWith(expect.any(String))
})
