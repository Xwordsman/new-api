import { useTranslation } from 'react-i18next'

import {
  studio,
  type Catalog,
  type Choice,
  type Clip,
  type Generation,
  type Work,
} from './api'
import {
  dependencies,
  mergeScriptAssets,
  missingConnection,
  parseShots,
  storyboardScript,
  type Drama,
  type Stage,
} from './drama-state'
import { choiceKey, useStudioGenerate } from './hooks'
import { aspectRatio } from './image-options'
import { supportedVideoModes } from './video-modes'
import { videoSize } from './video-options'

export const helperKinds = {
  vision: 'vision',
  rewrite: 'text',
  note: 'text',
  image: 'image',
  video: 'video',
} as const
export const stageKinds = {
  ...helperKinds,
  script: 'text',
  shots: 'text',
  assets: 'image',
  images: 'image',
  videos: 'video',
  speech: 'speech',
} as const
type ModelStage = keyof typeof stageKinds

export function stageModels(catalog: Catalog, data: Drama, id: ModelStage) {
  return catalog.models.filter(
    (choice) =>
      choice.kind === stageKinds[id] &&
      (id !== 'videos' ||
        (data.videoMode === 'references'
          ? choice.reference_video &&
            (!choice.sizes?.length ||
              dramaVideoSizes(choice, data.videoMode).length > 0)
          : supportedVideoModes(choice).includes('image')))
  )
}

export function selectedModel(catalog: Catalog, data: Drama, id: ModelStage) {
  const choices = stageModels(catalog, data, id)
  const key = data.models[id]
  if (key) return choices.find((choice) => choiceKey(choice) === key)
  return id === 'speech' ? undefined : choices[0]
}

export function dramaPrompt(
  data: Drama,
  id: Stage,
  language: string,
  upstream: string[] = []
) {
  if (id === 'script') {
    const idea = data.edges.some(
      (edge) => edge.source === 'idea' && edge.target === 'script'
    )
      ? data.idea
      : ''
    return `Write a vertical short drama in ${language}. Return only JSON: {"characters":[{"name":"","description":""}],"locations":[{"name":"","description":""}],"episodes":[{"title":"","script":""}]}. Include at most 6 characters and 6 locations. Use consistent names, scene actions, dialogue and a strong ending. Keep the entire JSON under 7500 characters.\nEpisodes: ${data.episodes}; target seconds per episode: ${data.episodeSeconds}; visual style: ${data.style}; genre: ${data.genre}; creativity (0–2): ${data.scriptTemperature}.\nStory and instructions:\n${[idea, ...upstream, data.synopsis, data.scriptNotes].filter(Boolean).join('\n')}`.slice(
      0,
      12000
    )
  }
  if (id === 'shots') {
    return `Create a storyboard for episode ${data.episode} of the script, in ${language}. Return only JSON: {"shots":[{"image":"visual framing and image prompt","motion":"action and camera movement","caption":"spoken dialogue or empty","speaker":"exact character name or empty","characters":["exact character name"],"location":"exact location name or empty","seconds":${data.shotSeconds}}]}. Exactly ${data.shotCount} shots at ${data.shotRatio}. Each seconds value must be an integer, normally ${data.shotSeconds}. Keep names consistent with the script. Prefer concise prompts. Creativity (0–2): ${data.shotTemperature}.\nNotes: ${data.shotNotes}\nScript:\n${storyboardScript(data)}`
  }
  if (id === 'idea') return data.idea
  if (id === 'assets') {
    return [data.characterPrefix, data.locationPrefix]
      .filter(Boolean)
      .join('\n')
  }
  if (id === 'images') return data.imagePrefix
  if (id === 'videos') return data.videoNotes
  if (id === 'speech') {
    return data.shots
      .map(({ caption }) => caption)
      .filter(Boolean)
      .join('\n')
  }
  if (id === 'film') return ''
  const instructions = {
    vision: `Describe the images in ${language} as a detailed image-generation prompt.`,
    rewrite: `Rewrite the supplied prompt in ${language} with concrete composition, lighting and style. Return only the revised prompt.`,
    note: `Write a concise social-media note in ${language} with a title, body and relevant tags.`,
    upload: '',
    prompt: '',
    image: '',
    video: '',
  }
  return [instructions[id], data.helpers[id]?.prompt, ...upstream]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 12000)
}

