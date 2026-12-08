import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { useAuthStore } from '@/stores/auth-store'

import { studio, type Choice, type Work } from '../api'
import { StudioPage } from '../studio-page'

const imageModel: Choice = {
  kind: 'image',
  model: 'test-image',
  group: 'default',
  group_label: 'Default',
  sizes: ['1024x1024', '768x1024', '1536x2048'],
  qualities: ['1k', '2k', '4k'],
  max_images: 2,
}

const animations = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)
beforeAll(() => {
  if (!animations) {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value: () => [],
    })
  }
})
afterAll(() => {
  if (!animations) {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

async function openComposer(model = imageModel, otherModels: Choice[] = []) {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({ id: 1, username: 'alice', role: 1 })
  vi.spyOn(studio, 'catalog').mockResolvedValue({
    models: [model, ...otherModels],
    templates: null,
    compose: false,
  })
  if (!vi.isMockFunction(studio.works)) {
    vi.spyOn(studio, 'works').mockResolvedValue({ items: [], more: false })
  }
  vi.spyOn(studio, 'queue').mockResolvedValue({
    enabled: true,
    running: 2,
    queued: 1,
    user_limit: 4,
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TooltipProvider>
          <StudioPage standalone />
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
  await screen.findByRole('navigation', { name: 'Studio menu' })
  await user.click(screen.getByRole('button', { name: 'Generate image' }))
  return user
}

test('shows a generation card before the image request finishes and opens the saved result in image details', async () => {
  const media = { id: 'result-image', mime: 'image/png', size: 16 }
  const user = await openComposer()
  let complete!: (result: Work) => void
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-image')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  vi.spyOn(studio, 'blob').mockResolvedValue(new Blob())
  const submit = vi.spyOn(studio, 'generate').mockImplementation(
    () =>
      new Promise<Work>((resolve) => {
        complete = resolve
      })
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Prompt' }),
    'Sunlit courtyard'
  )
  await user.click(screen.getByRole('button', { name: 'Generate' }))

  const history = screen.getByRole('region', { name: 'Generation history' })
  expect(within(history).getByRole('status')).toHaveTextContent('Generating…')
  expect(within(history).getByText('Sunlit courtyard')).toBeVisible()
  const input = submit.mock.calls[0][1]
  complete({
    ...input,
    parameters: input,
    created_at: 0,
    kind: 'image',
    status: 'completed',
    media: [media],
    references: [],
  })

  const preview = await within(history).findByRole('button', {
    name: 'Enlarge image',
  })
  await user.click(preview)
  const details = screen.getByRole('dialog', { name: 'Image details' })
  expect(within(details).getByText('Sunlit courtyard')).toBeVisible()
  expect(
    within(details).getByRole('button', { name: 'Copy prompt' })
  ).toBeEnabled()
  await user.keyboard('{Escape}')
  expect(details).not.toBeInTheDocument()
  expect(preview).toHaveFocus()
})

test('shows live queue counts in the empty works library and opens the image composer from its primary action', async () => {
  const user = await openComposer()
  await user.click(screen.getByRole('button', { name: 'Studio library' }))

  expect(
    await screen.findByText('Running 2 · Queued 1 / Limit 4')
  ).toBeVisible()
  expect(await screen.findByText('Your library is empty')).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Generate your first image' })
  )
  expect(screen.getByRole('heading', { name: 'Generate image' })).toBeVisible()
})

test('shows the image queue and submits only the supported parameters chosen in the panel', async () => {
  const submit = vi
    .spyOn(studio, 'generate')
    .mockImplementation(async (_, input) => ({
      ...input,
      kind: 'image',
      created_at: 0,
      status: 'completed',
      references: [],
    }))
  const user = await openComposer()
  expect(
    await screen.findByText('Running 2 · Queued 1 / Limit 4')
  ).toBeVisible()
  await user.type(
    screen.getByRole('textbox', { name: 'Prompt' }),
    'A ceramic cup'
  )
  await user.click(screen.getByRole('button', { name: /^Parameters:/ }))
  const options = screen.getByRole('dialog')
  const ratios = within(options).getByRole('group', { name: 'Aspect ratio' })
  expect(within(ratios).getByRole('button', { name: '9:16' })).toBeDisabled()
  await user.click(within(ratios).getByRole('button', { name: '3:4' }))
  await user.click(within(options).getByRole('button', { name: '1536x2048' }))
  await user.click(within(options).getByRole('button', { name: '2K' }))
  const twoImages = within(options).getByRole('button', { name: '2 img' })
  expect(within(options).getByRole('button', { name: '3 img' })).toBeDisabled()
  expect(within(options).getByRole('button', { name: '4 img' })).toBeDisabled()
  await user.click(twoImages)
  expect(twoImages).toHaveAttribute('aria-pressed', 'true')
  await user.keyboard('{Escape}')
  expect(
    screen.getByRole('button', { name: 'Parameters: 3:4 · 2K · 2 img' })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Generate' }))
  expect(submit).toHaveBeenCalledWith(
    'image',
    expect.objectContaining({
      size: '1536x2048',
      quality: '2k',
      count: 2,
    })
  )
  await user.click(screen.getByRole('button', { name: 'Generate video' }))
  expect(screen.getByText('Running 2 · Queued 1 / Limit 4')).toBeVisible()
})

test('selects resolution and up to four images on a model that takes pixel sizes', async () => {
  const submit = vi
    .spyOn(studio, 'generate')
    .mockImplementation(async (_, input) => ({
      ...input,
      kind: 'image',
      created_at: 0,
      status: 'completed',
      references: [],
    }))
  const user = await openComposer({
    ...imageModel,
    sizes: [
      '1024x1024',
      '2048x2048',
      '4096x4096',
      '768x1024',
      '3072x4096',
      '1022x438',
      '2044x876',
      '4095x1755',
    ],
    qualities: ['medium'],
    max_images: 4,
  })
  await user.type(screen.getByRole('textbox', { name: 'Prompt' }), 'A lake')
  await user.click(screen.getByRole('button', { name: /^Parameters:/ }))
  const panel = within(screen.getByRole('dialog'))
  const resolutions = within(panel.getByRole('group', { name: 'Resolution' }))
  const fourK = resolutions.getByRole('button', { name: '4K' })
  const twoK = resolutions.getByRole('button', { name: '2K' })
  expect(resolutions.getByRole('button', { name: '1K' })).toBeEnabled()
  expect(twoK).toBeEnabled()
  await user.click(fourK)
  expect(panel.getByRole('button', { name: '1:1' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(panel.getByRole('button', { name: '3:4' }))
  expect(fourK).toHaveAttribute('aria-pressed', 'true')
  expect(twoK).toBeDisabled()
  await user.click(panel.getByRole('button', { name: '21:9' }))
  expect(fourK).toHaveAttribute('aria-pressed', 'true')
  expect(twoK).toBeEnabled()
  await user.click(twoK)
  expect(twoK).toHaveAttribute('aria-pressed', 'true')
  await user.click(fourK)
  const counts = within(panel.getByRole('group', { name: 'Images' }))
  expect(counts.getByRole('button', { name: '3 img' })).toBeEnabled()
  await user.click(counts.getByRole('button', { name: '4 img' }))
  await user.keyboard('{Escape}')
  expect(
    screen.getByRole('button', { name: 'Parameters: 21:9 · 4K · 4 img' })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Generate' }))
  expect(submit).toHaveBeenCalledWith(
    'image',
    expect.objectContaining({ size: '4095x1755', quality: undefined, count: 4 })
  )
})

test('selects a template-library style and clears it independently of the prompt', async () => {
  const user = await openComposer()
  const prompt = screen.getByRole('textbox', { name: 'Prompt' })
  await user.type(prompt, 'City at night')
  await user.click(screen.getByRole('button', { name: 'Image style' }))
  const search = await screen.findByRole('textbox', { name: 'Search styles' })
  await user.type(search, '收藏级手办')
  const style = screen.getByRole('button', { name: '收藏级手办' })
  expect(within(style).getByRole('presentation')).toHaveAttribute(
    'src',
    expect.stringContaining('/studio/templates/')
  )
  await user.click(style)
  await user.click(screen.getByRole('button', { name: '收藏级手办' }))
  expect(
    await screen.findByRole('button', { name: '收藏级手办', pressed: true })
  ).toBeVisible()
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Remove 收藏级手办' }))
  expect(screen.getByRole('button', { name: 'Image style' })).toBeVisible()
  expect(prompt).toHaveValue('City at night')
})

test('filters the prompt codex and adds multiple entries without replacing the draft', async () => {
  const user = await openComposer()
  const prompt = screen.getByRole('textbox', { name: 'Prompt' })
  await user.type(prompt, 'Courtyard')
  await user.click(screen.getByRole('button', { name: 'Browse codex' }))
  const search = await screen.findByRole('textbox', { name: 'Search prompts' })
  await user.click(screen.getByRole('button', { name: '画风流派' }))
  await user.type(search, 'oil, impasto')
  await user.click(await screen.findByRole('button', { name: /古典油画/ }))
  expect(search).toBeVisible()
  await user.clear(search)
  await user.type(search, 'watercolor，wet-on-wet')
  await user.click(await screen.findByRole('button', { name: /水彩/ }))
  expect(prompt).toHaveValue(
    'Courtyard, classical oil painting, visible impasto brushstrokes, rich layered pigment, delicate watercolor painting, soft wet-on-wet bleeds, paper texture'
  )
})

test('keeps the model picker available when the video mode has no models', async () => {
  const user = await openComposer()
  await user.click(screen.getByRole('button', { name: 'Generate video' }))

  const picker = screen.getByRole('button', { name: 'Select model' })
  expect(picker).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('No video model supports this mode')).toBeNull()

  await user.click(picker)
  expect(picker).toHaveAttribute('aria-expanded', 'true')
  expect(
    within(screen.getByRole('dialog')).getByText(
      'No video model supports this mode'
    )
  ).toBeVisible()
  await user.keyboard('{Escape}')
  expect(picker).toHaveAttribute('aria-expanded', 'false')
})

test('edits the video draft parameters without an available model', async () => {
  const user = await openComposer()
  await user.click(screen.getByRole('button', { name: 'Generate video' }))
  await user.click(
    screen.getByRole('button', {
      name: 'Parameters: 16:9 · 720P · Model default · 1 video(s)',
    })
  )

  const panel = within(screen.getByRole('dialog'))
  const ratios = within(panel.getByRole('group', { name: 'Aspect ratio' }))
  expect(
    ratios.getAllByRole('button').map((button) => button.textContent)
  ).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])
  const ratio = ratios.getByRole('button', { name: '21:9' })
  const resolution = panel.getByRole('button', { name: '1080P' })
  const quantity = panel.getByRole('button', { name: '2 video(s)' })
  await user.click(ratio)
  await user.click(resolution)
  await user.click(quantity)
  for (const option of [ratio, resolution, quantity]) {
    expect(option).toHaveAttribute('aria-pressed', 'true')
  }
  expect(panel.getByText(/Model default/)).toBeVisible()
  await user.keyboard('{Escape}')
  expect(
    screen.getByRole('button', {
      name: 'Parameters: 21:9 · 1080P · Model default · 2 video(s)',
    })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled()
})

test('filters video models by mode and sends ordered frames with the selected parameters', async () => {
  const videoModel: Choice = {
    kind: 'video',
    model: 'test-video',
    group: 'default',
    group_label: 'Default',
    sizes: ['864x480', '1280x720', '720x1280'],
    seconds: ['5', '10'],
    video_modes: ['text', 'frames'],
  }
  vi.spyOn(studio, 'upload').mockImplementation(async (file) => ({
    id: file.name,
    mime: file.type,
    size: file.size,
  }))
  vi.spyOn(studio, 'blob').mockResolvedValue(
    new Blob([], { type: 'image/png' })
  )
  const submit = vi
    .spyOn(studio, 'generate')
    .mockImplementation(async (_, input) => ({
      ...input,
      kind: 'video',
      created_at: 0,
      status: 'completed',
      references: [],
    }))
  const user = await openComposer(imageModel, [
    videoModel,
    { ...videoModel, model: 'test-image-to-video', video_modes: ['image'] },
  ])
  await user.click(screen.getByRole('button', { name: 'Generate video' }))
  expect(screen.getByText('test-video', { exact: true })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Image to video' }))
  expect(screen.getByText('test-image-to-video', { exact: true })).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'First and last frames' })
  )
  expect(screen.getByText('test-video', { exact: true })).toBeVisible()
  expect(screen.queryByText('test-image-to-video', { exact: true })).toBeNull()
  await user.type(
    screen.getByRole('textbox', { name: 'Prompt' }),
    'The camera pans'
  )
  const generate = screen.getByRole('button', { name: 'Generate' })
  await user.upload(
    screen.getByLabelText('Last frame'),
    new File(['last'], 'last.png', { type: 'image/png' })
  )
  expect(generate).toBeDisabled()
  await user.upload(
    screen.getByLabelText('First frame'),
    new File(['first'], 'first.png', { type: 'image/png' })
  )
  await user.click(screen.getByRole('button', { name: /^Parameters:/ }))
  const parameters = within(screen.getByRole('dialog'))
  expect(parameters.getByRole('button', { name: '1080P' })).toBeDisabled()
  await user.click(parameters.getByRole('button', { name: '9:16' }))
  expect(parameters.getByRole('button', { name: '720P' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(parameters.getByRole('button', { name: '10 s' }))
  await user.click(parameters.getByRole('button', { name: '2 video(s)' }))
  await user.keyboard('{Escape}')
  await user.click(generate)
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(2))
  for (const [operation, input] of submit.mock.calls) {
    expect(operation).toBe('video')
    expect(input).toMatchObject({
      model: 'test-video',
      group: 'default',
      references: ['first.png', 'last.png'],
      size: '720x1280',
      seconds: '10',
    })
  }
  expect(submit.mock.calls[0][1].id).not.toBe(submit.mock.calls[1][1].id)
})
