import type { Template } from './api'
import hot1 from './assets/hot-1.webp'
import hot2 from './assets/hot-2.webp'
import hot3 from './assets/hot-3.webp'
import hot4 from './assets/hot-4.webp'
import hot5 from './assets/hot-5.webp'
import hot6 from './assets/hot-6.webp'
import hot7 from './assets/hot-7.webp'
import hot8 from './assets/hot-8.webp'
import hot9 from './assets/hot-9.webp'
import hot10 from './assets/hot-10.webp'

export const categories = [
  'Designer toys',
  'Miniature worlds',
  'Handcrafted textures',
  'Chibi',
  'Cute pets',
  'Cinematic triptych',
  'Vintage film',
  'Animated film',
  'Funny comics',
  'Art posters',
  'Dream wallpapers',
  'Eastern aesthetics',
] as const

export type GalleryTemplate = Template & {
  description?: string
  builtIn?: boolean
  industry?: string
  styles?: string[]
  tags?: string[]
}

export const headlineSections = [
  {
    id: 'trending',
    title: 'Trending templates',
    badge: 'Trending',
    ratio: '3:4',
    description:
      'Collectibles, miniatures, felt art and film looks for your next creation',
  },
  {
    id: 'douyin',
    title: 'Douyin inspiration',
    badge: 'Douyin',
    ratio: '9:16',
    description: 'Vertical covers for mood shots, food finds and short videos',
  },
  {
    id: 'xiaohongshu',
    title: 'Xiaohongshu inspiration',
    badge: 'Xiaohongshu',
    ratio: '3:4',
    description: 'Note covers for everyday life, outfits, food and travel',
  },
] as const

export type HeadlineSection = (typeof headlineSections)[number]

export function headlineSection(item: Template): HeadlineSection {
  switch (item.source.trim().toLowerCase()) {
    case 'douyin':
    case 'douyin inspiration':
    case '抖音':
    case '抖音热图':
    case '抖音熱圖':
      return headlineSections[1]
    case 'xiaohongshu':
    case 'xiaohongshu inspiration':
    case '小红书':
    case '小红书热图':
    case '小紅書':
    case '小紅書熱圖':
      return headlineSections[2]
    default:
      return headlineSections[0]
  }
}

const highlights = [
  [
    hot1,
    'Desktop collectible',
    categories[0],
    'Turn an original character into a collectible figure',
    'A photorealistic product shot of a raccoon astronaut collectible in an orange space suit, standing on a transparent circular base on a designer’s desk. Include the matching illustrated box and a softly blurred design screen. Warm desk lamp, textured vinyl and shallow depth of field. Portrait composition.',
  ],
  [
    hot2,
    'Blind box collection',
    categories[0],
    'Showcase a coordinated designer toy series',
    'Four pastel lamb vinyl toys standing on clouds, one carrying a yellow umbrella, one in a blue cap and one metallic gold. An open pastel blind box in the foreground, dreamy soft lighting and a pale blue sky. Portrait product photography.',
  ],
  [
    hot3,
    'Pet in a display case',
    categories[4],
    'Make your pet the star of a miniature diorama',
    'A fluffy lop-eared rabbit on a moss-covered stone circle with tiny daisies inside a glass display cabinet. Warm cabinet lighting, realistic fur, soft reflections and a blurred workshop background. Portrait product photography.',
  ],
  [
    hot4,
    'A little boat in ramen',
    categories[1],
    'Turn your favorite food into a miniature world',
    'A miniature sailor rowing a wooden boat in a steaming ceramic ramen bowl. Noodles, a soft-boiled egg, mushrooms and chopsticks surround the boat. Cozy amber lighting, believable scale, macro food photography, portrait framing.',
  ],
  [
    hot5,
    'A town on a book',
    categories[1],
    'A cozy illustration for books and travel',
    'A miniature European town unfolding from the pages of an open book, with moss, half-timbered buildings, a stone railway tunnel and a little red train. Cream studio background, warm daylight and handcrafted model details. Portrait frame.',
  ],
  [
    hot6,
    'Autumn canal',
    categories[6],
    undefined,
    'A storybook canal town in autumn, golden leaves, reflections under an arched stone bridge, distant church spires and miniature tilt-shift photography. Warm, soft vintage film tones.',
  ],
  [
    hot7,
    'Wool felt fox',
    categories[2],
    undefined,
    'A tiny needle-felt fox wearing a moss-green knitted bonnet and scarf, sitting among fallen leaves. Show visible wool fibers, warm woodland light and gentle background blur.',
  ],
  [
    hot8,
    'Midnight bakery',
    categories[7],
    undefined,
    'An animated film still of a panda baker making bread in a stone bakery at night. An amber oven glow and a blue sky through the arched window, flour dust and handcrafted details.',
  ],
  [
    hot9,
    'Moonlit lighthouse',
    categories[10],
    undefined,
    'A layered paper-cut diorama of a lighthouse on a rocky coast under a gold full moon, navy blue waves, delicate depth and a dark wood frame. Portrait composition.',
  ],
  [
    hot10,
    'Strawberry otter',
    categories[3],
    undefined,
    'A cute chibi otter holding a strawberry, velvety fur and bright eyes, seated against a soft mint studio backdrop, centered portrait framing.',
  ],
] as const

export const hotTemplates: GalleryTemplate[] = highlights.map(
  ([image, title, category, description, prompt], index) => ({
    kind: 'image',
    image,
    title,
    category,
    description,
    prompt,
    source: 'Studio selection',
    industry: (
      [
        'E-commerce',
        'E-commerce',
        'Lifestyle',
        'Food',
        'Travel',
        'Travel',
        'Lifestyle',
        'Food',
        'Art',
        'Lifestyle',
      ] as const
    )[index],
    styles: ['Trending templates', category],
    builtIn: true,
  })
)

export function templateKey(item: Template) {
  return JSON.stringify([item.kind, item.title, item.source])
}