export function imageDimensions(
  choice: Choice | undefined,
  preferred: string,
  byRatio: boolean
) {
  const sizes = choice?.sizes ?? []
  if (byRatio) return sizes.find((size) => aspectRatio(size) === preferred)
  return sizes.includes(preferred) ? preferred : undefined
}

export function dramaVideoSize(choice: Choice | undefined, data: Drama) {
  return dramaVideoSizes(choice, data.videoMode).find((value) => {
    const size = videoSize(value)
    return (
      size.ratio === data.videoRatio && size.resolution === data.videoResolution
    )
  })
}

export function dramaVideoSizes(
  choice: Choice | undefined,
  mode: Drama['videoMode']
) {
  return (choice?.sizes ?? []).filter(
    (value) =>
      mode !== 'references' ||
      ['480P', '720P'].includes(videoSize(value).resolution)
  )
}

export function estimateDrama(data: Drama, ids: Stage[], force = false) {
  const shotCount =
    ids.includes('shots') && (force || !data.shots.length)
      ? data.shotCount
      : data.shots.length || data.shotCount
  const assets = data.assets.filter(
    (item) => item.description.trim() && !item.refs.length
  ).length
  return ids.map((id) => {
    let count = 0
    if (id in helperKinds || id === 'script' || id === 'shots') count = 1
    if (id === 'assets') count = assets
    if (
      id === 'images' ||
      id === 'videos' ||
      (id === 'speech' && data.models.speech)
    ) {
      count = shotCount
    }
    return { id, count }
  })
}

const pending = new Set<Work['status']>(['running', 'queued', 'archiving'])

export async function completedWork(initial: Work) {
  let work = initial
  const deadline = Date.now() + 30 * 60_000
  while (pending.has(work.status) && Date.now() < deadline) {
    if (work.status !== 'running') {
      work = await studio.archive(work.id, AbortSignal.timeout(200_000))
    }
    if (!pending.has(work.status)) break
    await new Promise((resolve) => setTimeout(resolve, 8_000))
    work = await studio.work(work.id)
  }
  return work
}

export async function signature(input: unknown) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(input))
  )
  return Array.from(new Uint8Array(bytes), (value) =>
    value.toString(16).padStart(2, '0')
  ).join('')
}

