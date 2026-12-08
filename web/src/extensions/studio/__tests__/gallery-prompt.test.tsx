import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster, toast } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'

import { Gallery } from '../gallery'
import type { GalleryTemplate } from '../gallery-data'
import { headlineTemplates } from '../headline-data'

afterEach(() => {
  toast.dismiss('studio-prompt-copy')
})

const template: GalleryTemplate = {
  kind: 'image',
  title: 'Desk collectible',
  category: 'Designer toys',
  source: 'Studio selection',
  industry: 'Lifestyle',
  prompt: 'A vinyl astronaut on a desk.\nSoft studio lighting.',
  image: '/sample.webp',
  description: 'Create a collectible from your own character',
  builtIn: true,
}

function renderGallery(remix = vi.fn(), item = template) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TooltipProvider>
          <Gallery
            view='featured'
            templates={[item]}
            remix={remix}
            openImage={vi.fn()}
          />
          <Toaster position='top-center' />
        </TooltipProvider>
      ),
    }),
    history: createMemoryHistory(),
  })
  render(<RouterProvider router={router} />)
}

test('copying a headline card writes its full prompt and confirms success', async () => {
  const user = userEvent.setup()
  renderGallery()

  await user.click(await screen.findByRole('button', { name: 'Copy prompt' }))

  expect(await navigator.clipboard.readText()).toBe(template.prompt)
  expect(await screen.findByText('Prompt copied')).toBeVisible()
})

test.each(['card', 'dialog'])(
  'a denied clipboard write from the %s displays an error',
  async (source) => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new DOMException('Permission denied', 'NotAllowedError')
    )
    const originalExecCommand = Object.getOwnPropertyDescriptor(
      document,
      'execCommand'
    )
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: () => false,
    })
    try {
      renderGallery()
      if (source === 'dialog') {
        await user.click(
          await screen.findByRole('button', { name: 'View prompt' })
        )
      }
      const container =
        source === 'dialog' ? within(screen.getByRole('dialog')) : screen
      await user.click(
        await container.findByRole('button', { name: 'Copy prompt' })
      )

      expect(
        await screen.findByText('Failed to copy to clipboard')
      ).toBeVisible()
      expect(screen.queryByText('Prompt copied')).not.toBeInTheDocument()
    } finally {
      if (originalExecCommand) {
        Object.defineProperty(document, 'execCommand', originalExecCommand)
      } else {
        Reflect.deleteProperty(document, 'execCommand')
      }
    }
  }
)

test('opening a headline prompt shows the complete text and lets the user remix it', async () => {
  const user = userEvent.setup()
  const remix = vi.fn()
  renderGallery(remix)

  const preview = await screen.findByRole('button', { name: 'View prompt' })
  preview.focus()
  await user.keyboard('{Enter}')

  const dialog = await screen.findByRole('dialog', { name: template.title })
  const inside = within(dialog)
  const prompt = inside.getByRole('region', { name: 'Full prompt' })
  expect(prompt.textContent).toBe(`Full prompt${template.prompt}`)
  expect(inside.getByText('Aspect ratio 3:4')).toBeVisible()
  expect(inside.getByText('#Lifestyle')).toBeVisible()

  await user.click(inside.getByRole('button', { name: 'Make this' }))
  expect(remix).toHaveBeenCalledWith(template)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a catalog detail keeps its original tags and confirms copying the original prompt', async () => {
  const user = userEvent.setup()
  const item = headlineTemplates[0]
  renderGallery(vi.fn(), item)

  await user.click(await screen.findByRole('button', { name: 'View prompt' }))

  const dialog = within(
    await screen.findByRole('dialog', { name: '桌面收藏手办' })
  )
  expect(dialog.getByText('把原创角色做成收藏级手办实拍')).toBeVisible()
  expect(dialog.getByText('手办潮玩')).toBeVisible()
  expect(dialog.getByText('#手办')).toBeVisible()
  expect(dialog.getByText('#树脂')).toBeVisible()
  expect(dialog.getByText('#桌面')).toBeVisible()

  await user.click(dialog.getByRole('button', { name: 'Copy prompt' }))
  expect(await navigator.clipboard.readText()).toBe(item.prompt)
  expect(await screen.findByText('Prompt copied')).toBeVisible()
  expect(screen.getByRole('dialog', { name: '桌面收藏手办' })).toBeVisible()
})
