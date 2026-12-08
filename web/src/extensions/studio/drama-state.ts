import { z } from 'zod'

export const stages = [
  'idea',
  'script',
  'shots',
  'assets',
  'images',
  'videos',
  'speech',
  'film',
] as const
export const helperStages = [
  'upload',
  'prompt',
  'vision',
  'rewrite',
  'note',
  'image',
  'video',
] as const
const allStages = [...helperStages, ...stages] as const
export type Stage = (typeof allStages)[number]
export type HelperStage = (typeof helperStages)[number]
export const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const

const stage = z.enum(allStages)
const text = (max: number) =>
  z.string().transform((value) => value.slice(0, max))
const media = z.object({ id: z.string(), mime: z.string(), size: z.number() })
const position = z.object({ x: z.number(), y: z.number() })
const shot = z.object({
  id: z.string(),
  image: text(850),
  motion: text(450),
  caption: text(360),
  speaker: text(60),
  characters: z.array(text(60)).max(4),
  location: text(60),
  seconds: z.number().int().min(1).max(60),
})
const asset = z.object({
  id: z.string(),
  type: z.enum(['character', 'location']),
  name: text(60),
  description: text(650),
  voice: text(100),
  refs: z.array(media).max(1),
})
const helper = z.object({
  prompt: text(4000),
  refs: z.array(media).max(4),
  size: z.string().optional(),
  seconds: z.string().optional(),
})
const runs = z.record(
  z.string(),
  z.object({ id: z.string(), signature: z.string().optional() })
)
export type Helper = z.infer<typeof helper>
export function isHelperStage(id: Stage): id is HelperStage {
  return helperStages.some((stage) => stage === id)
}

export function isRunnableStage(id: Stage) {
  return id !== 'idea' && id !== 'upload' && id !== 'prompt'
}
const stateSchema = z.object({
  version: z.literal(1),
  nodes: z.array(z.object({ id: stage, position })).max(allStages.length),
  edges: z.array(z.object({ source: stage, target: stage })).max(64),
  titles: z.partialRecord(stage, text(80)).default({}),
  helpers: z.partialRecord(z.enum(helperStages), helper).default({}),
  idea: text(4000),
  synopsis: text(1000),
  script: text(8500),
  episodes: z.number().int().min(1).max(10),
  episode: z.number().int().min(1).max(10),
  episodeSeconds: z.number().int().min(10).max(300),
  shotCount: z.number().int().min(1).max(10),
  shotSeconds: z.number().int().min(1).max(60),
  style: text(160),
  genre: text(160),
  scriptNotes: text(1200),
  shotNotes: text(1200),
  scriptTemperature: z.number().min(0).max(2),
  shotTemperature: z.number().min(0).max(2),
  shots: z.array(shot).max(10),
  assets: z.array(asset).max(12),
  mergeAssets: z.boolean(),
  characterPrefix: text(300),
  locationPrefix: text(300),
  imagePrefix: text(300),
  shotRatio: z.enum(ratios),
  assetSize: z.string(),
  imageSize: z.string(),
  assetSizing: z.enum(['size', 'ratio']),
  imageSizing: z.enum(['size', 'ratio']),
  imageRefs: z.boolean(),
  maxRefs: z.number().int().min(1).max(4),
  videoMode: z.enum(['image', 'references']),
  videoRatio: z.enum(ratios),
  videoResolution: z.string(),
  videoSeconds: z.number().int().min(0).max(60),
  videoNotes: text(800),
  videoRefs: z.boolean(),
  voice: text(100),
  speed: z.number().min(0.25).max(4),
  subtitles: z.enum(['burn', 'soft', 'none']),
  sound: z.enum(['auto', 'original', 'mute']),
  filmRatio: z.enum(ratios),
  height: z.enum(['720', '960', '1080', '1280', '1920']),
  fps: z.enum(['24', '25', '30']),
  skipMissing: z.boolean(),
  models: z.partialRecord(stage, text(450)),
  runs,
  episodeDrafts: z
    .record(z.string(), z.object({ shots: z.array(shot).max(10), runs }))
    .default({}),
})

