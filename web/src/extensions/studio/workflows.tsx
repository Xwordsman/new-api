import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Background,
  Controls,
  ReactFlow,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Edge,
  type Node,
} from '@xyflow/react'
import {
  ArrowLeft,
  AudioLines,
  Check,
  Clapperboard,
  Film,
  ImageIcon,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Play,
  Plus,
  Save,
  ScrollText,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react'
/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import '@xyflow/react/dist/style.css'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  studio,
  studioKey,
  type Catalog,
  type Clip,
  type Generation,
  type Kind,
  type Media,
  type Project,
} from './api'
import {
  OptionPicker,
  PriceNotice,
  ReferenceInput,
  StudioModelPicker,
  StudioResult,
} from './components'
import { StudioHeading } from './gallery'
import { choiceKey, useStudioGenerate, useStudioWork } from './hooks'

const operations = {
  text: 'Write script',
  vision: 'Analyze image',
  image: 'Generate image',
  video: 'Generate video',
  speech: 'Generate voiceover',
} as const
const presets = {
  comic: {
    title: 'Script to video',
    description:
      'Turn a story idea into a script, a keyframe and a short video',
    steps: ['text', 'image', 'video'],
    prompts: [
      'Write a short scene about [subject]. Describe action, lighting and camera framing.',
      'Create the opening frame of this scene.',
      'Animate the scene with smooth movement and a steady camera.',
    ],
  },
  remix: {
    title: 'Image prompt remix',
    description:
      'Describe a reference image and use the description to create a new image',
    steps: ['vision', 'image'],
    prompts: [
      'Describe the composition, subject, lighting and style as an image generation prompt.',
      'Create a new image using this description.',
    ],
  },
  product: {
    title: 'Product image remix',
    description:
      'Put your product into a new scene using the composition and lighting of a reference',
    steps: ['vision', 'image', 'video'],
    prompts: [
      'Use the first image as the product reference and the second as the setting. Describe a product photograph that preserves the product.',
      'Place the reference product in the described setting without changing its details.',
      'Show the product with a slow camera move and stable lighting.',
    ],
  },
  video: {
    title: 'Video scene recreation',
    description:
      'Analyze video frames, create a new keyframe and use it to generate a video',
    steps: ['vision', 'image', 'video'],
    prompts: [
      'Analyze the reference frames in order. Describe the scene and changes in action and camera position.',
      'Recreate the opening frame using the scene description.',
      'Recreate the action and camera movement using the opening frame and scene description.',
    ],
  },
} as const

const storyExamples = [
  'A delivery rider meets a talking cat who claims to be a fallen guardian from heaven',
  'Working late one night, an office worker takes an elevator to a floor that does not exist',
  'Archaeologists open an ancient tomb and discover a food delivery order',
] as const
const comicStages = [
  {
    icon: ScrollText,
    title: 'Script',
    description: 'Develop a story idea into a script with actions and dialogue',
  },
  {
    icon: LayoutGrid,
    title: 'Storyboard',
    description:
      'Break the script into scenes and edit the prompts and captions',
  },
  {
    icon: Users,
    title: 'Characters and locations',
    description:
      'Create reference images for recurring characters and settings',
  },
  {
    icon: ImageIcon,
    title: 'Scene images',
    description:
      'Generate images for each scene using character and setting references',
  },
  {
    icon: Clapperboard,
    title: 'Scene videos',
    description: 'Turn the scene images into individual video clips',
  },
  {
    icon: AudioLines,
    title: 'Voiceover',
    description: 'Generate dialogue audio for scenes with captions',
  },
  {
    icon: Film,
    title: 'Final video',
    description: 'Join scene videos and add available subtitles and voiceover',
  },
] as const

const mediaSchema = z.object({
  id: z.string(),
  mime: z.string(),
  size: z.number(),
})
const optionsSchema = z.object({
  choice: z.string().default(''),
  refs: z.array(mediaSchema).max(4).default([]),
  voice: z.string().optional(),
  size: z.string().optional(),
  seconds: z.string().optional(),
  quality: z.string().optional(),
})
const stepSchema = optionsSchema.extend({
  title: z.string(),
  label: z.string(),
  kind: z.enum(['text', 'vision', 'image', 'video', 'speech']),
  prompt: z.string(),
  work: z.string(),
})
const sceneSchema = z.object({
  id: z.string(),
  notes: z.string(),
  caption: z.string(),
  image: z.string(),
  video: z.string(),
  speech: z.string(),
  options: z.record(z.string(), optionsSchema).default({}),
})
const comicSchema = z.object({
  premise: z.string().default(''),
  script: z.string().default(''),
  scriptWork: z.string().default(''),
  character: z.string().default(''),
  characterWork: z.string().default(''),
  setting: z.string().default(''),
  settingWork: z.string().default(''),
  output: z.string().default(''),
  scenes: z.array(sceneSchema).max(10).default([]),
  options: z.record(z.string(), optionsSchema).default({}),
  captions: z.boolean().default(true),
  voiceover: z.boolean().default(true),
})
const canvasSchema = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string(),
        position: z.object({ x: z.number(), y: z.number() }),
        data: stepSchema,
      })
    )
    .max(24)
    .default([]),
  edges: z
    .array(z.object({ id: z.string(), source: z.string(), target: z.string() }))
    .max(48)
    .default([]),
})
type StepData = z.infer<typeof stepSchema>
type Step = Node<StepData>
type Scene = z.infer<typeof sceneSchema>
type Comic = z.infer<typeof comicSchema>
type Canvas = { nodes: Step[]; edges: Edge[] }
type Preset = keyof typeof presets
type ProjectTarget = 'home' | { id: string } | { state: string; name?: string }
const newScene = (): Scene => ({
  id: crypto.randomUUID(),
  notes: '',
  caption: '',
  image: '',
  video: '',
  speech: '',
  options: {},
})