export function useDramaRunner(catalog: Catalog) {
  const { t, i18n } = useTranslation()
  const generate = useStudioGenerate()

  return async function execute({
    initial,
    ids,
    force,
    name,
    persist,
    onStage,
  }: {
    initial: Drama
    ids: Stage[]
    force: boolean
    name: string
    persist: (value: Drama) => Promise<void>
    onStage: (stage: Stage) => void
  }) {
    let data = initial
    const language = i18n.resolvedLanguage ?? i18n.language
    const save = async (next: Drama) => {
      data = next
      await persist(next)
    }
    const connected = (source: Stage, target: Stage) =>
      data.edges.some(
        (edge) => edge.source === source && edge.target === target
      )
    const works = new Map<string, Work>()
    const load = async (id: string) => {
      let work = works.get(id)
      if (!work) {
        work = await completedWork(await studio.work(id))
        works.set(id, work)
      }
      return work
    }
    const inputs = async (target: Stage) => {
      const text: string[] = []
      const images: string[] = []
      for (const source of dependencies[target].filter((source) =>
        connected(source, target)
      )) {
        if (source === 'idea') continue
        if (source === 'upload' || source === 'prompt') {
          const entry = data.helpers[source]
          if (entry?.prompt.trim()) text.push(entry.prompt)
          if (entry?.refs.length) images.push(...entry.refs.map(({ id }) => id))
        } else {
          const id = data.runs[source]?.id
          if (!id) throw new Error(t('Wait for connected steps to finish'))
          const work = await load(id)
          if (work.status !== 'completed') {
            throw new Error(t('A connected step has no usable result'))
          }
          if (work.text) text.push(work.text)
          images.push(
            ...(work.media ?? [])
              .filter(({ mime }) => mime.startsWith('image/'))
              .map(({ id }) => id)
          )
        }
      }
      return { text, images }
    }
    const media = async (key: string, type: string) => {
      const id = data.runs[key]?.id
      if (!id) return undefined
      try {
        const work = await load(id)
        return work.status === 'completed'
          ? work.media?.find((item) => item.mime.startsWith(`${type}/`))
          : undefined
      } catch (error) {
        if (
          (error as { response?: { status?: number } }).response?.status !== 404
        ) {
          throw error
        }
        return undefined
      }
    }
    const remember = (key: string, id: string, hash: string) =>
      save({ ...data, runs: { ...data.runs, [key]: { id, signature: hash } } })
    async function invoke(
      key: string,
      choice: Choice,
      prompt: string,
      options: Partial<Generation> = {}
    ) {
      const hash = await signature([choiceKey(choice), prompt, options])
      const previous = data.runs[key]
      let id: string = crypto.randomUUID()
      if (previous) {
        try {
          const cached = await load(previous.id)
          if (pending.has(cached.status)) {
            throw new Error(t('Wait for connected steps to finish'))
          }
          if (!force && (!previous.signature || previous.signature === hash)) {
            if (cached.status === 'completed') {
              return { work: cached, reused: true }
            }
            throw new Error(
              t('The previous run failed. Use Run without cache to retry.')
            )
          }
        } catch (error) {
          if (
            (error as { response?: { status?: number } }).response?.status !==
            404
          ) {
            throw error
          }
          if (!force && previous.signature === hash) id = previous.id
        }
      }
      // Save the request ID first so a refresh can retrieve a submitted job
      // without charging twice for the same input.
      await remember(key, id, hash)
      const work = await completedWork(
        await generate(choice, 'comic', prompt, { ...options, id })
      )
      if (work.status !== 'completed') {
        throw new Error(t('A connected step has no usable result'))
      }
      works.set(work.id, work)
      return { work, reused: false }
    }

    for (const id of ids) {
      if (id === 'speech' && !data.models.speech) continue
      if (missingConnection(data, id)) {
        throw new Error(t('Connect the required input node before running'))
      }
      if (id === 'film' && !catalog.compose) {
        throw new Error(t('Video composition is unavailable'))
      }
      if (
        id === 'assets' &&
        !connected('script', id) &&
        !data.assets.some(
          (item) => item.description.trim() && !item.refs.length
        )
      ) {
        continue
      }
      if (id in stageKinds && !selectedModel(catalog, data, id as ModelStage)) {
        throw new Error(t('Select an available model for each step'))
      }
      const choice =
        id in stageKinds
          ? selectedModel(catalog, data, id as ModelStage)
          : undefined
      if (id === 'assets' || id === 'images') {
        const key = id === 'assets' ? 'assetSize' : 'imageSize'
        if (
          choice?.sizes?.length &&
          !imageDimensions(
            choice,
            data[key],
            data[id === 'assets' ? 'assetSizing' : 'imageSizing'] === 'ratio'
          )
        ) {
          throw new Error(t('Select an image size supported by the model'))
        }
      }
      if (id === 'videos' && choice) {
        if (choice.sizes?.length && !dramaVideoSize(choice, data)) {
          throw new Error(t('Unsupported model parameters'))
        }
        let seconds = data.shots.map((shot) => shot.seconds)
        if (ids.includes('shots')) seconds = [data.shotSeconds]
        if (data.videoSeconds) seconds = [data.videoSeconds]
        if (
          choice.seconds?.length &&
          seconds.some((value) => !choice.seconds?.includes(String(value)))
        ) {
          throw new Error(
            t('The model does not support the selected shot duration')
          )
        }
      }
    }

    for (const id of ids) {
      onStage(id)
      const model =
        id in stageKinds
          ? selectedModel(catalog, data, id as ModelStage)
          : undefined
      if (
        model &&
        (id === 'vision' ||
          id === 'rewrite' ||
          id === 'note' ||
          id === 'image' ||
          id === 'video')
      ) {
        const upstream = await inputs(id)
        const entry = data.helpers[id]
        const refs = [
          ...new Set([
            ...(entry?.refs ?? []).map(({ id }) => id),
            ...upstream.images,
          ]),
        ]
        const modes = supportedVideoModes(model)
        const limit =
          id === 'video'
            ? Number(modes.includes('image'))
            : (model.references ?? 0)
        if (
          (id === 'vision' || (id === 'video' && !modes.includes('text'))) &&
          (!refs.length || !limit)
        ) {
          throw new Error(t('Add a reference image'))
        }
        if (
          id !== 'vision' &&
          !entry?.prompt.trim() &&
          !upstream.text.some((value) => value.trim())
        ) {
          throw new Error(t('Enter a prompt'))
        }
        await invoke(
          id,
          model,
          dramaPrompt(data, id, language, upstream.text),
          {
            size: model.sizes?.includes(entry?.size ?? '')
              ? entry?.size
              : undefined,
            seconds: model.seconds?.includes(entry?.seconds ?? '')
              ? entry?.seconds
              : undefined,
            references: refs.slice(0, limit),
          }
        )
      }
      if (id === 'script' && model) {
        const upstream = await inputs(id)
        if (
          !(connected('idea', id) && data.idea.trim()) &&
          !data.synopsis.trim() &&
          !upstream.text.some((value) => value.trim())
        ) {
          throw new Error(t('Enter a story idea'))
        }
        const { work, reused } = await invoke(
          id,
          model,
          dramaPrompt(data, id, language, upstream.text)
        )
        if (!work.text?.trim()) {
          throw new Error(t('A connected step has no usable result'))
        }
        if (!reused || !data.script.trim()) {
          await save({ ...data, script: work.text.slice(0, 8500) })
        }
      }
      if (id === 'shots' && model) {
        if (!storyboardScript(data).trim()) {
          throw new Error(t('Run the script node or enter a script first'))
        }
        const { work, reused } = await invoke(
          id,
          model,
          dramaPrompt(data, id, language)
        )
        if (!reused || !data.shots.length) {
          let shots: Drama['shots']
          try {
            shots = parseShots(work.text ?? '', data.shots, data.shotCount)
          } catch {
            throw new Error(
              t(
                'The model did not return a valid storyboard. Edit the prompt or run without cache.'
              )
            )
          }
          const currentKeys = new Set(shots.map((shot) => shot.id))
          const runs = Object.fromEntries(
            Object.entries(data.runs).filter(([key]) => {
              const [stage, id] = key.split(':')
              return (
                !['images', 'videos', 'speech'].includes(stage) ||
                currentKeys.has(id)
              )
            })
          )
          await save({ ...data, shots, runs })
        }
      }
      if (id === 'assets') {
        if (data.mergeAssets && connected('script', id)) {
          await save({ ...data, assets: mergeScriptAssets(data) })
        }
        const size = imageDimensions(
          model,
          data.assetSize,
          data.assetSizing === 'ratio'
        )
        for (const item of data.assets) {
          if (item.refs.length || !item.description.trim() || !model) continue
          const prefix =
            item.type === 'character'
              ? data.characterPrefix ||
                t(
                  'Full-body front-view character reference, plain white background, no text'
                )
              : data.locationPrefix ||
                t('Location concept art, no people, no text')
          await invoke(
            `assets:${item.id}`,
            model,
            [prefix, data.style, item.name, item.description]
              .filter(Boolean)
              .join('\n'),
            { size }
          )
        }
      }
      if (id === 'images' || id === 'videos' || (id === 'speech' && model)) {
        if (!data.shots.length) throw new Error(t('Create a storyboard first'))
        if (!model) throw new Error(t('No eligible models'))
        const videoSize =
          id === 'videos' ? dramaVideoSize(model, data) : undefined
        if (id === 'videos' && model.sizes?.length && !videoSize) {
          throw new Error(t('Unsupported model parameters'))
        }
        for (const shot of data.shots) {
          const key = `${id}:${shot.id}`
          const matching = connected('assets', id)
            ? data.assets.filter(
                (asset) =>
                  asset.name.trim() &&
                  (asset.type === 'character'
                    ? shot.characters.includes(asset.name) ||
                      shot.speaker === asset.name
                    : asset.name === shot.location)
              )
            : []
          if (id === 'speech') {
            if (!shot.caption.trim()) continue
            const preferred =
              matching.find(
                (asset) =>
                  asset.type === 'character' && asset.name === shot.speaker
              )?.voice || data.voice
            const voice = model.voices?.includes(preferred)
              ? preferred
              : model.voices?.[0]
            if (!voice) throw new Error(t('No eligible models'))
            await invoke(key, model, shot.caption, { voice, speed: data.speed })
            continue
          }
          const refs: string[] = []
          const includeRefs =
            id === 'images'
              ? data.imageRefs
              : data.videoRefs && data.videoMode === 'references'
          if (includeRefs) {
            for (const asset of matching.slice(
              0,
              Math.min(data.maxRefs, model.references ?? 0)
            )) {
              const ref =
                asset.refs[0] ?? (await media(`assets:${asset.id}`, 'image'))
              if (ref) refs.push(ref.id)
            }
          }
          if (id === 'images') {
            if (!shot.image.trim()) throw new Error(t('Enter a prompt'))
            const size = imageDimensions(
              model,
              data.imageSize,
              data.imageSizing === 'ratio'
            )
            await invoke(
              key,
              model,
              [
                data.imagePrefix,
                data.style,
                shot.image,
                ...matching.map((asset) => asset.description),
              ]
                .filter(Boolean)
                .join('\n'),
              { size, references: refs }
            )
          } else {
            const image = await media(`images:${shot.id}`, 'image')
            if (!image) throw new Error(t('Create the scene images first'))
            const seconds = String(data.videoSeconds || shot.seconds)
            if (model.seconds?.length && !model.seconds.includes(seconds)) {
              throw new Error(
                t('The model does not support the selected shot duration')
              )
            }
            const references =
              data.videoMode === 'image'
                ? [image.id]
                : [...new Set([image.id, ...refs])].slice(
                    0,
                    model.references ?? 0
                  )
            const motion = [
              shot.motion,
              data.videoNotes,
              data.videoMode === 'image' && data.videoRefs
                ? matching
                    .map((asset) => asset.description)
                    .filter(Boolean)
                    .join('\n')
                : '',
            ]
              .filter(Boolean)
              .join('\n')
            await invoke(key, model, motion || shot.image, {
              size: videoSize,
              seconds: model.seconds?.length ? seconds : undefined,
              references,
              video_mode:
                data.videoMode === 'references' ? 'references' : undefined,
            })
          }
        }
      }
      if (id === 'film') {
        const clips: Clip[] = []
        for (const shot of data.shots) {
          const video = await media(`videos:${shot.id}`, 'video')
          if (!video && data.skipMissing) continue
          if (!video) {
            throw new Error(t('Wait for all scene videos before composing'))
          }
          const audio =
            data.sound === 'auto' &&
            data.models.speech &&
            connected('speech', id) &&
            shot.caption.trim()
              ? await media(`speech:${shot.id}`, 'audio')
              : undefined
          clips.push({
            video: video.id,
            caption: data.subtitles === 'none' ? '' : shot.caption,
            audio: audio?.id,
          })
        }
        if (!clips.length) {
          throw new Error(t('Wait for all scene videos before composing'))
        }
        const options = {
          ratio: data.filmRatio,
          height: Number(data.height),
          fps: Number(data.fps),
          subtitles: data.subtitles,
          sound: data.sound,
        }
        const hash = await signature([clips, options])
        if (!force && data.runs.film?.signature === hash) {
          try {
            if ((await load(data.runs.film.id)).status === 'completed') continue
          } catch (error) {
            if (
              (error as { response?: { status?: number } }).response?.status !==
              404
            ) {
              throw error
            }
          }
        }
        const work = await studio.compose(name, clips, options)
        await remember(id, work.id, hash)
      }
    }
  }
}
