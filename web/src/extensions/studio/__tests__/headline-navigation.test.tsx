import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'

import { Gallery } from '../gallery'
import type { GalleryTemplate } from '../gallery-data'
import { headlineTemplates } from '../headline-data'

const templates = [
  { title: 'Collectible figure', source: 'Studio selection', category: 'Art' },
  { title: 'Rainy street', source: '抖音', category: 'Cinematic' },
  { title: 'Late-night noodles', source: 'douyin', category: 'Food' },
  {
    title: 'Weekend reading',
    source: 'Xiaohongshu inspiration',
    category: 'Lifestyle',
  },
].map<GalleryTemplate>((entry) => ({
  ...entry,
  kind: 'image',
  prompt: `Create a cover for ${entry.title}`,
  builtIn: false,
}))

function renderHeadlines(items = templates) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TooltipProvider>
          <div className='studio-content'>
            <Gallery
              view='featured'
              templates={items}
              remix={vi.fn()}
              openImage={vi.fn()}
            />
          </div>
        </TooltipProvider>
      ),
    }),
    history: createMemoryHistory(),
  })
  render(<RouterProvider router={router} />)
}

test('activating a section link locates its heading while keeping all sections visible', async () => {
  const user = userEvent.setup()
  renderHeadlines()

  const nav = await screen.findByRole('navigation', {
    name: 'Inspiration headlines',
  })
  const link = within(nav).getByRole('link', { name: 'Douyin inspiration' })
  link.focus()
  await user.keyboard('{Enter}')

  const target = screen.getByRole('region', { name: 'Douyin inspiration' })
  expect(target).toHaveFocus()
  expect(link).toHaveAttribute('aria-current', 'location')
  expect(within(target).getByText('Late-night noodles')).toBeVisible()
  expect(screen.getByText('Collectible figure')).toBeVisible()
  expect(screen.getByText('Weekend reading')).toBeVisible()

  await user.click(within(nav).getByRole('link', { name: 'All' }))
  expect(
    screen.getByRole('heading', { name: 'Inspiration headlines' })
  ).toHaveFocus()
})

test('filtering one section changes only its own cards and can be cleared', async () => {
  const user = userEvent.setup()
  renderHeadlines()

  const target = await screen.findByRole('region', {
    name: 'Douyin inspiration',
  })
  await user.click(within(target).getByRole('button', { name: 'Food' }))

  expect(within(target).getByRole('button', { name: 'Food' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(within(target).getByText('Late-night noodles')).toBeVisible()
  expect(within(target).queryByText('Rainy street')).not.toBeInTheDocument()
  expect(screen.getByText('Weekend reading')).toBeVisible()

  await user.click(within(target).getByRole('button', { name: 'All' }))
  expect(within(target).getByText('Rainy street')).toBeVisible()
})

test('a section without templates still has a labeled scroll destination', async () => {
  renderHeadlines(templates.slice(0, 1))

  const target = await screen.findByRole('region', {
    name: 'Xiaohongshu inspiration',
  })
  expect(within(target).getByText('No matching templates')).toBeVisible()
  expect(
    within(target).queryByRole('group', { name: 'Category' })
  ).not.toBeInTheDocument()
})

test('the fixed catalog shows all three collections in reference order', async () => {
  renderHeadlines(headlineTemplates)

  const trending = await screen.findByRole('region', {
    name: 'Trending templates',
  })
  const douyin = screen.getByRole('region', { name: 'Douyin inspiration' })
  const xiaohongshu = screen.getByRole('region', {
    name: 'Xiaohongshu inspiration',
  })
  expect(within(trending).getAllByRole('article')).toHaveLength(42)
  expect(within(douyin).getAllByRole('article')).toHaveLength(24)
  expect(within(xiaohongshu).getAllByRole('article')).toHaveLength(24)
  for (const [section, first, last] of [
    [trending, '桌面收藏手办', '撞色时装大片'],
    [douyin, '雨夜霓虹情绪图', '通关逆袭游戏封面'],
    [xiaohongshu, '窗边氛围感', '深色读书笔记封面'],
  ] as const) {
    const titles = within(section).getAllByRole('heading', { level: 4 })
    expect(titles[0]).toHaveTextContent(first)
    expect(titles.at(-1)).toHaveTextContent(last)
  }
})