function loadState<T>(state: string, schema: z.ZodType<T>): T | undefined {
  try {
    const result = schema.safeParse(JSON.parse(state))
    if (result.success) return result.data
  } catch {
    /* An invalid saved project stays available for recovery. */
  }
}

function canvasNode(
  kind: Kind,
  index: number,
  title: string,
  prompt = ''
): Step {
  return {
    id: crypto.randomUUID(),
    position: {
      x: 80 + (index % 4) * 210,
      y: 80 + Math.floor(index / 4) * 130,
    },
    data: { title, label: title, kind, prompt, choice: '', work: '', refs: [] },
  }
}

function canvasTemplate(
  preset: Preset,
  offset: number,
  translate: (key: string) => string
): Canvas {
  const template = presets[preset]
  const nodes = template.steps.map((kind, index) =>
    canvasNode(
      kind,
      offset + index,
      translate(operations[kind]),
      translate(template.prompts[index])
    )
  )
  return {
    nodes,
    edges: nodes.slice(1).map((next, index) => ({
      id: crypto.randomUUID(),
      source: nodes[index].id,
      target: next.id,
    })),
  }
}

export default function Workflows({
  catalog,
  kind,
}: {
  catalog: Catalog
  kind: Project['kind']
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [id, setID] = useState('')
  const [draft, setDraft] = useState<Project>()
  const [premise, setPremise] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [switchTo, setSwitchTo] = useState<ProjectTarget | null>(null)
  const [busy, setBusy] = useState(false)
  const projects = useQuery({
    queryKey: [...studioKey, 'projects'],
    queryFn: studio.projects,
  })
  const project = useQuery({
    queryKey: [...studioKey, 'project', id],
    queryFn: () => studio.project(id),
    enabled: Boolean(id),
  })
  const active = project.data
  const initial = active ?? draft
  const editing = Boolean(id || draft)
  const saved = projects.data?.filter((item) => item.kind === kind) ?? []
  const title = t(kind === 'comic' ? 'Comic studio' : 'Infinite canvas')
  function openProject(next: ProjectTarget) {
    setSwitchTo(null)
    setID(next !== 'home' && 'id' in next ? next.id : '')
    if (next === 'home' || 'id' in next) {
      setDraft(undefined)
      setDirty(false)
      return
    }
    setDraft({
      id: crypto.randomUUID(),
      kind,
      name:
        next.name ?? t(kind === 'comic' ? 'Untitled comic' : 'Untitled canvas'),
      state: next.state,
    })
    setDirty(next.state !== '{}')
  }
  function chooseProject(next: ProjectTarget) {
    if (dirty) setSwitchTo(next)
    else openProject(next)
  }
  return (
    <section>
      <StudioHeading
        title={title}
        description={t(
          kind === 'comic'
            ? 'Create scripts, storyboards, character art, scene videos and a finished comic'
            : 'Build node workflows for comics, prompt remixing and image or video generation'
        )}
      />
      <div className='studio-workflow-body'>
        {editing && (
          <div className='flex items-center justify-between gap-2'>
            <Button
              variant='outline'
              size='sm'
              disabled={busy}
              onClick={() => chooseProject('home')}
            >
              <ArrowLeft /> {t('Projects')}
            </Button>
            {active && (
              <Button
                variant='ghost'
                size='icon-sm'
                disabled={busy}
                aria-label={t('Delete project')}
                onClick={() => setDeleting(true)}
              >
                <Trash2 />
              </Button>
            )}
          </div>
        )}
        {!editing && kind === 'comic' && (
          <>
            <div className='studio-comic-hero'>
              <div>
                <h3>{t('Create a short comic from one idea')}</h3>
                <p>
                  {t(
                    'Start with a story idea, then edit the script, shots, characters and videos as you go.'
                  )}
                </p>
                <ul>
                  {(
                    [
                      'Build a storyboard and make each shot individually',
                      'Add subtitles and voiceover when composing',
                      'Model calls use your site balance',
                    ] as const
                  ).map((label) => (
                    <li key={label}>
                      <Check />
                      {t(label)}
                    </li>
                  ))}
                </ul>
              </div>
              <form
                className='studio-story'
                onSubmit={(event) => {
                  event.preventDefault()
                  if (premise.trim()) {
                    openProject({
                      state: JSON.stringify({ premise: premise.trim() }),
                    })
                  }
                }}
              >
                <label htmlFor='studio-story-prompt'>{t('Story idea')}</label>
                <Textarea
                  id='studio-story-prompt'
                  value={premise}
                  onChange={(event) => setPremise(event.target.value)}
                  maxLength={6000}
                  rows={3}
                  placeholder={t(
                    'Who is in your story and what happens to them?'
                  )}
                />
                <div className='studio-story-examples'>
                  {storyExamples.map((example) => (
                    <Button
                      key={example}
                      type='button'
                      size='xs'
                      variant='outline'
                      onClick={() => setPremise(t(example))}
                    >
                      {t(example)}
                    </Button>
                  ))}
                </div>
                <div className='studio-story-actions'>
                  <Button
                    type='submit'
                    className='studio-primary'
                    disabled={!premise.trim()}
                  >
                    <Sparkles />
                    {t('Start creating')}
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    onClick={() => openProject({ state: '{}' })}
                  >
                    {t('Start with a blank comic')}
                  </Button>
                </div>
              </form>
            </div>
            <section aria-labelledby='studio-comic-stages'>
              <h3 id='studio-comic-stages' className='studio-workflow-label'>
                {t('Creation workflow')}
              </h3>
              <ol className='studio-project-grid studio-stage-grid'>
                {comicStages.map(
                  ({ icon: Icon, title: stage, description }, index) => (
                    <li key={stage} className='studio-project-card'>
                      <span
                        className='studio-tile-icon'
                        data-tone={String(index)}
                      >
                        <Icon />
                      </span>
                      <span>
                        <strong>{t(stage)}</strong>
                        <small title={t(description)}>{t(description)}</small>
                      </span>
                    </li>
                  )
                )}
              </ol>
            </section>
          </>
        )}
        {!editing && kind === 'canvas' && (
          <section aria-labelledby='studio-new-canvas'>
            <h3 id='studio-new-canvas' className='studio-workflow-label'>
              {t('Create')}
            </h3>
            <div className='studio-project-grid'>
              <Button
                className='studio-project-card studio-blank-project'
                variant='outline'
                onClick={() => openProject({ state: '{}' })}
              >
                <span className='studio-tile-icon'>
                  <Plus />
                </span>
                <span>
                  <strong>{t('New blank canvas')}</strong>
                  <small>{t('Build a workflow from scratch')}</small>
                </span>
              </Button>
              {Object.entries(presets).map(([key, template], index) => (
                <Button
                  key={key}
                  className='studio-project-card'
                  variant='outline'
                  onClick={() =>
                    openProject({
                      state: JSON.stringify(
                        canvasTemplate(key as Preset, 0, t)
                      ),
                      name: t(template.title),
                    })
                  }
                >
                  <span className='studio-tile-icon' data-tone={String(index)}>
                    <LayoutTemplate />
                  </span>
                  <span>
                    <strong>{t(template.title)}</strong>
                    <small title={t(template.description)}>
                      {t(template.description)}
                    </small>
                  </span>
                </Button>
              ))}
            </div>
          </section>
        )}
        {!editing && (
          <section aria-labelledby='studio-saved-projects'>
            <h3 id='studio-saved-projects' className='studio-workflow-label'>
              {t(kind === 'comic' ? 'My comics' : 'My canvases')}
            </h3>
            {projects.isPending && <EmptyState title={t('Loading…')} />}
            {projects.isError && (
              <EmptyState
                title={t('Could not load projects')}
                action={
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => void projects.refetch()}
                  >
                    {t('Retry')}
                  </Button>
                }
              />
            )}
            {projects.isSuccess &&
              (saved.length ? (
                <div className='studio-project-grid'>
                  {saved.map((item) => (
                    <Button
                      key={item.id}
                      variant='outline'
                      className='studio-project-card studio-saved-project'
                      onClick={() => openProject({ id: item.id })}
                    >
                      <span className='studio-tile-icon'>
                        {kind === 'canvas' ? <Layers /> : <Clapperboard />}
                      </span>
                      <strong>{item.name}</strong>
                    </Button>
                  ))}
                </div>
              ) : (
                <EmptyState
                  className='studio-empty'
                  icon={kind === 'comic' ? Clapperboard : Layers}
                  title={t(
                    kind === 'comic' ? 'No comics yet' : 'No canvases yet'
                  )}
                  description={t(
                    kind === 'comic'
                      ? 'Start with a story idea or create a blank comic'
                      : 'Create a blank canvas or start with a template above'
                  )}
                />
              ))}
          </section>
        )}
        {id && project.isPending && <EmptyState title={t('Loading…')} />}
        {id && project.isError && (
          <EmptyState
            title={t('Could not load project')}
            action={
              <Button
                size='sm'
                variant='outline'
                onClick={() => void project.refetch()}
              >
                {t('Retry')}
              </Button>
            }
          />
        )}
        {initial && (
          <ProjectEditor
            key={initial.id}
            initial={initial}
            catalog={catalog}
            busy={busy}
            setBusy={setBusy}
            onEdit={() => setDirty(true)}
            onSave={async (value) => {
              await studio.saveProject(value)
              client.setQueryData([...studioKey, 'project', value.id], value)
              setID(value.id)
              setDraft(undefined)
              setDirty(false)
              void client.invalidateQueries({
                queryKey: [...studioKey, 'projects'],
              })
            }}
          />
        )}
        <ConfirmDialog
          open={switchTo !== null}
          onOpenChange={(open) => {
            if (!open) setSwitchTo(null)
          }}
          title={t('Discard unsaved project changes?')}
          desc={t(
            'Save the project before switching if you want to keep these changes.'
          )}
          destructive
          confirmText={t('Discard changes')}
          handleConfirm={() => {
            if (switchTo !== null) openProject(switchTo)
          }}
        />
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={t('Delete project')}
          desc={t(
            'The saved project will be removed. Its generated works stay in your library.'
          )}
          destructive
          confirmText={t('Delete')}
          isLoading={busy}
          handleConfirm={async () => {
            if (!active || busy) return
            setBusy(true)
            try {
              await studio.removeProject(active.id)
              setDeleting(false)
              openProject('home')
              void client.invalidateQueries({
                queryKey: [...studioKey, 'projects'],
              })
            } catch (error) {
              toast.error(
                getServerErrorMessage(error, t('Could not delete project'))
              )
            } finally {
              setBusy(false)
            }
          }}
        />
      </div>
    </section>
  )
}

