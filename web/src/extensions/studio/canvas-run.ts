import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import {
  studio,
  type Catalog,
  type Generation,
  type Profile,
  type Work,
} from './api'
import {
  canvasDrama,
  canvasModel,
  canvasOrder,
  isInput,
  isScriptStage,
  nodeStage,
  outgoing,
  type Canvas,
  type CanvasNodeData,
} from './canvas-state'
import {
  completedWork,
  estimateDrama,
  signature,
  stageModels,
  useDramaRunner,
} from './drama-run'
import { missingConnection, modelJSON } from './drama-state'
import { choiceKey, useStudioGenerate } from './hooks'
import { supportedVideoModes, videoModes } from './video-modes'

const variants = z.array(z.string().trim().min(1)).min(1).max(8)
const isMissing = (error: unknown) =>
  (error as { response?: { status?: number } })?.response?.status === 404

function canvasVideoMode(profile: Profile, references: number) {
  const supported = supportedVideoModes(profile)
  return [...videoModes]
    .reverse()
    .find(
      (mode) =>
        supported.includes(mode.id) &&
        mode.references <= references &&
        (mode.references > 0 || references === 0)
    )
}

export function canvasRunIds(
  canvas: Canvas,
  id?: string,
  downstream = false,
  includeInputs = true
) {
  let selected: Set<string> | undefined
  if (id) selected = downstream ? outgoing(canvas, id) : new Set([id])
  if (selected && includeInputs) {
    for (const key of selected) {
      for (const edge of canvas.edges) {
        if (edge.target === key) selected.add(edge.source)
      }
    }
  }
  return canvasOrder(canvas)?.filter((key) => {
    const node = canvas.nodes.find((entry) => entry.id === key)
    return (
      node && !isInput(nodeStage(node.data)) && (!selected || selected.has(key))
    )
  })
}

export function canvasRunEstimate(canvas: Canvas, ids: string[]) {
  const drama = canvas.drama
  return ids.reduce((calls, id) => {
    const node = canvas.nodes.find((node) => node.id === id)
    if (!node) return calls
    const stage = nodeStage(node.data)
    if (isScriptStage(stage)) {
      if (!drama) return calls
      if (stage === 'assets') return calls + Math.max(drama.assets.length, 12)
      if (stage === 'images' || stage === 'videos' || stage === 'speech') {
        if (stage === 'speech' && !drama.models.speech) return calls
        return calls + Math.max(drama.shotCount, drama.shots.length)
      }
      return calls + (estimateDrama(drama, [stage])[0]?.count ?? 0)
    }
    if (stage === 'image' || stage === 'video') {
      return (
        calls +
        Math.max(
          1,
          ...canvas.edges
            .filter((edge) => edge.target === id)
            .map(({ source }) => {
              const parent = canvas.nodes.find(
                (node) => node.id === source
              )?.data
              return parent && nodeStage(parent) === 'rewrite'
                ? (parent.variants ?? (parent.stage ? 4 : 1))
                : 1
            })
        )
      )
    }
    return calls + 1
  }, 0)
}

function storedIds(data: CanvasNodeData) {
  return data.run?.ids ?? (data.work ? [data.work] : [])
}

function promptsFromWork(data: CanvasNodeData, work: Work) {
  if (!work.text) return []
  if (data.stage === 'rewrite' && (data.variants ?? 4) > 1) {
    const parsed = variants.parse(modelJSON(work.text))
    if (parsed.length !== (data.variants ?? 4)) {
      throw new Error('Unexpected prompt count')
    }
    return parsed
  }
  return [work.text]
}

