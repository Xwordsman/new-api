import { z } from 'zod'

import type { Catalog, Kind } from './api'
import { stageKinds } from './drama-run'
import {
  dependencies,
  helperStages,
  newDrama,
  readDrama,
  stages,
  type Drama,
} from './drama-state'
import { choiceKey } from './hooks'

export const scriptStages = stages.slice(1) as Exclude<
  (typeof stages)[number],
  'idea'
>[]
export type ScriptStage = (typeof scriptStages)[number]
export type CanvasStage = (typeof helperStages)[number] | ScriptStage | 'voice'
export const canvasLimit = 24
export const edgeLimit = 48

const step = z.object({
  title: z.string(),
  label: z.string(),
  kind: z.enum(['text', 'vision', 'image', 'video', 'speech']),
  stage: z.enum([...helperStages, ...scriptStages, 'voice']).optional(),
  prompt: z.string().default(''),
  work: z.string().default(''),
  choice: z.string().default(''),
  refs: z
    .array(z.object({ id: z.string(), mime: z.string(), size: z.number() }))
    .max(4)
    .default([]),
  voice: z.string().optional(),
  size: z.string().optional(),
  seconds: z.string().optional(),
  quality: z.string().optional(),
  count: z.number().int().min(1).max(4).optional(),
  variants: z.number().int().min(1).max(8).optional(),
  detail: z.enum(['brief', 'standard', 'detailed']).optional(),
  fields: z.enum(['preserve', 'rewrite']).optional(),
  safe: z.boolean().optional(),
  useRefs: z.boolean().optional(),
  run: z
    .object({ signature: z.string(), ids: z.array(z.string()).max(8) })
    .optional(),
})
const graph = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string(),
        position: z.object({ x: z.number(), y: z.number() }),
        data: step,
      })
    )
    .max(canvasLimit)
    .default([]),
  edges: z
    .array(z.object({ id: z.string(), source: z.string(), target: z.string() }))
    .max(edgeLimit)
    .default([]),
  drama: z.unknown().optional(),
})
export type CanvasNode = z.infer<typeof graph>['nodes'][number]
export type CanvasNodeData = CanvasNode['data']
export type CanvasEdge = z.infer<typeof graph>['edges'][number]
export type Canvas = { nodes: CanvasNode[]; edges: CanvasEdge[]; drama?: Drama }

export function nodeStage(data: CanvasNodeData): CanvasStage {
  if (data.stage) return data.stage
  if (data.kind === 'speech') return 'voice'
  if (data.kind === 'text') return 'rewrite'
  return data.kind
}

export function isScriptStage(id: CanvasStage): id is ScriptStage {
  return scriptStages.some((stage) => stage === id)
}

export function isInput(stage: CanvasStage) {
  return stage === 'upload' || stage === 'prompt'
}

export function readCanvas(raw: string): Canvas {
  const { nodes, edges, drama } = graph.parse(JSON.parse(raw))
  const unique = [...new Map(nodes.map((node) => [node.id, node])).values()]
  const ids = new Set(unique.map(({ id }) => id))
  return {
    nodes: unique,
    edges: edges.filter(
      ({ source, target }) => ids.has(source) && ids.has(target)
    ),
    drama: drama ? readDrama(JSON.stringify(drama), '', '') : undefined,
  }
}

export function newCanvasNode(
  stage: CanvasStage,
  title: string,
  position: CanvasNode['position'],
  options?: Partial<CanvasNodeData>
): CanvasNode {
  const kind: Kind =
    stageKinds[stage as keyof typeof stageKinds] ??
    (stage === 'voice' ? 'speech' : 'text')
  return {
    id: crypto.randomUUID(),
    position,
    data: {
      title,
      label: title,
      kind,
      stage,
      prompt: '',
      work: '',
      choice: '',
      refs: [],
      ...options,
    },
  }
}

export function outgoing(canvas: Canvas, start: string) {
  const ids = new Set([start])
  for (const id of ids) {
    for (const edge of canvas.edges) {
      if (edge.source === id) ids.add(edge.target)
    }
  }
  return ids
}

export function canvasOrder(canvas: Canvas) {
  const ordered: string[] = []
  const remaining = new Set(canvas.nodes.map(({ id }) => id))
  while (remaining.size) {
    const ready = [...remaining].filter(
      (id) =>
        !canvas.edges.some(
          (edge) => edge.target === id && remaining.has(edge.source)
        )
    )
    if (!ready.length) return undefined
    for (const id of ready) {
      ordered.push(id)
      remaining.delete(id)
    }
  }
  return ordered
}

export function connectCanvas(canvas: Canvas, source: string, target: string) {
  if (
    canvas.edges.length >= edgeLimit ||
    outgoing(canvas, target).has(source)
  ) {
    return false
  }
  const from = canvas.nodes.find(({ id }) => id === source)
  const to = canvas.nodes.find(({ id }) => id === target)
  if (
    !from ||
    !to ||
    canvas.edges.some(
      (edge) => edge.source === source && edge.target === target
    )
  ) {
    return false
  }
  const start = nodeStage(from.data)
  const end = nodeStage(to.data)
  if (isInput(end)) return false
  if (isScriptStage(end)) {
    return start !== 'voice' && dependencies[end].some((id) => id === start)
  }
  return (
    !isScriptStage(start) ||
    start === 'script' ||
    start === 'images' ||
    start === 'assets'
  )
}

export function arrangeCanvas(canvas: Canvas, height: (id: string) => number) {
  const levels = new Map<string, number>()
  const offsets = new Map<number, number>()
  const positions = new Map<string, CanvasNode['position']>()
  for (const id of canvasOrder(canvas) ?? []) {
    const col = Math.max(
      0,
      ...canvas.edges
        .filter((edge) => edge.target === id)
        .map(({ source }) => (levels.get(source) ?? -1) + 1)
    )
    const y = offsets.get(col) ?? 0
    positions.set(id, { x: col * 410, y })
    levels.set(id, col)
    offsets.set(col, y + height(id) + 48)
  }
  return canvas.nodes.map((node) => ({
    ...node,
    position: positions.get(node.id) ?? node.position,
  }))
}

export function canvasDrama(canvas: Canvas): Drama {
  const drama = canvas.drama ?? newDrama()
  const graphStages = new Map(
    canvas.nodes.map(({ id, data }) => [id, nodeStage(data)])
  )
  return {
    ...drama,
    nodes: scriptStages.flatMap((id) =>
      canvas.nodes.some(({ data }) => nodeStage(data) === id)
        ? [{ id, position: { x: 0, y: 0 } }]
        : []
    ),
    edges: canvas.edges.flatMap((edge) => {
      const source = graphStages.get(edge.source)
      const target = graphStages.get(edge.target)
      return source &&
        source !== 'voice' &&
        target &&
        isScriptStage(target) &&
        dependencies[target].includes(source)
        ? [{ source, target }]
        : []
    }),
  }
}

export function canvasModels(catalog: Catalog, data: CanvasNodeData) {
  return catalog.models.filter((model) => model.kind === data.kind)
}

export function canvasModel(catalog: Catalog, data: CanvasNodeData) {
  const choices = canvasModels(catalog, data)
  return data.choice
    ? choices.find((model) => choiceKey(model) === data.choice)
    : choices[0]
}