export type Drama = z.infer<typeof stateSchema>
export type Shot = z.infer<typeof shot>
export type Asset = z.infer<typeof asset>

export function writeDrama({ nodes, ...data }: Drama) {
  return JSON.stringify({ ...data, layout: nodes })
}

export const dependencies: Record<Stage, Stage[]> = {
  upload: [],
  prompt: [],
  vision: ['upload'],
  rewrite: ['prompt', 'vision'],
  note: ['prompt', 'vision', 'rewrite'],
  image: ['prompt', 'upload', 'vision', 'rewrite', 'note'],
  video: ['prompt', 'upload', 'vision', 'rewrite', 'note', 'image'],
  idea: [],
  script: ['idea', 'prompt', 'vision', 'rewrite', 'note'],
  shots: ['script'],
  assets: ['script'],
  images: ['shots', 'assets'],
  videos: ['images', 'shots', 'assets'],
  speech: ['shots', 'assets'],
  film: ['videos', 'speech', 'shots'],
}
const required: Partial<Record<Stage, Stage[]>> = {
  shots: ['script'],
  images: ['shots'],
  videos: ['images', 'shots'],
  speech: ['shots'],
  film: ['videos', 'shots'],
}

export function arrangeDrama(nodes: Drama['nodes'], edges: Drama['edges']) {
  const levels = new Map<Stage, number>()
  const lanes = new Map<number, number>()
  return allStages.flatMap((id) => {
    if (!nodes.some((node) => node.id === id)) return []
    const level = Math.max(
      0,
      ...edges
        .filter((edge) => edge.target === id)
        .map(({ source }) => (levels.get(source) ?? -1) + 1)
    )
    const lane = lanes.get(level) ?? 0
    levels.set(id, level)
    lanes.set(level, lane + 1)
    return [{ id, position: { x: level * 420, y: lane * 980 } }]
  })
}

export function newDrama(idea = ''): Drama {
  const edges = stages.flatMap((target) =>
    dependencies[target]
      .filter((source) => stages.some((id) => id === source))
      .map((source) => ({ source, target }))
  )
  return {
    version: 1,
    nodes: arrangeDrama(
      stages.map((id) => ({ id, position: { x: 0, y: 0 } })),
      edges
    ),
    edges,
    idea,
    synopsis: '',
    script: '',
    episodes: 1,
    episode: 1,
    episodeSeconds: 60,
    shotCount: 6,
    shotSeconds: 5,
    style: '',
    genre: '',
    scriptNotes: '',
    shotNotes: '',
    scriptTemperature: 0.8,
    shotTemperature: 0.7,
    shots: [],
    assets: [],
    mergeAssets: true,
    characterPrefix: '',
    locationPrefix: '',
    imagePrefix: '',
    shotRatio: '9:16',
    assetSize: '1024x1536',
    imageSize: '1024x1536',
    assetSizing: 'size',
    imageSizing: 'size',
    imageRefs: true,
    maxRefs: 4,
    videoMode: 'image',
    videoRatio: '9:16',
    videoResolution: '720P',
    videoSeconds: 0,
    videoNotes: '',
    videoRefs: true,
    voice: '',
    speed: 1,
    subtitles: 'burn',
    sound: 'auto',
    filmRatio: '9:16',
    height: '1280',
    fps: '24',
    skipMissing: true,
    models: {},
    runs: {},
    helpers: {},
    titles: {},
    episodeDrafts: {},
  }
}

export function isEpisodeRun(key: string) {
  return (
    key === 'shots' || key === 'film' || /^(images|videos|speech):/.test(key)
  )
}