export function useCanvasRunner(catalog: Catalog) {
  const { t, i18n } = useTranslation()
  const generate = useStudioGenerate()
  const runDrama = useDramaRunner(catalog)
  return async function run({
    initial,
    ids,
    refresh,
    name,
    persist,
    onStage,
  }: {
    initial: Canvas
    ids: string[]
    refresh: Set<string>
    name: string
    persist: (value: Canvas) => Promise<void>
    onStage: (id: string) => void
  }) {
    let graph = initial
    const works = new Map<string, Work>()
    const language = i18n.resolvedLanguage ?? i18n.language
    const planned = new Set(ids)
    const remember = async (next: Canvas) => {
      graph = next
      await persist(next)
    }
    async function load(id: string) {
      const cached = works.get(id)
      if (cached) return cached
      const work = await completedWork(await studio.work(id))
      works.set(id, work)
      return work
    }
    function readText(source: CanvasNodeData, work: Work) {
      try {
        return promptsFromWork(source, work)
      } catch {
        throw new Error(
          t(
            'The model did not return the requested prompt variants. Use Run without cache to retry.'
          )
        )
      }
    }
    function sources(id: string) {
      return graph.edges
        .filter((edge) => edge.target === id)
        .flatMap(({ source }) => {
          const node = graph.nodes.find((node) => node.id === source)
          return node ? [node] : []
        })
    }
    async function inputs(id: string) {
      const text: string[] = []
      const batches: string[][] = []
      const images: string[] = []
      for (const node of sources(id)) {
        const data = node.data
        const stage = nodeStage(data)
        if (isInput(stage)) {
          if (stage === 'prompt' && data.prompt.trim()) text.push(data.prompt)
          if (stage === 'upload') images.push(...data.refs.map(({ id }) => id))
          continue
        }
        const output = isScriptStage(stage)
          ? Object.entries(graph.drama?.runs ?? {}).flatMap(([key, run]) =>
              key === stage || key.startsWith(`${stage}:`) ? [run.id] : []
            )
          : storedIds(data)
        if (!output.length) {
          throw new Error(t('Wait for connected steps to finish'))
        }
        for (const workId of output) {
          const work = await load(workId)
          if (work.status !== 'completed') {
            throw new Error(t('A connected step has no usable result'))
          }
          const result = readText(data, work)
          if (result.length > 1) batches.push(result)
          else text.push(...result)
          images.push(
            ...(work.media ?? [])
              .filter(({ mime }) => mime.startsWith('image/'))
              .map(({ id }) => id)
          )
        }
      }
      return { text, batches, images }
    }

    for (const node of graph.nodes.filter(({ id }) => planned.has(id))) {
      const { data, id } = node
      const stage = nodeStage(data)
      if (isScriptStage(stage)) {
        const drama = canvasDrama(graph)
        if (missingConnection(drama, stage)) {
          throw new Error(t('Connect the required input node before running'))
        }
        if (stage === 'film') {
          if (!catalog.compose) {
            throw new Error(t('Video composition is unavailable'))
          }
        } else if (
          (stage !== 'speech' || drama.models.speech) &&
          !stageModels(catalog, drama, stage).some(
            (choice) =>
              !drama.models[stage] || choiceKey(choice) === drama.models[stage]
          )
        ) {
          throw new Error(
            `${data.title}: ${t('Select an available model for each step')}`
          )
        }
        continue
      }
      const model = canvasModel(catalog, data)
      if (!model) {
        throw new Error(
          `${data.title}: ${t('Select an available model for each step')}`
        )
      }
      const parents = sources(id)
      const referenceIds = new Set(data.refs.map(({ id }) => id))
      let possibleGeneratedImages = 0
      let requiredGeneratedImages = 0
      if (data.useRefs !== false || stage === 'vision') {
        for (const parent of parents) {
          const input = parent.data
          const sourceStage = nodeStage(input)
          if (sourceStage === 'upload') {
            for (const { id } of input.refs) referenceIds.add(id)
          } else if (sourceStage === 'images' || sourceStage === 'assets') {
            possibleGeneratedImages += 2
          } else if (sourceStage === 'image') {
            const batches = canvasRunEstimate(graph, [parent.id])
            possibleGeneratedImages += (input.count ?? 1) * batches
            requiredGeneratedImages++
          }
        }
      }
      const possibleReferences = referenceIds.size + possibleGeneratedImages
      const canSupplyText =
        data.prompt.trim() ||
        parents.some(({ id, data }) =>
          nodeStage(data) === 'prompt'
            ? data.prompt.trim()
            : ['text', 'vision'].includes(data.kind) &&
              nodeStage(data) !== 'upload' &&
              (planned.has(id) ||
                storedIds(data).length ||
                isScriptStage(nodeStage(data)))
        )
      if (stage === 'vision' && (!possibleReferences || !model.references)) {
        throw new Error(`${data.title}: ${t('Add a reference image')}`)
      }
      if (
        stage !== 'vision' &&
        !canSupplyText &&
        !(stage === 'video' && possibleReferences)
      ) {
        throw new Error(`${data.title}: ${t('Enter a prompt')}`)
      }
      if (
        stage === 'video' &&
        ![0, 1, 2].some(
          (count) =>
            count >=
              Math.min(
                2,
                Math.max(referenceIds.size, requiredGeneratedImages)
              ) &&
            count <= possibleReferences &&
            canvasVideoMode(model, count)
        )
      ) {
        throw new Error(`${data.title}: ${t('Unsupported model parameters')}`)
      }
      if (stage === 'image' && possibleReferences && !model.references) {
        throw new Error(`${data.title}: ${t('Unsupported model parameters')}`)
      }
      if (
        [
          ['size', model.sizes],
          ['quality', model.qualities],
          ['seconds', model.seconds],
          ['voice', model.voices],
        ].some(([key, options]) => {
          const selected = data[key as 'size' | 'quality' | 'seconds' | 'voice']
          return (
            selected && !(options as string[] | undefined)?.includes(selected)
          )
        }) ||
        (data.count ?? 1) > (model.max_images ?? 1)
      ) {
        throw new Error(`${data.title}: ${t('Unsupported model parameters')}`)
      }
    }

    for (const id of ids) {
      const node = graph.nodes.find((node) => node.id === id)
      if (!node) continue
      const { data } = node
      const stage = nodeStage(data)
      const force = refresh.has(id)
      onStage(id)
      if (isScriptStage(stage)) {
        const drama = canvasDrama(graph)
        if (stage === 'script') {
          const upstream = await inputs(id)
          drama.helpers = { ...drama.helpers }
          drama.edges = drama.edges.filter(({ target }) => target !== 'script')
          if (upstream.text.length || upstream.batches.length) {
            drama.helpers.prompt = {
              prompt: [...upstream.text, ...upstream.batches.flat()]
                .join('\n')
                .slice(0, 4000),
              refs: [],
            }
            drama.edges.push({ source: 'prompt', target: 'script' })
          }
        }
        await runDrama({
          initial: drama,
          ids: [stage],
          force,
          name,
          onStage: () => undefined,
          persist: (next) => remember({ ...graph, drama: next }),
        })
        continue
      }
      const model = canvasModel(catalog, data)
      if (!model) throw new Error(t('No eligible models'))
      const upstream = await inputs(id)
      const allImages = [
        ...new Set([
          ...data.refs.map(({ id }) => id),
          ...(data.useRefs === false && stage !== 'vision'
            ? []
            : upstream.images),
        ]),
      ]
      let references = allImages.slice(0, model.references ?? 0)
      if (stage === 'vision' && !references.length) {
        throw new Error(t('Add a reference image'))
      }
      if (stage === 'video') {
        const mode = canvasVideoMode(model, allImages.length)
        if (!mode) throw new Error(t('Unsupported model parameters'))
        references = allImages.slice(0, mode.references)
      }
      const count = data.variants ?? 4
      let instruction = ''
      if (data.stage === 'vision') {
        const detail = {
          brief: 'brief',
          standard: 'standard',
          detailed: 'highly detailed',
        }[data.detail ?? 'standard']
        instruction = `Describe the reference images as a ${detail} image-generation prompt in ${language}.`
      }
      if (data.stage === 'rewrite') {
        instruction = [
          `Write ${count} distinct image-generation prompt${count === 1 ? '' : 's'} in ${language}.`,
          data.fields === 'rewrite'
            ? 'You may change the composition and style.'
            : 'Preserve the subject, key details and requested constraints.',
          data.safe !== false
            ? 'Keep the result suitable for a general audience.'
            : '',
          count > 1
            ? `Return only a JSON array of exactly ${count} non-empty strings.`
            : 'Return only the rewritten prompt.',
        ]
          .filter(Boolean)
          .join(' ')
      }
      if (data.stage === 'note') {
        instruction = `Write an illustrated social post in ${language} with a title, body, image suggestions and tags.`
      }
      const longest = Math.max(
        1,
        ...upstream.batches.map((batch) => batch.length)
      )
      const batchSize = stage === 'image' || stage === 'video' ? longest : 1
      const prompts = Array.from({ length: batchSize }, (_, i) =>
        [
          instruction,
          data.prompt,
          ...upstream.text,
          ...(batchSize > 1
            ? upstream.batches.map((batch) =>
                batch.length === batchSize ? batch[i] : batch.join('\n\n')
              )
            : upstream.batches.flat()),
        ]
          .filter((part) => part.trim())
          .join('\n\n')
          .slice(0, 12000)
      )
      if (prompts.some((prompt) => !prompt.trim())) {
        if (stage !== 'video' || !references.length) {
          throw new Error(t('Enter a prompt'))
        }
        prompts.fill('Animate the reference with natural, continuous movement.')
      }
      const options: Partial<Generation> = {
        references,
        size: data.size || undefined,
        quality: data.quality || undefined,
        seconds: data.seconds || undefined,
        count: stage === 'image' ? (data.count ?? 1) : undefined,
        voice: stage === 'voice' ? data.voice || model.voices?.[0] : undefined,
      }
      const hash = await signature([
        choiceKey(model),
        model.operation,
        prompts,
        options,
      ])
      const reusable = !force && hash === data.run?.signature
      if (!reusable) {
        for (const workID of storedIds(data)) {
          const previous = await studio.work(workID).catch((error) => {
            if (!isMissing(error)) throw error
            return undefined
          })
          if (
            previous &&
            ['running', 'queued', 'archiving'].includes(previous.status)
          ) {
            throw new Error(t('Wait for connected steps to finish'))
          }
        }
      }
      const runIds = reusable ? [...(data.run?.ids ?? [])] : []
      for (const [index, prompt] of prompts.entries()) {
        const workID = runIds[index] ?? crypto.randomUUID()
        const previous = runIds[index]
          ? await load(workID).catch((error) => {
              if (!isMissing(error)) throw error
              return undefined
            })
          : undefined
        if (previous) {
          if (previous.status !== 'completed') {
            throw new Error(
              t('The previous run failed. Use Run without cache to retry.')
            )
          }
          readText(data, previous)
          continue
        }
        runIds[index] = workID
        await remember({
          ...graph,
          nodes: graph.nodes.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  data: {
                    ...data,
                    work: runIds[0],
                    run: { ids: [...runIds], signature: hash },
                  },
                }
              : entry
          ),
        })
        const work = await completedWork(
          await generate(model, 'canvas', prompt, { ...options, id: workID })
        )
        if (work.status !== 'completed') {
          throw new Error(t('A connected step has no usable result'))
        }
        works.set(work.id, work)
        readText(data, work)
      }
    }
  }
}
