import { useQueryClient } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import {
  Background,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useUpdateNodeInternals,
  useViewport,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CircleAlert,
  Expand,
  LayoutGrid,
  LoaderCircle,
  Map,
  Minus,
  MoreHorizontal,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Settings2,
  Text,
  Trash2,
  Undo2,
  Unlink,
  X,
} from 'lucide-react'
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { studio, studioKey, type Catalog, type Project } from './api'
import { PriceNotice, StudioResult } from './components'
import { DramaFields, DramaOutput } from './drama-fields'
import { estimateDrama, useDramaRunner } from './drama-run'
import { dramaStages } from './drama-stages'
import {
  arrangeDrama,
  dependencies,
  helperStages,
  isEpisodeRun,
  isRunnableStage,
  runStages,
  stages,
  writeDrama,
  type Drama,
  type Stage,
} from './drama-state'
import { useStudioWork } from './hooks'
import { StudioQueueBadge } from './studio-queue-badge'

import '@xyflow/react/dist/style.css'

type Tab = 'config' | 'result' | 'prompt'
type Document = { data: Drama; name: string }
type FlowNode = Node<{ stage: Stage }, 'drama'>
type NodeMeasurements = Partial<Record<Stage, FlowNode['measured']>>
type Pending = { ids: Stage[]; force: boolean }
type NodeContext = {
  data: Drama
  catalog: Catalog
  busy: boolean
  running?: Stage
  update: (patch: Partial<Drama>) => void
  upload: (active: boolean) => void
  inspect: (id: Stage, tab?: Tab) => void
  plan: (id?: Stage, downstream?: boolean, force?: boolean) => void
  remove: (id: Stage) => void
}
const CanvasContext = createContext<NodeContext | null>(null)
const PromptCodex = lazy(() => import('./prompt-codex'))