export function switchEpisode(data: Drama, episode: number): Partial<Drama> {
  if (episode === data.episode) return {}
  const projectRuns: Drama['runs'] = {}
  const episodeRuns: Drama['runs'] = {}
  for (const [key, run] of Object.entries(data.runs)) {
    ;(isEpisodeRun(key) ? episodeRuns : projectRuns)[key] = run
  }
  const episodeDrafts = { ...data.episodeDrafts }
  const next = episodeDrafts[episode]
  delete episodeDrafts[episode]
  if (data.shots.length || Object.keys(episodeRuns).length) {
    episodeDrafts[data.episode] = { shots: data.shots, runs: episodeRuns }
  }
  return {
    episode,
    episodeDrafts,
    shots: next?.shots ?? [],
    runs: { ...projectRuns, ...next?.runs },
  }
}

export function newShot(seconds: number): Shot {
  return {
    id: crypto.randomUUID(),
    image: '',
    motion: '',
    caption: '',
    speaker: '',
    characters: [],
    location: '',
    seconds,
  }
}

export function newAsset(type: Asset['type']): Asset {
  return {
    id: crypto.randomUUID(),
    type,
    name: '',
    description: '',
    voice: '',
    refs: [],
  }
}

export function runStages(data: Drama, start?: Stage, downstream = false) {
  const wanted = new Set<Stage>(start ? [start] : allStages)
  if (start && downstream) {
    for (const target of allStages) {
      if (
        data.edges.some(
          (edge) => edge.target === target && wanted.has(edge.source)
        )
      ) {
        wanted.add(target)
      }
    }
  }
  return allStages.filter(
    (id) =>
      wanted.has(id) &&
      isRunnableStage(id) &&
      data.nodes.some((node) => node.id === id)
  )
}

export function missingConnection(data: Drama, target: Stage) {
  return required[target]?.find(
    (source) =>
      !data.edges.some(
        (edge) => edge.source === source && edge.target === target
      )
  )
}

const legacyOptions = z
  .object({ choice: z.string().optional(), refs: z.array(media).optional() })
  .loose()
const legacyDrama = z.object({
  premise: z.string().optional(),
  script: z.string().optional(),
  scriptWork: z.string().optional(),
  character: z.string().optional(),
  setting: z.string().optional(),
  characterWork: z.string().optional(),
  settingWork: z.string().optional(),
  captions: z.boolean().optional(),
  voiceover: z.boolean().optional(),
  output: z.string().optional(),
  options: z.record(z.string(), legacyOptions).optional(),
  scenes: z
    .array(
      z.object({
        id: z.string(),
        notes: z.string(),
        caption: z.string(),
        image: z.string(),
        video: z.string(),
        speech: z.string(),
        options: z.record(z.string(), legacyOptions).optional(),
      })
    )
    .max(10)
    .optional(),
})