function ProjectEditor({
  initial,
  catalog,
  onSave,
  onEdit,
  busy,
  setBusy,
}: {
  initial: Project
  catalog: Catalog
  busy: boolean
  setBusy: (busy: boolean) => void
  onEdit: () => void
  onSave: (project: Project) => Promise<void>
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(initial.name)
  const [comic, setComic] = useState(() =>
    initial.kind === 'comic' ? loadState(initial.state, comicSchema) : undefined
  )
  const [canvas, setCanvas] = useState<Canvas | undefined>(() =>
    initial.kind === 'canvas'
      ? loadState(initial.state, canvasSchema)
      : undefined
  )
  if (!comic && !canvas) {
    return <p role='alert'>{t('Could not load project')}</p>
  }
  return (
    <>
      <div className='flex gap-2 border-b pb-3'>
        <Input
          className='max-w-sm'
          aria-label={t('Project name')}
          value={name}
          disabled={busy}
          maxLength={75}
          onChange={(e) => {
            setName(e.target.value)
            onEdit()
          }}
        />
        <Button
          disabled={busy || !name.trim()}
          onClick={async () => {
            setBusy(true)
            try {
              await onSave({
                ...initial,
                name: name.trim(),
                state: JSON.stringify(
                  initial.kind === 'comic' ? comic : canvas
                ),
              })
              toast.success(t('Saved successfully'))
            } catch (error) {
              toast.error(
                getServerErrorMessage(error, t('Could not save project'))
              )
            } finally {
              setBusy(false)
            }
          }}
        >
          <Save />
          {t('Save project')}
        </Button>
      </div>
      {comic && (
        <ComicEditor
          data={comic}
          change={(value) => {
            setComic(value)
            onEdit()
          }}
          catalog={catalog}
          busy={busy}
          setBusy={setBusy}
          name={name}
        />
      )}
      {canvas && (
        <CanvasEditor
          data={canvas}
          change={(value) => {
            setCanvas(value)
            onEdit()
          }}
          catalog={catalog}
          busy={busy}
          setBusy={setBusy}
        />
      )}
    </>
  )
}

function CanvasEditor({
  data,
  change,
  catalog,
  busy,
  setBusy,
}: {
  data: Canvas
  change: (value: Canvas) => void
  catalog: Catalog
  busy: boolean
  setBusy: (busy: boolean) => void
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const [newKind, setNewKind] = useState<Kind>('text')
  const [preset, setPreset] = useState('')
  const active = data.nodes.find((node) => node.id === selected)
  const inputs = data.edges
    .filter((edge) => edge.target === selected)
    .flatMap(
      (edge) => data.nodes.find((node) => node.id === edge.source)?.data ?? []
    )
  const parents = inputs.map((input) => input.work).filter(Boolean)
  const missingInput = inputs.some((input) => !input.work)
  const inherited = inputs.flatMap((input) =>
    input.kind === 'vision' ? input.refs : []
  )

  function edit(patch: Partial<StepData>) {
    change({
      ...data,
      nodes: data.nodes.map((entry) =>
        entry.id === selected
          ? {
              ...entry,
              data: {
                ...entry.data,
                ...patch,
                label: patch.title ?? entry.data.title,
              },
            }
          : entry
      ),
    })
  }

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap gap-2'>
        <label className='text-sm'>
          {t('Node type')}{' '}
          <select
            className='bg-background h-8 rounded-md border px-2'
            value={newKind}
            disabled={busy}
            onChange={(e) => setNewKind(e.target.value as Kind)}
          >
            {Object.entries(operations).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <Button
          size='sm'
          variant='outline'
          disabled={busy || data.nodes.length >= 24}
          onClick={() => {
            const next = canvasNode(
              newKind,
              data.nodes.length,
              t(operations[newKind])
            )
            change({ ...data, nodes: [...data.nodes, next] })
            setSelected(next.id)
          }}
        >
          <Plus />
          {t('Add node')}
        </Button>
        <label className='text-sm'>
          {t('Workflow templates')}{' '}
          <select
            className='bg-background h-8 rounded-md border px-2'
            value={preset}
            disabled={busy}
            onChange={(e) => setPreset(e.target.value)}
          >
            <option value=''>{t('Select template')}</option>
            {Object.entries(presets).map(([value, item]) => (
              <option key={value} value={value}>
                {t(item.title)}
              </option>
            ))}
          </select>
        </label>
        <Button
          size='sm'
          variant='outline'
          disabled={
            busy || !preset || data.nodes.length > 21 || data.edges.length > 46
          }
          onClick={() => {
            const { nodes, edges } = canvasTemplate(
              preset as Preset,
              data.nodes.length,
              t
            )
            change({
              nodes: [...data.nodes, ...nodes],
              edges: [...data.edges, ...edges],
            })
            setSelected(nodes[0].id)
          }}
        >
          <Layers />
          {t('Add template')}
        </Button>
      </div>
      <div className='grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]'>
        <div className='bg-muted/30 h-[26rem] min-w-0 overflow-hidden rounded-lg border lg:h-[36rem]'>
          <ReactFlow
            nodes={data.nodes}
            edges={data.edges}
            fitView
            fitViewOptions={{ maxZoom: 1 }}
            onNodeClick={(_, current) => setSelected(current.id)}
            nodesDraggable={!busy}
            nodesConnectable={!busy}
            elementsSelectable={!busy}
            deleteKeyCode={busy ? null : ['Backspace', 'Delete']}
            onNodesChange={(changes) => {
              const nodes = applyNodeChanges(changes, data.nodes)
              const ids = new Set(nodes.map((entry) => entry.id))
              change({
                nodes,
                edges: data.edges.filter(
                  (edge) => ids.has(edge.source) && ids.has(edge.target)
                ),
              })
            }}
            onEdgesChange={(changes) =>
              change({ ...data, edges: applyEdgeChanges(changes, data.edges) })
            }
            onConnect={(edge) => {
              if (edge.source !== edge.target && data.edges.length < 48) {
                change({ ...data, edges: addEdge(edge, data.edges) })
              }
            }}
          >
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        {active && (
          <div className='min-w-0 space-y-3'>
            <div className='flex gap-2'>
              <Input
                aria-label={t('Node name')}
                value={active.data.title}
                disabled={busy}
                maxLength={100}
                onChange={(e) => edit({ title: e.target.value })}
              />
              <Button
                size='icon'
                variant='ghost'
                disabled={busy}
                aria-label={t('Delete node')}
                onClick={() => {
                  change({
                    nodes: data.nodes.filter((entry) => entry.id !== selected),
                    edges: data.edges.filter(
                      (edge) =>
                        edge.source !== selected && edge.target !== selected
                    ),
                  })
                  setSelected('')
                }}
              >
                <Trash2 />
              </Button>
            </div>
            <Textarea
              value={active.data.prompt}
              disabled={busy}
              aria-label={t('Prompt')}
              placeholder={t('Prompt')}
              maxLength={6000}
              onChange={(e) => edit({ prompt: e.target.value })}
            />
            {missingInput && (
              <p role='status' className='text-muted-foreground text-sm'>
                {t('Wait for connected steps to finish')}
              </p>
            )}
            <StepRunner
              key={active.id}
              kind={active.data.kind}
              source='canvas'
              prompt={active.data.prompt}
              workID={active.data.work}
              parents={parents}
              inherited={inherited}
              missingInput={missingInput}
              catalog={catalog}
              busy={busy}
              setBusy={setBusy}
              onResult={(id) => edit({ work: id })}
              options={active.data}
              onOptions={edit}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function ComicEditor({
  data,
  change,
  catalog,
  busy,
  setBusy,
  name,
}: {
  data: Comic
  change: (value: Comic) => void
  catalog: Catalog
  busy: boolean
  setBusy: (busy: boolean) => void
  name: string
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [sceneIndex, setSceneIndex] = useState(0)
  const [stage, setStage] = useState<'image' | 'video' | 'speech'>('image')
  const scene = data.scenes[sceneIndex]
  let scenePrompt = scene?.notes ?? ''
  let parents: string[] = []
  if (stage === 'speech') scenePrompt = scene?.caption ?? ''
  if (stage === 'video') parents = [scene?.image ?? ''].filter(Boolean)
  if (stage === 'image' && scenePrompt) {
    scenePrompt = [scenePrompt, data.character, data.setting]
      .filter(Boolean)
      .join('\n')
    parents = [data.characterWork, data.settingWork].filter(Boolean)
  }
  const videoReady =
    data.scenes.length > 0 && data.scenes.every((item) => item.video)
  function updateScene(patch: Partial<Scene>) {
    change({
      ...data,
      scenes: data.scenes.map((item, i) =>
        i === sceneIndex ? { ...item, ...patch } : item
      ),
    })
  }

  async function compose() {
    setBusy(true)
    try {
      const clips: Clip[] = []
      for (const item of data.scenes) {
        const video = (await studio.work(item.video)).media?.find((media) =>
          media.mime.startsWith('video/')
        )
        if (!video) {
          throw new Error(t('Wait for all scene videos before composing'))
        }
        const audio =
          data.voiceover && item.speech
            ? (await studio.work(item.speech)).media?.find((media) =>
                media.mime.startsWith('audio/')
              )
            : undefined
        clips.push({
          video: video.id,
          caption: data.captions ? item.caption : '',
          audio: audio?.id,
        })
      }
      const work = await studio.compose(name, clips)
      change({ ...data, output: work.id })
      void client.invalidateQueries({ queryKey: [...studioKey, 'works'] })
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Could not compose video')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className='grid items-start gap-6 xl:grid-cols-2'>
      <div className='space-y-5'>
        <section className='space-y-3 border-b pb-4'>
          <h3 className='font-semibold'>{t('Script')}</h3>
          <Textarea
            value={data.premise}
            disabled={busy}
            placeholder={t('Story premise')}
            aria-label={t('Story premise')}
            maxLength={6000}
            onChange={(e) => change({ ...data, premise: e.target.value })}
          />
          <StepRunner
            kind='text'
            source='comic'
            catalog={catalog}
            prompt={
              data.premise
                ? `${t('Write a short script as numbered scenes, with actions, visual details and dialogue.')}\n${data.premise}`
                : ''
            }
            workID={data.scriptWork}
            busy={busy}
            setBusy={setBusy}
            options={data.options.script ?? blankOptions}
            onOptions={(patch) =>
              change({
                ...data,
                options: {
                  ...data.options,
                  script: {
                    ...(data.options.script ?? blankOptions),
                    ...patch,
                  },
                },
              })
            }
            onResult={(id, text) =>
              change({
                ...data,
                scriptWork: id,
                script: text?.slice(0, 8500) ?? data.script,
              })
            }
          />
          <Textarea
            value={data.script}
            disabled={busy}
            rows={7}
            maxLength={8500}
            placeholder={t('Edit script')}
            aria-label={t('Edit script')}
            onChange={(e) => change({ ...data, script: e.target.value })}
          />
          <Button
            variant='outline'
            size='sm'
            disabled={busy || !data.script.trim() || data.scenes.length >= 10}
            onClick={() => {
              const blocks = data.script
                .split(/\n\s*\n|\n(?=\s*(?:\d+[.)、]|(?:scene|第)\s*\d+))/iu)
                .map((block) => block.trim())
                .filter(Boolean)
              const scenes = [
                ...data.scenes,
                ...blocks.slice(0, 10 - data.scenes.length).map((notes) => ({
                  ...newScene(),
                  notes: notes.slice(0, 2000),
                })),
              ]
              change({ ...data, scenes })
              setSceneIndex(data.scenes.length)
            }}
          >
            <Plus />
            {t('Add scenes from script')}
          </Button>
        </section>
        {(['character', 'setting'] as const).map((key) => {
          const workKey = key === 'character' ? 'characterWork' : 'settingWork'
          const label = t(
            key === 'character' ? 'Character design' : 'Setting design'
          )
          return (
            <section key={key} className='space-y-3 border-b pb-4'>
              <h3 className='font-semibold'>{label}</h3>
              <Textarea
                value={data[key]}
                disabled={busy}
                aria-label={label}
                maxLength={2000}
                placeholder={label}
                onChange={(e) => change({ ...data, [key]: e.target.value })}
              />
              <StepRunner
                kind='image'
                source='comic'
                catalog={catalog}
                prompt={data[key]}
                workID={data[workKey]}
                busy={busy}
                setBusy={setBusy}
                options={data.options[key] ?? blankOptions}
                onOptions={(patch) =>
                  change({
                    ...data,
                    options: {
                      ...data.options,
                      [key]: {
                        ...(data.options[key] ?? blankOptions),
                        ...patch,
                      },
                    },
                  })
                }
                onResult={(id) => change({ ...data, [workKey]: id })}
              />
            </section>
          )
        })}
      </div>
      <div className='space-y-5'>
        <section className='space-y-3 border-b pb-4'>
          <div className='flex items-center justify-between'>
            <h3 className='font-semibold'>{t('Storyboard')}</h3>
            <Button
              variant='outline'
              size='sm'
              disabled={busy || data.scenes.length >= 10}
              onClick={() => {
                change({ ...data, scenes: [...data.scenes, newScene()] })
                setSceneIndex(data.scenes.length)
              }}
            >
              <Plus />
              {t('Add scene')}
            </Button>
          </div>
          <div className='flex flex-wrap gap-2'>
            {data.scenes.map((item, index) => (
              <Button
                key={item.id}
                size='sm'
                variant={index === sceneIndex ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => setSceneIndex(index)}
              >
                {t('Scene {{number}}', { number: index + 1 })}
              </Button>
            ))}
          </div>
          {scene && (
            <div className='space-y-3'>
              <Textarea
                value={scene.notes}
                disabled={busy}
                maxLength={2000}
                aria-label={t('Scene prompt')}
                placeholder={t('Scene prompt')}
                onChange={(e) => updateScene({ notes: e.target.value })}
              />
              <Textarea
                value={scene.caption}
                disabled={busy}
                maxLength={480}
                aria-label={t('Subtitle and voiceover')}
                placeholder={t('Subtitle and voiceover')}
                onChange={(e) => updateScene({ caption: e.target.value })}
              />
              <div className='flex flex-wrap gap-2'>
                {(
                  [
                    { key: 'image', icon: ImageIcon, label: 'Image' },
                    { key: 'video', icon: Film, label: 'Video' },
                    { key: 'speech', icon: AudioLines, label: 'Voiceover' },
                  ] as const
                ).map((item) => (
                  <Button
                    key={item.key}
                    size='sm'
                    variant={stage === item.key ? 'default' : 'outline'}
                    disabled={busy}
                    onClick={() => setStage(item.key)}
                  >
                    <item.icon />
                    {t(item.label)}
                    {scene[item.key] && ' ✓'}
                  </Button>
                ))}
                <Button
                  size='icon'
                  variant='ghost'
                  disabled={busy}
                  aria-label={t('Delete scene')}
                  onClick={() => {
                    change({
                      ...data,
                      scenes: data.scenes.filter(
                        (item) => item.id !== scene.id
                      ),
                    })
                    setSceneIndex(Math.max(0, sceneIndex - 1))
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
              <StepRunner
                key={`${scene.id}:${stage}`}
                kind={stage}
                source='comic'
                catalog={catalog}
                prompt={scenePrompt}
                workID={scene[stage]}
                parents={parents}
                busy={busy}
                setBusy={setBusy}
                options={scene.options[stage] ?? blankOptions}
                onOptions={(patch) =>
                  updateScene({
                    options: {
                      ...scene.options,
                      [stage]: {
                        ...(scene.options[stage] ?? blankOptions),
                        ...patch,
                      },
                    },
                  })
                }
                onResult={(id) => updateScene({ [stage]: id })}
              />
            </div>
          )}
        </section>
        <section className='space-y-3'>
          <h3 className='font-semibold'>{t('Final video')}</h3>
          <div className='flex flex-wrap items-center gap-3 text-sm'>
            <label>
              <input
                type='checkbox'
                checked={data.captions}
                disabled={busy}
                onChange={(e) =>
                  change({ ...data, captions: e.target.checked })
                }
              />{' '}
              {t('Subtitles')}
            </label>
            <label>
              <input
                type='checkbox'
                checked={data.voiceover}
                disabled={busy}
                onChange={(e) =>
                  change({ ...data, voiceover: e.target.checked })
                }
              />{' '}
              {t('Voiceover')}
            </label>
            <Button
              disabled={busy || !videoReady || !catalog.compose}
              onClick={() => void compose()}
            >
              <Film />
              {t('Compose video')}
            </Button>
          </div>
          {!catalog.compose && (
            <p role='status' className='text-muted-foreground text-sm'>
              {t('Video composition is unavailable')}
            </p>
          )}
          <WorkOutput id={data.output} />
        </section>
      </div>
    </div>
  )
}

function WorkOutput({ id }: { id: string }) {
  const { t } = useTranslation()
  const work = useStudioWork(id)
  if (work.data) return <StudioResult work={work.data} />
  if (id && work.isError) {
    return (
      <Button size='sm' variant='outline' onClick={() => void work.refetch()}>
        {t('Retry')}
      </Button>
    )
  }
  return null
}

const blankOptions = {
  choice: '',
  refs: [] as Media[],
  voice: '',
  size: '',
  seconds: '',
  quality: '',
}
type Options = Pick<
  StepData,
  'choice' | 'refs' | 'voice' | 'size' | 'seconds' | 'quality'
>

function StepRunner({
  kind,
  source,
  prompt,
  workID,
  parents = [],
  inherited = [],
  missingInput = false,
  catalog,
  busy,
  setBusy,
  onResult,
  options: selected,
  onOptions: patch,
}: {
  kind: Kind
  source: 'comic' | 'canvas'
  prompt: string
  workID: string
  parents?: string[]
  inherited?: Media[]
  missingInput?: boolean
  catalog: Catalog
  busy: boolean
  setBusy: (value: boolean) => void
  onResult: (id: string, text?: string) => void
  options: Options
  onOptions: (patch: Partial<Options>) => void
}) {
  const { t } = useTranslation()
  const generate = useStudioGenerate()
  const [uploading, setUploading] = useState(false)
  const choices = catalog.models.filter((model) => model.kind === kind)
  const model =
    choices.find((entry) => choiceKey(entry) === selected.choice) ?? choices[0]
  const voice = model?.voices?.includes(selected.voice ?? '')
    ? selected.voice
    : model?.voices?.[0]
  const refLimit = model?.references ?? 0
  const canRun =
    model &&
    !missingInput &&
    !uploading &&
    (prompt.trim() || parents.length > 0) &&
    (kind !== 'vision' || parents.length || selected.refs.length)

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <StudioModelPicker
          choices={choices}
          value={model}
          disabled={busy || uploading}
          onChange={(entry) =>
            patch({
              ...blankOptions,
              refs: selected.refs,
              choice: choiceKey(entry),
            })
          }
        />
        {model?.sizes?.length ? (
          <OptionPicker
            label={t('Size')}
            value={selected.size ?? ''}
            options={model.sizes}
            onChange={(size) => patch({ size })}
            disabled={busy}
          />
        ) : null}
        {model?.seconds?.length ? (
          <OptionPicker
            label={t('Duration (s)')}
            value={selected.seconds ?? ''}
            options={model.seconds}
            onChange={(seconds) => patch({ seconds })}
            disabled={busy}
          />
        ) : null}
        {model?.qualities?.length ? (
          <OptionPicker
            label={t('Quality')}
            value={selected.quality ?? ''}
            options={model.qualities}
            onChange={(quality) => patch({ quality })}
            disabled={busy}
          />
        ) : null}
        {model?.voices?.length ? (
          <OptionPicker
            label={t('Voice')}
            value={voice ?? ''}
            options={model.voices}
            optional={false}
            onChange={(voice) => patch({ voice })}
            disabled={busy}
          />
        ) : null}
      </div>
      {refLimit > 0 && (
        <ReferenceInput
          media={selected.refs}
          limit={refLimit}
          onChange={(refs) => patch({ refs })}
          onUploadChange={setUploading}
          disabled={busy}
        />
      )}
      {kind === 'vision' &&
        source === 'canvas' &&
        refLimit > 0 &&
        catalog.compose && (
          <label className='relative inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs has-focus-visible:ring-2'>
            <Film className='size-4' />
            {t('Extract video frames')}
            <input
              type='file'
              accept='video/mp4,video/webm'
              aria-label={t('Extract video frames')}
              disabled={busy}
              className='absolute inset-0 size-full cursor-pointer opacity-0'
              onChange={async (event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (!file || busy) return
                setBusy(true)
                try {
                  const frames = await studio.videoFrames(file)
                  const refs =
                    refLimit === 1 || frames.length < 2
                      ? frames.slice(0, 1)
                      : [...frames.slice(0, 1), ...frames.slice(-1)]
                  patch({ refs })
                  await Promise.allSettled(
                    frames
                      .filter((frame) => !refs.includes(frame))
                      .map((frame) => studio.removeUpload(frame.id))
                  )
                } catch (error) {
                  toast.error(
                    getServerErrorMessage(
                      error,
                      t('Could not extract video frames')
                    )
                  )
                } finally {
                  setBusy(false)
                }
              }}
            />
          </label>
        )}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <PriceNotice />
        <Button
          size='sm'
          disabled={!canRun || busy}
          onClick={async () => {
            if (!model || busy) return
            setBusy(true)
            try {
              const outputs = await Promise.all(
                [...new Set(parents)].map((id) => studio.work(id))
              )
              if (
                outputs.some((item) =>
                  ['running', 'queued', 'archiving'].includes(item.status)
                )
              ) {
                throw new Error(t('Wait for connected steps to finish'))
              }
              if (outputs.some((item) => item.status !== 'completed')) {
                throw new Error(t('A connected step has no usable result'))
              }
              const text = outputs.flatMap((work) =>
                work.text ? [work.text] : []
              )
              const media = outputs.flatMap(
                (work) =>
                  work.media?.filter((file) =>
                    file.mime.startsWith('image/')
                  ) ?? []
              )
              const references = [
                ...new Set(
                  [...selected.refs, ...media, ...inherited].map(
                    (file) => file.id
                  )
                ),
              ].slice(0, refLimit)
              if (kind === 'vision' && !references.length) {
                throw new Error(t('Add a reference image'))
              }
              const request: Partial<Generation> = {
                references,
                voice,
                size: model.sizes?.includes(selected.size ?? '')
                  ? selected.size
                  : undefined,
                seconds: model.seconds?.includes(selected.seconds ?? '')
                  ? selected.seconds
                  : undefined,
                quality: model.qualities?.includes(selected.quality ?? '')
                  ? selected.quality
                  : undefined,
              }
              const finalPrompt = [prompt, ...text]
                .filter(Boolean)
                .join('\n\n')
                .slice(0, 12000)
              if (!finalPrompt.trim()) throw new Error(t('Enter a prompt'))
              const result = await generate(model, source, finalPrompt, request)
              onResult(result.id, result.text)
            } catch (error) {
              toast.error(getServerErrorMessage(error, t('Generation failed')))
            } finally {
              setBusy(false)
            }
          }}
        >
          <Play />
          {t(operations[kind])}
        </Button>
      </div>
      <WorkOutput id={workID} />
    </div>
  )
}
