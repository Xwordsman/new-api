import { FileText, Lightbulb, Package, WandSparkles } from 'lucide-react'

export const noteScenes = [
  {
    id: 'topic',
    icon: Lightbulb,
    title: 'Generate from one sentence',
    badge: 'One-sentence topic',
    description: 'Give a topic and write a note from scratch',
    placeholder: 'Enter a topic, e.g. an at-home workout plan for beginners',
    example: 'studio.note.examples.topic',
    instruction:
      'Write an illustrated social post from this topic, with a title, body and hashtags:',
  },
  {
    id: 'article',
    icon: FileText,
    title: 'Turn a long article into a note',
    badge: 'Article to note',
    description: 'Adapt an article, script or instructions into a note',
    placeholder: 'Paste an article, script or guide to turn it into a note',
    example: 'studio.note.examples.article',
    instruction:
      'Adapt the following long text into a concise illustrated social post, preserving its facts:',
  },
  {
    id: 'remix',
    icon: WandSparkles,
    title: 'Rework a popular note',
    badge: 'Popular note remix',
    description: 'Keep the format and pacing and use your own subject',
    placeholder: 'Paste a popular note and describe what you want to change',
    example: 'studio.note.examples.remix',
    instruction:
      'Create an original illustrated note from this brief, adapting the structure and pacing without copying the source:',
  },
  {
    id: 'materials',
    icon: Package,
    title: 'Create from your materials',
    badge: 'Source materials',
    description:
      'Turn selling points, specifications or experiences into a note',
    placeholder:
      'Enter selling points, specifications or firsthand experiences',
    example: 'studio.note.examples.materials',
    instruction:
      'Turn these materials into a social post with a title, body and hashtags. Do not invent product claims:',
  },
] as const

export const noteTypes = [
  'Recommendations',
  'Practical tips',
  'Local finds',
  'How-to',
  'Product review',
  'Daily life',
  'Checklist',
] as const
