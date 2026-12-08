import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { useAuthStore } from '@/stores/auth-store'

import { studio, type Choice, type Work } from '../api'
import { CoverComposer } from '../cover-composer'

const imageModel: Choice = {
  kind: 'image',
  model: 'cover-image',
  group: 'creative',
  group_label: 'Creative',
  sizes: ['768x1024', '1536x2048', '1024x1024'],
  max_images: 2,
  references: 1,
}
const writer: Choice = {
  kind: 'text',
  model: 'cover-writer',
  group: 'creative',
  group_label: 'Creative',
}
const cover: Work = {
  id: 'new-cover',
  created_at: 0,
  kind: 'image',
  status: 'completed',
  model: imageModel.model,
  group: imageModel.group,
  prompt: 'A coffee guide',
  source: 'cover',
}

afterEach(() => useAuthStore.getState().auth.reset())

async function openCover(
  models = [imageModel, writer],
  prompt = '',
  history = [{ ...cover, id: 'old-cover', model: 'previous-cover-model' }]
) {
  const user = userEvent.setup()
  const works = vi.spyOn(studio, 'works').mockResolvedValue({
    items: history,
    more: false,
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TooltipProvider>
          <CoverComposer
            catalog={{ models, templates: null, compose: false }}
            initial={{ prompt }}
            active
          />
        </TooltipProvider>
      ),
    }),
    history: createMemoryHistory(),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const mainTitle = await screen.findByRole('textbox', { name: 'Main title' })
  return { user, mainTitle, works }
}

test('keeps the queue and cover results separate from the editing form', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'alice', role: 1 })
  vi.spyOn(studio, 'queue').mockResolvedValue({
    enabled: true,
    running: 0,
    queued: 0,
    user_limit: 4,
  })
  vi.spyOn(studio, 'generate').mockResolvedValue(cover)
  const { user, mainTitle } = await openCover([imageModel], '', [])
  const settings = screen.getByRole('form', { name: 'Cover settings' })
  const results = screen.getByRole('region', { name: 'Generation history' })
  expect(settings).toContainElement(mainTitle)
  expect(settings).not.toContainElement(results)
  expect(
    await screen.findByText('Running 0 · Queued 0 / Limit 4')
  ).toBeVisible()
  expect(await within(results).findByText('No covers yet')).toBeVisible()

  await user.type(mainTitle, 'A coffee guide')
  await user.click(
    within(settings).getByRole('button', { name: 'Generate cover' })
  )

  expect(
    await within(results).findByText('cover-image · creative')
  ).toBeVisible()
  expect(within(results).queryByText('No covers yet')).not.toBeInTheDocument()
})

test('selects a single style and submits supported cover settings with a pasted reference', async () => {
  const submit = vi.spyOn(studio, 'generate').mockResolvedValue(cover)
  const media = { id: 'reference', mime: 'image/png', size: 12 }
  const upload = vi.spyOn(studio, 'upload').mockResolvedValue(media)
  vi.spyOn(studio, 'blob').mockResolvedValue(new Blob([], { type: media.mime }))
  const { user, mainTitle, works } = await openCover()
  const styles = within(screen.getByRole('group', { name: 'Cover styles' }))
  const [first, second] = styles.getAllByRole('button')
  expect(styles.getAllByRole('button')).toHaveLength(17)
  expect(screen.getByRole('button', { name: 'Generate cover' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '3:4' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: '2K' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: '2 img' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: '4K' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '4 img' })).toBeDisabled()

  await user.click(first)
  await user.click(second)
  expect(first).toHaveAttribute('aria-pressed', 'false')
  expect(second).toHaveAttribute('aria-pressed', 'true')
  await user.click(second)
  expect(
    styles.queryByRole('button', { pressed: true })
  ).not.toBeInTheDocument()
  await user.click(first)
  await user.click(screen.getByRole('button', { name: '1K' }))
  await user.type(mainTitle, 'A coffee guide')
  const file = new File(['image'], 'reference.png', { type: media.mime })
  fireEvent.paste(mainTitle, {
    clipboardData: { files: [file, file], getData: () => '' },
  })
  await screen.findByRole('button', { name: 'Remove reference image' })
  expect(upload).toHaveBeenCalledExactlyOnceWith(file)
  await user.click(screen.getByRole('button', { name: 'Generate cover' }))

  expect(submit).toHaveBeenCalledExactlyOnceWith(
    'edit',
    expect.objectContaining({
      group: imageModel.group,
      model: imageModel.model,
      source: 'cover',
      prompt: expect.stringMatching(/^Main title: A coffee guide\n\n.+\n.+/),
      size: '768x1024',
      count: 2,
      references: [media.id],
    })
  )
  expect(works).toHaveBeenCalledWith(
    { page: 0, source: 'cover', kind: 'image' },
    expect.any(AbortSignal)
  )
  expect(screen.getByText('cover-image · creative')).toBeVisible()
  expect(screen.getByText('previous-cover-model · creative')).toBeVisible()
})

test('keeps draft parameters selectable with no image model and explains the missing model', async () => {
  const { user, mainTitle } = await openCover([])
  await user.type(mainTitle, 'A coffee guide')
  await user.click(screen.getByRole('button', { name: '21:9' }))
  await user.click(screen.getByRole('button', { name: '4K' }))
  await user.click(screen.getByRole('button', { name: '4 img' }))
  expect(screen.getByRole('button', { name: '4K' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(screen.getByRole('button', { name: 'Generate cover' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Select model' }))
  expect(
    within(screen.getByRole('dialog', { name: 'Select model' })).getByText(
      'No eligible image models'
    )
  ).toBeVisible()
})

test('restores a previous cover draft and keeps the description when optimization fails', async () => {
  const submit = vi
    .spyOn(studio, 'generate')
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({
      ...cover,
      kind: 'text',
      source: 'optimize',
      text: 'Coffee and a notebook on a cream background',
    })
  vi.spyOn(studio, 'work').mockRejectedValue(new Error('Not found'))
  const failure = vi.spyOn(toast, 'error')
  const { user, mainTitle } = await openCover(
    [writer],
    'Main title: A coffee guide\nSubtitle: A weekend edition\nCream background'
  )
  const details = screen.getByRole('textbox', { name: 'Additional details' })
  expect(mainTitle).toHaveValue('A coffee guide')
  expect(screen.getByRole('textbox', { name: 'Subtitle' })).toHaveValue(
    'A weekend edition'
  )
  await user.click(screen.getByRole('button', { name: 'Optimize description' }))
  await waitFor(() => expect(failure).toHaveBeenCalled())
  expect(details).toHaveValue('Cream background')
  await user.click(screen.getByRole('button', { name: 'Optimize description' }))
  expect(details).toHaveValue('Coffee and a notebook on a cream background')
  expect(mainTitle).toHaveValue('A coffee guide')
  expect(submit).toHaveBeenLastCalledWith(
    'text',
    expect.objectContaining({ source: 'optimize', model: writer.model })
  )
})