function DramaNode({ id, data: { stage }, selected }: NodeProps<FlowNode>) {
  const { t } = useTranslation()
  const context = useContext(CanvasContext)
  const [renaming, setRenaming] = useState(false)
  const updateNodeInternals = useUpdateNodeInternals()
  const portLayout = dependencies[stage]
    .filter((source) => context?.data.nodes.some((node) => node.id === source))
    .join(':')
  useEffect(() => {
    updateNodeInternals(id)
  }, [id, portLayout, updateNodeInternals])
  if (!context) return null
  const {
    data,
    catalog,
    busy,
    running,
    update,
    inspect,
    plan,
    remove,
    upload,
  } = context
  const { label, icon: Icon, tone } = dramaStages[stage]
  const title = data.titles[stage] || t(label)
  const inputs = dependencies[stage].filter((source) =>
    data.nodes.some((node) => node.id === source)
  )
  let hasResult = Object.keys(data.runs).some(
    (key) => key === stage || key.startsWith(`${stage}:`)
  )
  if (stage === 'script') hasResult = !!data.script
  if (stage === 'shots') hasResult = !!data.shots.length
  return (
    <article
      className='drama-node'
      data-selected={selected || undefined}
      aria-label={title}
    >
      <header className='drama-node-head'>
        <span className='drama-node-icon' data-tone={tone}>
          <Icon />
        </span>
        {renaming ? (
          <Input
            autoFocus
            className='nodrag'
            aria-label={t('Node name')}
            defaultValue={title}
            maxLength={80}
            onBlur={(event) => {
              if (!busy) {
                update({
                  titles: {
                    ...data.titles,
                    [stage]: event.target.value.trim(),
                  },
                })
              }
              setRenaming(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') setRenaming(false)
            }}
          />
        ) : (
          <strong
            title={t('Double-click to rename')}
            onDoubleClick={() => {
              if (!busy) setRenaming(true)
            }}
          >
            {title}
          </strong>
        )}
        {running === stage && (
          <LoaderCircle
            className='size-4 animate-spin'
            aria-label={t('Running')}
          />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                className='nodrag'
                size='icon-xs'
                variant='ghost'
                aria-label={t('Node actions')}
              />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='min-w-44'>
            <DropdownMenuItem onClick={() => inspect(stage)}>
              <Settings2 />
              {t('Configuration')}
            </DropdownMenuItem>
            {isRunnableStage(stage) && (
              <>
                <DropdownMenuItem disabled={busy} onClick={() => plan(stage)}>
                  <Play />
                  {t('Run this node')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={busy}
                  onClick={() => plan(stage, false, true)}
                >
                  <RotateCcw />
                  {t('Run without cache')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => inspect(stage, 'result')}>
                  <LayoutGrid />
                  {t('Results')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => inspect(stage, 'prompt')}>
                  <Text />
                  {t('View prompt')}
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem
              disabled={
                busy || !runStages(data, stage, true).some((id) => id !== stage)
              }
              onClick={() => plan(stage, true)}
            >
              <ArrowRight />
              {t('Run downstream')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant='destructive'
              disabled={busy}
              onClick={() => remove(stage)}
            >
              <Trash2 />
              {t('Delete node')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {inputs.map((source, i) => (
        <Handle
          key={source}
          type='target'
          id={source}
          position={Position.Left}
          style={{ top: 28 + i * 36 }}
        >
          <span
            className='drama-port-label'
            data-connected={
              data.edges.some(
                (edge) => edge.source === source && edge.target === stage
              ) || undefined
            }
          >
            {t(dramaStages[source].label)}
          </span>
        </Handle>
      ))}
      {stage !== 'film' && (
        <Handle type='source' position={Position.Right} style={{ top: 28 }} />
      )}
      <DramaFields
        id={stage}
        data={data}
        catalog={catalog}
        update={update}
        busy={busy}
        upload={upload}
      />
      {hasResult && (
        <footer>
          <Button
            className='nodrag'
            variant='ghost'
            size='xs'
            onClick={() => inspect(stage, 'result')}
          >
            <LayoutGrid />
            {t('Results')}
          </Button>
        </footer>
      )}
    </article>
  )
}

const nodeTypes = { drama: DramaNode }

export function DramaCanvas(props: {
  catalog: Catalog
  project: Project
  initial: Drama
  onClose: () => void
  fromCanvas?: boolean
}) {
  return (
    <ReactFlowProvider>
      <DramaEditor {...props} />
    </ReactFlowProvider>
  )
}

function DramaEditor({
  catalog,
  project,
  initial,
  onClose,
  fromCanvas,
}: {
  catalog: Catalog
  project: Project
  initial: Drama
  onClose: () => void
  fromCanvas?: boolean
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  const client = useQueryClient()
  const flow = useReactFlow<FlowNode, Edge>()
  const { zoom } = useViewport()
  const execute = useDramaRunner(catalog)
  const [document, setDocument] = useState<Document>({
    name: project.name,
    data: initial,
  })
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>(
    'saved'
  )
  const [running, setRunning] = useState<Stage>()
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [inspector, setInspector] = useState<{ id: Stage; tab: Tab }>()
  const [pending, setPending] = useState<Pending>()
  const [minimap, setMinimap] = useState(false)
  const [codex, setCodex] = useState(false)
  const [measurements, setMeasurements] = useState<NodeMeasurements>({})
  const current = useRef(document)
  const saved = useRef(document)
  const saves = useRef(Promise.resolve())
  const history = useRef<{ undo: Document[]; redo: Document[] }>({
    undo: [],
    redo: [],
  })
  const drag = useRef<Document | null>(null)
  const lock = useRef(false)
  const locked = busy || uploading
  const { data, name } = document

  function persist(value: Document) {
    const request = saves.current
      .catch(() => undefined)
      .then(async () => {
        if (saved.current === value) return
        setSaveState('saving')
        try {
          const state = writeDrama(value.data)
          if (new TextEncoder().encode(state).length > 60 * 1024) {
            throw new Error(
              t('The draft is too large. Shorten the script or scene prompts.')
            )
          }
          if (!value.name.trim()) throw new Error(t('Enter a project name'))
          await studio.saveProject({
            ...project,
            state,
            name: value.name.trim(),
          })
          void client.invalidateQueries({
            queryKey: [...studioKey, 'projects'],
            refetchType: 'none',
          })
          saved.current = value
          if (current.current === value) setSaveState('saved')
        } catch (error) {
          setSaveState('failed')
          throw error
        }
      })
    saves.current = request
    return request
  }

  useEffect(() => {
    if (busy || saved.current === document) return
    const timer = window.setTimeout(() => {
      void persist(document).catch(() => undefined)
    }, 660)
    return () => window.clearTimeout(timer)
    // Each document snapshot owns its debounce; the save queue lives in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, busy])

  useBlocker({
    enableBeforeUnload: () =>
      saved.current !== current.current || lock.current || uploading,
    shouldBlockFn: async () => {
      if (lock.current || locked) {
        toast.info(t('Please wait for the current generation to complete'))
        return true
      }
      if (saved.current === current.current) return false
      return !(await saveBeforeLeaving())
    },
  })

  function record(before: Document) {
    history.current = {
      undo: [...history.current.undo.slice(-39), before],
      redo: [],
    }
  }

  function change(next: Document, track = true) {
    if (track) record(current.current)
    current.current = next
    setDocument(next)
    if (saved.current !== next) setSaveState('saving')
  }

  function update(patch: Partial<Drama>, track = true) {
    change(
      { ...current.current, data: { ...current.current.data, ...patch } },
      track
    )
  }

  function navigateHistory(direction: 'undo' | 'redo') {
    const next = history.current[direction].pop()
    if (!next) return
    history.current[direction === 'undo' ? 'redo' : 'undo'].push(
      current.current
    )
    const active = current.current.data
    const runs =
      next.data.episode === active.episode
        ? active.runs
        : Object.fromEntries(
            Object.entries(active.runs).filter(([key]) => !isEpisodeRun(key))
          )
    change(
      { ...next, data: { ...next.data, runs: { ...next.data.runs, ...runs } } },
      false
    )
  }

  async function saveBeforeLeaving() {
    if (lock.current || locked) return false
    lock.current = true
    setBusy(true)
    try {
      await persist(current.current)
      return true
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Could not save project')))
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  function plan(id?: Stage, downstream = false, force = false) {
    if (locked || lock.current) return
    const ids = runStages(current.current.data, id, downstream)
    if (ids.length) setPending({ ids, force })
  }

  async function run() {
    if (!pending || locked || lock.current) return
    lock.current = true
    setPending(undefined)
    setBusy(true)
    try {
      await persist(current.current)
      await execute({
        initial: current.current.data,
        name: current.current.name,
        ...pending,
        onStage: setRunning,
        persist: async (value) => {
          const next = { ...current.current, data: value }
          change(next, false)
          await persist(next)
        },
      })
      const last = pending.ids.at(-1)
      if (last) setInspector({ id: last, tab: 'result' })
      toast.success(t('Workflow finished'))
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Could not finish workflow')))
    } finally {
      lock.current = false
      setRunning(undefined)
      setBusy(false)
    }
  }

  function remove(id: Stage) {
    if (locked) return
    update({
      nodes: data.nodes.filter((node) => node.id !== id),
      edges: data.edges.filter(
        (edge) => edge.source !== id && edge.target !== id
      ),
    })
    if (inspector?.id === id) setInspector(undefined)
  }

  function inspect(id: Stage, tab: Tab = 'config') {
    setInspector({ id, tab })
  }

  function placeNode(id: Stage) {
    const viewport = flow.getViewport()
    const x = (140 - viewport.x) / viewport.zoom
    let y = (115 - viewport.y) / viewport.zoom
    const column = data.nodes
      .filter((node) => {
        const width = measurements[node.id]?.width ?? 336
        return node.position.x < x + 366 && node.position.x + width + 30 > x
      })
      .sort((a, b) => a.position.y - b.position.y)
    for (const node of column) {
      const bottom = node.position.y + (measurements[node.id]?.height ?? 280)
      if (bottom + 30 <= y) continue
      if (node.position.y > y + 310) break
      y = bottom + 30
    }
    return { id, position: { x, y } }
  }

  function focusNode(id: Stage) {
    const node = data.nodes.find((entry) => entry.id === id)
    if (node) {
      const measured = flow.getNode(id)?.measured
      void flow.setCenter(
        node.position.x + (measured?.width ?? 336) / 2,
        node.position.y + (measured?.height ?? 260) / 2,
        { zoom: Math.max(0.68, zoom), duration: 250 }
      )
    } else if (!locked) {
      const node = placeNode(id)
      update({ nodes: [...data.nodes, node] })
      void flow.setCenter(node.position.x + 168, node.position.y + 140, {
        zoom: Math.max(0.68, zoom),
        duration: 250,
      })
    } else return
    inspect(id)
  }

  const valid = ({ source, target, targetHandle }: Connection | Edge) => {
    const from = source as Stage
    const to = target as Stage
    return (
      !locked &&
      targetHandle === from &&
      !!dependencies[to]?.includes(from) &&
      !data.edges.some(
        (edge) => edge.source === source && edge.target === target
      )
    )
  }
  const selectedID = inspector?.id
  const nodes = useMemo<FlowNode[]>(
    () =>
      data.nodes.map((node) => ({
        ...node,
        type: 'drama',
        data: { stage: node.id },
        dragHandle: '.drama-node-head',
        measured: measurements[node.id],
        selected: selectedID === node.id,
      })),
    [data.nodes, measurements, selectedID]
  )
  const edges: Edge[] = data.edges.map(({ source, target }) => ({
    id: `${source}:${target}`,
    source,
    target,
    targetHandle: source,
  }))
  const estimate = pending
    ? estimateDrama(data, pending.ids, pending.force)
    : []
  const active =
    inspector && data.nodes.some((node) => node.id === inspector.id)
      ? inspector
      : undefined
  const selectedNode = active ? dramaStages[active.id] : undefined
  const saveStatus = {
    saved: { Icon: Check, label: t('Saved') },
    failed: { Icon: CircleAlert, label: t('Save failed') },
    saving: { Icon: LoaderCircle, label: t('Saving…') },
  }[saveState]
  const canvasActions = [
    {
      Icon: Minus,
      label: t('Zoom out'),
      action: () => void flow.zoomOut({ duration: 150 }),
    },
    {
      Icon: Plus,
      label: t('Zoom in'),
      action: () => void flow.zoomIn({ duration: 150 }),
    },
    {
      Icon: Expand,
      label: t('Fit view'),
      shortcut: 'Shift+1',
      action: () =>
        void flow.fitView({ maxZoom: 0.9, padding: 0.17, duration: 250 }),
    },
    {
      Icon: Undo2,
      label: t('Undo'),
      shortcut: 'Control+Z',
      action: () => navigateHistory('undo'),
      disabled: locked || !history.current.undo.length,
    },
    {
      Icon: Redo2,
      label: t('Redo'),
      shortcut: 'Control+Shift+Z',
      action: () => navigateHistory('redo'),
      disabled: locked || !history.current.redo.length,
    },
    {
      Icon: Map,
      label: t('Minimap'),
      action: () => setMinimap(!minimap),
      pressed: minimap,
    },
  ]

  return (
    <section
      className='drama-canvas'
      aria-label={t('Comic studio')}
      onKeyDown={(event) => {
        if (
          event.target instanceof HTMLElement &&
          event.target.closest(
            'input, textarea, select, [contenteditable], [role="dialog"]'
          )
        ) {
          return
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          event.code === 'KeyZ' &&
          !locked
        ) {
          event.preventDefault()
          navigateHistory(event.shiftKey ? 'redo' : 'undo')
        } else if (event.shiftKey && event.code === 'Digit1') {
          event.preventDefault()
          void flow.fitView({ maxZoom: 0.9, padding: 0.17, duration: 250 })
        } else if (event.key === '+' || event.key === '=') {
          void flow.zoomIn({ duration: 150 })
        } else if (event.key === '-') {
          void flow.zoomOut({ duration: 150 })
        }
      }}
      tabIndex={0}
    >
      <CanvasContext.Provider
        value={{
          data,
          catalog,
          busy: locked,
          running,
          update,
          inspect,
          plan,
          remove,
          upload: setUploading,
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          minZoom={0.16}
          maxZoom={1.6}
          defaultViewport={{ x: 110, y: 100, zoom: 0.68 }}
          nodesDraggable={!locked}
          nodesConnectable={!locked}
          edgesReconnectable={false}
          deleteKeyCode={null}
          isValidConnection={valid}
          onConnect={(edge) => {
            if (valid(edge)) {
              update({
                edges: [
                  ...data.edges,
                  {
                    source: edge.source as Stage,
                    target: edge.target as Stage,
                  },
                ],
              })
            }
          }}
          onEdgeContextMenu={(event, edge) => {
            event.preventDefault()
            if (!locked) {
              update({
                edges: data.edges.filter(
                  ({ source, target }) => edge.id !== `${source}:${target}`
                ),
              })
            }
          }}
          onNodeDragStart={() => {
            drag.current = current.current
          }}
          onNodesChange={(changes) => {
            const sizes = changes.filter((item) => item.type === 'dimensions')
            if (sizes.length) {
              setMeasurements((previous) => {
                const next = { ...previous }
                let changed = false
                for (const { id, dimensions } of sizes) {
                  const stage = id as Stage
                  if (
                    dimensions &&
                    (next[stage]?.width !== dimensions.width ||
                      next[stage]?.height !== dimensions.height)
                  ) {
                    next[stage] = dimensions
                    changed = true
                  }
                }
                return changed ? next : previous
              })
            }
            if (locked) return
            const moves = changes.filter((item) => item.type === 'position')
            if (!moves.length) return
            update(
              {
                nodes: current.current.data.nodes.map((node) => ({
                  ...node,
                  position:
                    moves.find((move) => move.id === node.id)?.position ??
                    node.position,
                })),
              },
              !drag.current
            )
          }}
          onNodeDragStop={() => {
            if (drag.current && drag.current !== current.current) {
              record(drag.current)
              change({ ...current.current }, false)
            }
            drag.current = null
          }}
        >
          <Background gap={18} size={1} className='drama-dots' />
          {minimap && (
            <MiniMap
              position='bottom-right'
              pannable
              zoomable
              ariaLabel={t('Minimap')}
            />
          )}
        </ReactFlow>
      </CanvasContext.Provider>
      <header className='drama-toolbar'>
        <div className='drama-pill drama-project-tools'>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t(fromCanvas ? 'Back to canvases' : 'Back to comics')}
            title={t(fromCanvas ? 'Back to canvases' : 'Back to comics')}
            onClick={async () => {
              if (await saveBeforeLeaving()) onClose()
            }}
            disabled={locked}
          >
            <ArrowLeft />
          </Button>
          <Input
            aria-label={t('Project name')}
            value={name}
            disabled={locked}
            onChange={(event) => {
              if (new TextEncoder().encode(event.target.value).length <= 240) {
                change({ ...current.current, name: event.target.value })
              }
            }}
          />
          <Button
            size='xs'
            variant='ghost'
            className='drama-save'
            role='status'
            onClick={() =>
              void persist(current.current).catch((error) =>
                toast.error(
                  getServerErrorMessage(error, t('Could not save project'))
                )
              )
            }
            disabled={locked}
          >
            <saveStatus.Icon
              className={saveState === 'saving' ? 'animate-spin' : undefined}
            />
            {saveStatus.label}
          </Button>
        </div>
        <div className='drama-pill drama-run-tools'>
          <StudioQueueBadge />
          <Button
            size='sm'
            variant='outline'
            onClick={() => {
              update({ nodes: arrangeDrama(data.nodes, data.edges) })
              requestAnimationFrame(() => {
                void flow.fitView({
                  maxZoom: 0.9,
                  padding: 0.17,
                  duration: 250,
                })
              })
            }}
            disabled={locked}
          >
            <LayoutGrid />
            {t('Arrange')}
          </Button>
          <Button
            size='sm'
            className='studio-primary'
            disabled={locked || !runStages(data).length}
            onClick={() => plan()}
          >
            {busy ? <LoaderCircle className='animate-spin' /> : <Play />}
            {t(busy ? 'Running' : 'Run all')}
          </Button>
        </div>
      </header>
      <nav className='drama-pill drama-node-rail' aria-label={t('Node types')}>
        {[
          helperStages,
          stages.filter(
            (id) =>
              id !== 'idea' || !data.nodes.some((node) => node.id === 'idea')
          ),
        ].map((group) => (
          <div key={group[0]} className='drama-node-group'>
            {group.map((id) => {
              const { icon: Icon, tone, label } = dramaStages[id]
              return (
                <Button
                  key={id}
                  size='icon-sm'
                  className='drama-node-icon'
                  data-tone={tone}
                  aria-label={t(label)}
                  title={t(label)}
                  onClick={() => focusNode(id)}
                  aria-pressed={active?.id === id}
                  disabled={
                    locked && !data.nodes.some((node) => node.id === id)
                  }
                >
                  <Icon />
                </Button>
              )
            })}
          </div>
        ))}
        <div className='drama-node-group'>
          <Button
            size='icon-sm'
            className='drama-node-icon'
            aria-label={t('Prompt gallery')}
            title={t('Prompt gallery')}
            disabled={locked}
            onClick={() => setCodex(true)}
          >
            <BookOpen />
          </Button>
        </div>
      </nav>
      <div
        className='drama-pill drama-viewport-tools'
        aria-label={t('Canvas controls')}
      >
        {canvasActions.map(
          ({ Icon, label, action, disabled, pressed, shortcut }, idx) => (
            <span key={label} className='drama-viewport-action'>
              {idx === 1 && (
                <Button
                  size='sm'
                  variant='ghost'
                  className='drama-zoom'
                  aria-label={t('Reset zoom to 100%')}
                  title={t('Reset zoom to 100%')}
                  onClick={() => void flow.zoomTo(1, { duration: 150 })}
                >
                  {formatNumber(Math.round(zoom * 100), toIntlLocale(language))}
                  %
                </Button>
              )}
              <Button
                size='icon-sm'
                variant='ghost'
                onClick={action}
                disabled={disabled}
                aria-label={label}
                aria-keyshortcuts={shortcut}
                title={shortcut ? `${label} (${shortcut})` : label}
                aria-pressed={pressed}
              >
                <Icon />
              </Button>
            </span>
          )
        )}
      </div>
      {active && selectedNode && (
        <aside
          className='drama-inspector'
          aria-label={data.titles[active.id] || t(selectedNode.label)}
        >
          <header>
            <span className='drama-node-icon' data-tone={selectedNode.tone}>
              <selectedNode.icon />
            </span>
            <div className='me-auto min-w-0'>
              <strong>{data.titles[active.id] || t(selectedNode.label)}</strong>
              <p>{t(selectedNode.description)}</p>
            </div>
            <Button
              size='icon-sm'
              variant='ghost'
              aria-label={t('Close')}
              onClick={() => setInspector(undefined)}
            >
              <X />
            </Button>
          </header>
          <Tabs
            key={active.id}
            value={active.tab}
            onValueChange={(tab) => inspect(active.id, tab as Tab)}
          >
            <TabsList className='w-full'>
              <TabsTrigger value='config'>{t('Configuration')}</TabsTrigger>
              <TabsTrigger value='result'>{t('Results')}</TabsTrigger>
              <TabsTrigger value='prompt'>{t('Prompt')}</TabsTrigger>
            </TabsList>
            <TabsContent value='config'>
              <DramaFields
                id={active.id}
                data={data}
                catalog={catalog}
                update={update}
                busy={locked}
                inspector
                upload={setUploading}
              />
              <div className='drama-connections'>
                {data.edges
                  .filter(({ target }) => target === active.id)
                  .map((edge) => (
                    <Button
                      key={edge.source}
                      size='xs'
                      variant='outline'
                      disabled={locked}
                      aria-label={`${t('Disconnect input')}: ${t(dramaStages[edge.source].label)}`}
                      onClick={() =>
                        update({
                          edges: data.edges.filter((item) => item !== edge),
                        })
                      }
                    >
                      <Unlink />
                      {t(dramaStages[edge.source].label)}
                    </Button>
                  ))}
              </div>
            </TabsContent>
            <TabsContent value='result'>
              <fieldset disabled={locked}>
                <DramaOutput id={active.id} data={data} update={update} />
              </fieldset>
            </TabsContent>
            <TabsContent value='prompt'>
              <DramaTrace id={active.id} data={data} />
            </TabsContent>
          </Tabs>
        </aside>
      )}
      <Dialog open={codex} onOpenChange={setCodex}>
        <DialogContent className='drama-codex-dialog studio-page sm:max-w-none'>
          <DialogTitle className='sr-only'>{t('Prompt gallery')}</DialogTitle>
          <Suspense fallback={<p>{t('Loading…')}</p>}>
            {codex && (
              <PromptCodex
                active
                onUse={(terms) => {
                  const entry = data.helpers.prompt ?? { prompt: '', refs: [] }
                  const hasPrompt = data.nodes.some(({ id }) => id === 'prompt')
                  update({
                    nodes: hasPrompt
                      ? data.nodes
                      : [...data.nodes, placeNode('prompt')],
                    helpers: {
                      ...data.helpers,
                      prompt: {
                        ...entry,
                        prompt: [entry.prompt, terms.join(', ')]
                          .filter(Boolean)
                          .join('\n')
                          .slice(0, 4000),
                      },
                    },
                  })
                  setCodex(false)
                  inspect('prompt')
                }}
              />
            )}
          </Suspense>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(open) => {
          if (!open) setPending(undefined)
        }}
        title={t(pending?.force ? 'Run without cache' : 'Confirm workflow run')}
        confirmText={t('Run')}
        handleConfirm={() => void run()}
        desc={
          <div className='space-y-2'>
            <ul className='drama-call-list'>
              {estimate.map(({ id, count }) => (
                <li key={id}>
                  <span>{t(dramaStages[id].label)}</span>
                  <strong>
                    {t('Estimated calls: {{number}}', { number: count })}
                  </strong>
                </li>
              ))}
            </ul>
            <PriceNotice
              calls={estimate.reduce((sum, item) => sum + item.count, 0)}
            />
            <p>
              {t(
                'Actual calls depend on the generated scenes, reference assets and available cached results.'
              )}
            </p>
            {pending?.force && (
              <p>{t('This run can charge again for existing results.')}</p>
            )}
          </div>
        }
      />
    </section>
  )
}

function DramaTrace({ id, data }: { id: Stage; data: Drama }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const entries = Object.entries(data.runs).filter(
    ([key]) => key === id || key.startsWith(`${id}:`)
  )
  const workID = entries.some(([, run]) => run.id === selected)
    ? selected
    : (entries[0]?.[1].id ?? '')
  const work = useStudioWork(workID)
  if (!workID) return <p className='drama-trace-empty'>{t('No results yet')}</p>
  return (
    <div className='drama-prompt drama-result'>
      {entries.length > 1 && (
        <select
          aria-label={t('Results')}
          value={workID}
          onChange={(event) => setSelected(event.target.value)}
        >
          {entries.map(([key, run], index) => (
            <option key={key} value={run.id}>
              {data.assets.find((asset) => key === `assets:${asset.id}`)
                ?.name || t('Scene {{number}}', { number: index + 1 })}
            </option>
          ))}
        </select>
      )}
      {work.data ? (
        <>
          <div className='flex items-center justify-between gap-2'>
            <strong>{t('Prompt')}</strong>
            <CopyButton value={work.data.prompt} />
          </div>
          <pre>{work.data.prompt}</pre>
          {work.data.model && (
            <pre>
              {JSON.stringify(
                {
                  model: work.data.model,
                  group: work.data.group,
                  ...work.data.parameters,
                },
                null,
                2
              )}
            </pre>
          )}
          <strong>{t('Results')}</strong>
          <StudioResult work={work.data} />
        </>
      ) : (
        <p>{t(work.isError ? 'Could not load works' : 'Loading…')}</p>
      )}
    </div>
  )
}
