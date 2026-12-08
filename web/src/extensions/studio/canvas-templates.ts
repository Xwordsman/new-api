import { Clapperboard, Film, Images, Plus, ScanSearch } from 'lucide-react'

import { newCanvasNode, type Canvas } from './canvas-state'
import { dramaStages } from './drama-stages'
import { newDrama } from './drama-state'

export const canvasTemplates = {
  blank: {
    label: 'New blank canvas',
    description: 'Connect the nodes you need',
    icon: Plus,
    tone: 'idea',
  },
  comic: {
    label: 'One sentence → finished comic',
    description: 'Script, storyboard, scene videos and final cut',
    icon: Clapperboard,
    tone: '0',
  },
  remix: {
    label: 'Reverse prompt → remix → image',
    description: 'Turn a reference image into new images',
    icon: ScanSearch,
    tone: '2',
  },
  product: {
    label: 'Viral product swap',
    description: 'Recreate a reference photo with your product',
    icon: Images,
    tone: '3',
  },
  video: {
    label: 'Viral video recreation',
    description: 'Extract frames, recreate the look and generate a video',
    icon: Film,
    tone: '4',
  },
} as const
export type CanvasTemplate = keyof typeof canvasTemplates
export const canvasTemplateIds = Object.keys(
  canvasTemplates
) as CanvasTemplate[]

export function newCanvas(
  template: CanvasTemplate,
  t: (key: string) => string
): Canvas {
  const nodes: Canvas['nodes'] = []
  const edges: Canvas['edges'] = []
  if (template === 'blank') return { nodes, edges }
  if (template === 'comic') {
    const drama = newDrama()
    const ids = new Map(
      drama.nodes.map(({ id, position }) => {
        const node = newCanvasNode(
          id === 'idea' ? 'prompt' : id,
          t(dramaStages[id].label),
          position
        )
        nodes.push(node)
        return [id, node.id]
      })
    )
    for (const { source, target } of drama.edges) {
      const from = ids.get(source)
      const to = ids.get(target)
      if (from && to) {
        edges.push({ id: crypto.randomUUID(), source: from, target: to })
      }
    }
    return { nodes, edges, drama }
  }

  const input = newCanvasNode(
    'upload',
    t(template === 'video' ? 'Video reference frames' : 'Reference image'),
    { x: 0, y: 0 }
  )
  const reversePrompts = {
    remix: '',
    product: t(
      'Describe the layout, camera angle, background and lighting of the reference. Leave out the original product details.'
    ),
    video: t(
      'Describe the opening frame, then describe how the action and camera change across the reference frames.'
    ),
  }
  const remixPrompts = {
    remix: '',
    product: t(
      'Write a product photography prompt using this layout. Replace the product with the attached product reference and preserve its details.'
    ),
    video: t(
      'Write an image prompt for the opening frame. Keep motion instructions separate from visual details.'
    ),
  }
  const vision = newCanvasNode(
    'vision',
    t(dramaStages.vision.label),
    { x: 410, y: 0 },
    {
      prompt: reversePrompts[template],
    }
  )
  const rewrite = newCanvasNode(
    'rewrite',
    t(dramaStages.rewrite.label),
    { x: 820, y: 0 },
    {
      variants: template === 'remix' ? 4 : 1,
      prompt: remixPrompts[template],
    }
  )
  const image = newCanvasNode(
    'image',
    t(dramaStages.image.label),
    { x: 1230, y: 0 },
    {
      useRefs: template === 'product',
    }
  )
  const link = (from: string, to: string) =>
    edges.push({ id: crypto.randomUUID(), source: from, target: to })
  nodes.push(input, vision, rewrite, image)
  link(input.id, vision.id)
  link(vision.id, rewrite.id)
  link(rewrite.id, image.id)
  if (template === 'product') {
    const product = newCanvasNode('upload', t('Product reference'), {
      x: 820,
      y: 510,
    })
    nodes.push(product)
    link(product.id, image.id)
  }
  if (template === 'video') {
    const video = newCanvasNode(
      'video',
      t(dramaStages.video.label),
      { x: 1640, y: 0 },
      { useRefs: true }
    )
    nodes.push(video)
    link(image.id, video.id)
    link(vision.id, video.id)
  }
  return { nodes, edges }
}