export function readDrama(
  raw: string,
  character: string,
  location: string
): Drama {
  const value: unknown = JSON.parse(raw)
  const parsed = stateSchema.safeParse(
    typeof value === 'object' && value && 'layout' in value
      ? { ...value, nodes: value.layout }
      : value
  )
  if (parsed.success) {
    const { edges, nodes } = parsed.data
    return {
      ...parsed.data,
      nodes: [...new Map(nodes.map((node) => [node.id, node])).values()],
      episode: Math.min(parsed.data.episode, parsed.data.episodes),
      edges: edges.filter(
        ({ source, target }) =>
          nodes.some((node) => node.id === source) &&
          nodes.some((node) => node.id === target) &&
          dependencies[target].includes(source)
      ),
    }
  }
  const old = legacyDrama.parse(value)
  if (typeof value === 'object' && value && 'version' in value) {
    throw parsed.error
  }
  const data = newDrama(old.premise)
  data.script = old.script ?? ''
  if (old.captions === false) data.subtitles = 'none'
  if (old.voiceover === false) data.sound = 'original'
  const keep = (key: string, id?: string) => {
    if (id) data.runs[key] = { id }
  }
  keep('script', old.scriptWork)
  keep('film', old.output)
  data.models = {
    script: old.options?.script?.choice ?? '',
    assets:
      old.options?.character?.choice || old.options?.setting?.choice || '',
    images:
      old.scenes?.find((item) => item.options?.image?.choice)?.options?.image
        ?.choice ?? '',
    videos:
      old.scenes?.find((item) => item.options?.video?.choice)?.options?.video
        ?.choice ?? '',
    speech:
      old.scenes?.find((item) => item.options?.speech?.choice)?.options?.speech
        ?.choice ?? '',
  }
  for (const [type, name, description, id, options] of [
    [
      'character',
      character,
      old.character,
      old.characterWork,
      old.options?.character,
    ],
    ['location', location, old.setting, old.settingWork, old.options?.setting],
  ] as const) {
    if (!description && !id && !options?.refs?.length) continue
    const entry = {
      ...newAsset(type),
      name,
      description: description ?? '',
      refs: options?.refs?.slice(0, 1) ?? [],
    }
    data.assets.push(entry)
    keep(`assets:${entry.id}`, id)
  }
  data.shots = (old.scenes ?? []).map((scene) => {
    keep(`images:${scene.id}`, scene.image)
    keep(`videos:${scene.id}`, scene.video)
    keep(`speech:${scene.id}`, scene.speech)
    return {
      ...newShot(data.shotSeconds),
      id: scene.id,
      image: scene.notes,
      motion: scene.notes,
      caption: scene.caption,
      characters: data.assets
        .filter((entry) => entry.type === 'character')
        .map((entry) => entry.name),
      location:
        data.assets.find((entry) => entry.type === 'location')?.name ?? '',
    }
  })
  return stateSchema.parse(data)
}

const scriptAssets = z.object({
  characters: z.array(z.object({ name: text(60), description: text(650) })),
  locations: z.array(z.object({ name: text(60), description: text(650) })),
})

const scriptEpisodes = z.object({
  episodes: z.array(
    z.object({ title: z.string().optional(), script: z.string() })
  ),
})

export function modelJSON(content: string) {
  const stripped = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  return JSON.parse(stripped) as unknown
}

export function storyboardScript(data: Drama) {
  let parsed: unknown
  try {
    parsed = modelJSON(data.script)
  } catch {
    return data.script
  }
  const result = scriptEpisodes.safeParse(parsed)
  if (!result.success) return data.script
  const episode = result.data.episodes[data.episode - 1]
  if (!episode?.script.trim()) return ''
  const assets = scriptAssets.safeParse(parsed)
  return JSON.stringify({ ...assets.data, episode })
}

export function mergeScriptAssets(data: Drama): Asset[] {
  let parsed: unknown
  try {
    parsed = modelJSON(data.script)
  } catch {
    return data.assets
  }
  const result = scriptAssets.safeParse(parsed)
  if (!result.success) return data.assets
  const assets = [...data.assets]
  for (const [type, entries] of [
    ['character', result.data.characters],
    ['location', result.data.locations],
  ] as const) {
    for (const entry of entries) {
      if (assets.length >= 12) return assets
      if (
        entry.name.trim() &&
        !assets.some(
          (item) => item.type === type && item.name.trim() === entry.name.trim()
        )
      ) {
        assets.push({ ...newAsset(type), ...entry })
      }
    }
  }
  return assets
}

export function parseShots(content: string, previous: Shot[], count: number) {
  const result = z
    .object({
      shots: z
        .array(shot.omit({ id: true }))
        .min(1)
        .max(10),
    })
    .parse(modelJSON(content))
  if (
    result.shots.length !== count ||
    result.shots.some((item) => !item.image.trim())
  ) {
    throw new Error('Invalid storyboard')
  }
  return result.shots.map((item, index) => {
    const old = previous[index]
    const match =
      old &&
      JSON.stringify(shot.omit({ id: true }).parse(old)) ===
        JSON.stringify(item)
    return { ...item, id: match ? old.id : crypto.randomUUID() }
  })
}
