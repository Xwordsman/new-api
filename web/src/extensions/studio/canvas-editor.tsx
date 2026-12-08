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
  ImagePlus,
  LayoutGrid,
  LayoutTemplate,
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
  Type,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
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

import { studio, studioKey, type Catalog } from './api'
import { CanvasFields, CanvasResults } from './canvas-fields'
import { CanvasTemplatePicker, type CanvasProject } from './canvas-library'
import { canvasRunEstimate, canvasRunIds, useCanvasRunner } from './canvas-run'
import {
  arrangeCanvas,
  canvasDrama,
  canvasLimit,
  connectCanvas,
  isInput,
  isScriptStage,
  newCanvasNode,
  nodeStage,
  scriptStages,
  type Canvas,
  type CanvasNode,
  type CanvasNodeData,
  type CanvasStage,
} from './canvas-state'
import { newCanvas } from './canvas-templates'
import { PriceNotice } from './components'
import { DramaFields, DramaOutput } from './drama-fields'
import { dramaStages } from './drama-stages'
import { helperStages, newDrama, type Drama } from './drama-state'
import { StudioQueueBadge } from './studio-queue-badge'

import '@xyflow/react/dist/style.css'

type Tab = 'config' | 'result' | 'prompt'
type FlowNode = Node<CanvasNodeData, 'canvas'>
type Document = { name: string; canvas: Canvas }
type EditorProps = CanvasProject & { catalog: Catalog; onClose: () => void }
type EditorContext = {
  catalog: Catalog
  canvas: Canvas
  locked: boolean
  running?: string
  change: (id: string, patch: Partial<CanvasNodeData>) => void
  changeDrama: (patch: Partial<Drama>) => void
  upload: (busy: boolean) => void
  inspect: (id: string, tab?: Tab) => void
  plan: (id?: string, downstream?: boolean, force?: boolean) => void
  remove: (id: string) => void
}
const Context = createContext<EditorContext | null>(null)
const PromptCodex = lazy(() => import('./prompt-codex'))

function CanvasConfiguration({
  id,
  data,
  context,
  inspector,
}: {
  id: string
  data: CanvasNodeData
  context: EditorContext
  inspector?: boolean
}) {
  const stage = nodeStage(data)
  return isScriptStage(stage) ? (
    <DramaFields
      id={stage}
      data={canvasDrama(context.canvas)}
      catalog={context.catalog}
      update={context.changeDrama}
      busy={context.locked}
      upload={context.upload}
      inspector={inspector}
    />
  ) : (
    <CanvasFields
      data={data}
      catalog={context.catalog}
      change={(patch) => context.change(id, patch)}
      busy={context.locked}
      upload={context.upload}
      linked={context.canvas.edges.some((edge) => edge.target === id)}
    />
  )
}

function CanvasCard({ id, data, selected }: NodeProps<FlowNode>) {
  const { t } = useTranslation()
  const context = useContext(Context)
  const [renaming, setRenaming] = useState(false)
  if (!context) return null
  const stage = nodeStage(data)
  const meta = dramaStages[stage === 'voice' ? 'speech' : stage]
  const ready =
    data.work ||
    data.refs.length ||
    Object.keys(context.canvas.drama?.runs ?? {}).some(
      (key) => key === stage || key.startsWith(`${stage}:`)
    )
  return (
    <article
      className='drama-node canvas-node'
      aria-label={data.title}
      data-selected={selected || undefined}
    >
      <header className='drama-node-head'>
        <span className='drama-node-icon' data-tone={meta.tone}>
          <meta.icon />
        </span>
        {renaming ? (
          <Input
            className='nodrag nopan'
            aria-label={t('Node name')}
            defaultValue={data.title}
            autoFocus
            maxLength={80}
            onBlur={(event) => {
              if (event.target.value.trim()) {
                context.change(id, { title: event.target.value.trim() })
              }
              setRenaming(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') {
                event.currentTarget.value = data.title
                setRenaming(false)
              }
            }}
          />
        ) : (
          <strong
            title={t('Double-click to rename')}
            onDoubleClick={(event) => {
              event.stopPropagation()
              if (!context.locked) setRenaming(true)
            }}
          >
            {data.title}
          </strong>
        )}
        {context.running === id && (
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
          <DropdownMenuContent align='end'>
            <DropdownMenuItem onClick={() => context.inspect(id)}>
              <Settings2 />
              {t('Configuration')}
            </DropdownMenuItem>
            {!isInput(stage) && (
              <>
                <DropdownMenuItem
                  disabled={context.locked}
                  onClick={() => context.plan(id)}
                >
                  <Play />
                  {t('Run this node')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={context.locked}
                  onClick={() => context.plan(id, false, true)}
                >
                  <RotateCcw />
                  {t('Run without cache')}
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem
              disabled={
                context.locked ||
                !context.canvas.edges.some((edge) => edge.source === id)
              }
              onClick={() => context.plan(id, true)}
            >
              <ArrowRight />
              {t('Run downstream')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => context.inspect(id, 'prompt')}>
              <Text />
              {t('View prompt')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant='destructive'
              disabled={context.locked}
              onClick={() => context.remove(id)}
            >
              <Trash2 />
              {t('Delete node')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {!isInput(stage) && (
        <Handle type='target' position={Position.Left} style={{ top: 28 }} />
      )}
      {stage !== 'film' && (
        <Handle type='source' position={Position.Right} style={{ top: 28 }} />
      )}
      <CanvasConfiguration id={id} data={data} context={context} />
      {!!ready && (
        <footer>
          <Button
            className='nodrag'
            size='xs'
            variant='ghost'
            onClick={() => context.inspect(id, 'result')}
          >
            <LayoutGrid />
            {t('Results')}
          </Button>
        </footer>
      )}
    </article>
  )
}
const nodeTypes = { canvas: CanvasCard }

export default function CanvasEditor(props: EditorProps) {
  return (
    <ReactFlowProvider>
      <Workspace {...props} />
    </ReactFlowProvider>
  )
}

function Workspace({
  catalog,
  project,
  canvas: initial,
  onClose,
}: EditorProps) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const flow = useReactFlow<FlowNode, Edge>()
  const { zoom } = useViewport()
  const root = useRef<HTMLElement>(null)
  const execute = useCanvasRunner(catalog)
  const [document, setDocument] = useState<Document>({
    name: project.name,
    canvas: initial,
  })
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'failed'>(
    'saved'
  )
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [running, setRunning] = useState<string>()
  const [inspector, setInspector] = useState<{ id: string; tab: Tab }>()
  const [selected, setSelected] = useState<{
    nodes: string[]
    edges: string[]
  }>({ nodes: [], edges: [] })
  const [pending, setPending] = useState<{ ids: string[]; refresh: string[] }>()
  const [minimap, setMinimap] = useState(false)
  const [templates, setTemplates] = useState(false)
  const [codex, setCodex] = useState(false)
  const [measurements, setMeasurements] = useState<
    Record<string, FlowNode['measured']>
  >({})
  const lock = useRef(false)
  const uploadLock = useRef(false)
  const history = useRef<{ undo: Document[]; redo: Document[] }>({
    undo: [],
    redo: [],
  })
  const drag = useRef<Document | null>(null)
  const current = useRef(document)
  const saved = useRef(document)
  const saves = useRef(Promise.resolve())
  const locked = busy || uploading
  const { canvas, name } = document

  function persist(value: Document) {
    const request = saves.current
      .catch(() => undefined)
      .then(async () => {
        if (value === saved.current) return
        try {
          if (!value.name.trim()) throw new Error(t('Enter a project name'))
          const state = JSON.stringify(value.canvas)
          if (new TextEncoder().encode(state).length > 60 * 1024) {
            throw new Error(
              t('The draft is too large. Shorten the script or scene prompts.')
            )
          }
          await studio.saveProject({
            ...project,
            name: value.name.trim(),
            state,
          })
          saved.current = value
          if (current.current === value) setSaveStatus('saved')
          void client.invalidateQueries({
            queryKey: [...studioKey, 'projects'],
            refetchType: 'none',
          })
        } catch (error) {
          if (current.current === value) setSaveStatus('failed')
          throw error
        }
      })
    saves.current = request
    return request
  }

  useEffect(() => {
    if (busy || saved.current === document) return
    const id = window.setTimeout(() => {
      if (!drag.current) void persist(document).catch(() => undefined)
    }, 650)
    return () => clearTimeout(id)
    // The queue and the captured document belong to this workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, document])

  useBlocker({
    enableBeforeUnload: () =>
      lock.current || uploadLock.current || saved.current !== current.current,
    shouldBlockFn: async () => {
      if (lock.current || uploadLock.current) {
        toast.info(t('Please wait for the current generation to complete'))
        return true
      }
      return !(await finishSaving())
    },
  })

  async function finishSaving() {
    if (lock.current || uploadLock.current) return false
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
    setSaveStatus('saving')
  }

  function patch(next: Partial<Canvas>, track = true) {
    change(
      { ...current.current, canvas: { ...current.current.canvas, ...next } },
      track
    )
  }

  function changeNode(id: string, update: Partial<CanvasNodeData>) {
    patch({
      nodes: current.current.canvas.nodes.map((node) =>
        node.id === id ? { ...node, data: { ...node.data, ...update } } : node
      ),
    })
  }

  function navigateHistory(dir: 'undo' | 'redo') {
    const previous = history.current[dir].pop()
    if (!previous) return
    const active = current.current
    history.current[dir === 'undo' ? 'redo' : 'undo'].push(active)
    const nodes = previous.canvas.nodes.map((node) => {
      const fresh = active.canvas.nodes.find((item) => item.id === node.id)
      return fresh?.data.run
        ? {
            ...node,
            data: { ...node.data, work: fresh.data.work, run: fresh.data.run },
          }
        : node
    })
    change({ ...previous, canvas: { ...previous.canvas, nodes } }, false)
  }

  function upload(active: boolean) {
    uploadLock.current = active
    setUploading(active)
  }

  function inspect(id: string, tab: Tab = 'config') {
    setSelected({ nodes: [id], edges: [] })
    setInspector({ id, tab })
  }

  function fit() {
    void flow.fitView({ maxZoom: 0.95, padding: 0.15, duration: 220 })
  }

  function add(
    stage: CanvasStage,
    point?: CanvasNode['position'],
    options?: Partial<CanvasNodeData>
  ) {
    const data = current.current.canvas
    if (data.nodes.length >= canvasLimit) {
      toast.info(t('Canvas limit: {{count}} nodes', { count: canvasLimit }))
      return
    }
    if (isScriptStage(stage)) {
      const existing = data.nodes.find((node) => nodeStage(node.data) === stage)
      if (existing) {
        void flow.setCenter(
          existing.position.x + 168,
          existing.position.y + 130,
          { zoom: Math.max(zoom, 0.65), duration: 220 }
        )
        inspect(existing.id)
        return
      }
    }
    const rect = root.current?.getBoundingClientRect()
    const position =
      point ??
      flow.screenToFlowPosition({
        x: (rect?.left ?? 0) + 120,
        y: (rect?.top ?? 0) + 116,
      })
    if (!point) {
      const column = data.nodes
        .filter((node) => Math.abs(node.position.x - position.x) < 365)
        .sort((a, b) => a.position.y - b.position.y)
      for (const node of column) {
        const bottom = node.position.y + (measurements[node.id]?.height ?? 290)
        if (bottom + 30 <= position.y) continue
        if (node.position.y > position.y + 440) break
        position.y = bottom + 35
      }
    }
    const node = newCanvasNode(
      stage,
      t(dramaStages[stage === 'voice' ? 'speech' : stage].label),
      position,
      options
    )
    patch({
      nodes: [...data.nodes, node],
      drama: isScriptStage(stage) ? (data.drama ?? newDrama()) : data.drama,
    })
    setSelected({ nodes: [node.id], edges: [] })
    if (!point) {
      void flow.setCenter(position.x + 168, position.y + 130, {
        zoom: Math.max(zoom, 0.6),
        duration: 220,
      })
    }
  }

  function remove(nodes: string[], edges: string[] = []) {
    const active = current.current.canvas
    patch({
      nodes: active.nodes.filter(({ id }) => !nodes.includes(id)),
      edges: active.edges.filter(
        ({ id, source, target }) =>
          !edges.includes(id) &&
          !nodes.includes(source) &&
          !nodes.includes(target)
      ),
    })
    if (inspector && nodes.includes(inspector.id)) setInspector(undefined)
    setSelected({ nodes: [], edges: [] })
  }

  function plan(id?: string, downstream = false, force = false) {
    if (lock.current || uploadLock.current) return
    const graph = current.current.canvas
    const ids = canvasRunIds(graph, id, downstream)
    if (!ids) toast.error(t('Remove circular connections before running'))
    else if (ids.length) {
      const refresh = force
        ? (canvasRunIds(graph, id, downstream, false) ?? [])
        : []
      setPending({ ids, refresh })
    }
  }

  async function run() {
    if (!pending || lock.current || uploadLock.current) return
    lock.current = true
    setBusy(true)
    setPending(undefined)
    try {
      await persist(current.current)
      await execute({
        ids: pending.ids,
        refresh: new Set(pending.refresh),
        initial: current.current.canvas,
        name: current.current.name,
        onStage: setRunning,
        persist: async (canvas) => {
          patch(canvas, false)
          await persist(current.current)
        },
      })
      const last = pending.ids.at(-1)
      if (last) inspect(last, 'result')
      toast.success(t('Workflow finished'))
    } catch (error) {
      toast.error(getServerErrorMessage(error, t('Could not finish workflow')))
    } finally {
      lock.current = false
      setRunning(undefined)
      setBusy(false)
    }
  }

  const context: EditorContext = {
    catalog,
    canvas,
    locked,
    running,
    change: changeNode,
    upload,
    inspect,
    plan,
    changeDrama: (update) =>
      patch({
        drama: { ...(current.current.canvas.drama ?? newDrama()), ...update },
      }),
    remove: (id) => remove([id]),
  }
  const active = canvas.nodes.find((node) => node.id === inspector?.id)
  const activeStage = active && nodeStage(active.data)
  const drama = canvas.drama && canvasDrama(canvas)
  const resultIds =
    activeStage && isScriptStage(activeStage)
      ? Object.entries(drama?.runs ?? {}).flatMap(([key, run]) =>
          key === activeStage || key.startsWith(`${activeStage}:`)
            ? [run.id]
            : []
        )
      : (active?.data.run?.ids ?? (active?.data.work ? [active.data.work] : []))
  const nodes = useMemo<FlowNode[]>(
    () =>
      canvas.nodes.map((node) => ({
        ...node,
        type: 'canvas',
        selected: selected.nodes.includes(node.id),
        measured: measurements[node.id],
        dragHandle: '.drama-node-head',
      })),
    [canvas.nodes, selected.nodes, measurements]
  )
  const edges = useMemo(
    () =>
      canvas.edges.map((edge) => ({
        ...edge,
        selected: selected.edges.includes(edge.id),
      })),
    [canvas.edges, selected.edges]
  )
  const valid = ({ source, target }: Connection | Edge) =>
    !locked && connectCanvas(current.current.canvas, source, target)
  const save = {
    saved: { icon: Check, label: 'Saved' },
    saving: { icon: LoaderCircle, label: 'Saving…' },
    failed: { icon: CircleAlert, label: 'Save failed' },
  }[saveStatus]
  const tools = [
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
    { Icon: Expand, label: t('Fit view'), action: fit },
    {
      Icon: Undo2,
      label: t('Undo'),
      action: () => navigateHistory('undo'),
      disabled: locked || !history.current.undo.length,
    },
    {
      Icon: Redo2,
      label: t('Redo'),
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
      className='drama-canvas infinite-canvas'
      ref={root}
      aria-label={t('Infinite canvas')}
      tabIndex={0}
      onKeyDown={(event) => {
        if (
          !(event.target instanceof Element) ||
          event.target.closest(
            'input, textarea, select, [contenteditable], [role="dialog"], [role="menu"]'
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
          fit()
        } else if (
          (event.key === 'Delete' || event.key === 'Backspace') &&
          !locked &&
          (selected.nodes.length || selected.edges.length)
        ) {
          event.preventDefault()
          remove(selected.nodes, selected.edges)
        } else if (event.key === 'Escape') {
          setInspector(undefined)
          setSelected({ nodes: [], edges: [] })
        }
      }}
    >
      <Context.Provider value={context}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          minZoom={0.16}
          maxZoom={1.8}
          defaultViewport={{ x: 100, y: 115, zoom: 0.85 }}
          fitView={!!initial.nodes.length}
          fitViewOptions={{ maxZoom: 0.92, padding: 0.18 }}
          nodesDraggable={!locked}
          nodesConnectable={!locked}
          edgesReconnectable={false}
          deleteKeyCode={null}
          isValidConnection={valid}
          onConnect={(edge) => {
            if (valid(edge)) {
              patch({
                edges: [
                  ...current.current.canvas.edges,
                  { ...edge, id: crypto.randomUUID() },
                ],
              })
            }
          }}
          onPaneClick={() => {
            setSelected({ nodes: [], edges: [] })
            setInspector(undefined)
          }}
          onNodeClick={(_, node) =>
            setSelected({ nodes: [node.id], edges: [] })
          }
          onNodeDoubleClick={(event, node) => {
            if (
              !(event.target instanceof Element) ||
              !event.target.closest('input,textarea,select,button,strong')
            ) {
              inspect(node.id)
            }
          }}
          onEdgeClick={(_, edge) =>
            setSelected({ nodes: [], edges: [edge.id] })
          }
          onEdgeContextMenu={(event, edge) => {
            event.preventDefault()
            if (!locked) remove([], [edge.id])
          }}
          onNodeDragStart={() => {
            drag.current = current.current
          }}
          onNodeDragStop={() => {
            if (drag.current && drag.current !== current.current) {
              record(drag.current)
              change({ ...current.current }, false)
            }
            drag.current = null
          }}
          onNodesChange={(changes) => {
            const sizes = changes.filter((item) => item.type === 'dimensions')
            if (sizes.length) {
              setMeasurements((old) => {
                const next = { ...old }
                let changed = false
                for (const { id, dimensions } of sizes) {
                  if (
                    dimensions &&
                    (next[id]?.width !== dimensions.width ||
                      next[id]?.height !== dimensions.height)
                  ) {
                    next[id] = dimensions
                    changed = true
                  }
                }
                return changed ? next : old
              })
            }
            const moves = changes.filter((item) => item.type === 'position')
            if (!locked && moves.length) {
              patch(
                {
                  nodes: current.current.canvas.nodes.map((node) => {
                    const position = moves.find(
                      (move) => move.id === node.id
                    )?.position
                    return position ? { ...node, position } : node
                  }),
                },
                !drag.current
              )
            }
          }}
          onDragOver={(event) => {
            if (
              !locked &&
              (event.dataTransfer.types.includes('Files') ||
                event.dataTransfer.types.includes('application/x-studio-node'))
            ) {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
            }
          }}
          onDrop={async (event) => {
            if (
              lock.current ||
              uploadLock.current ||
              !(event.target instanceof Element) ||
              event.target.closest('.canvas-fields') ||
              current.current.canvas.nodes.length >= canvasLimit
            ) {
              return
            }
            event.preventDefault()
            const point = flow.screenToFlowPosition({
              x: event.clientX,
              y: event.clientY,
            })
            const stage = [...helperStages, ...scriptStages].find(
              (id) =>
                id === event.dataTransfer.getData('application/x-studio-node')
            )
            if (stage) {
              add(stage, point)
              return
            }
            const files = [...event.dataTransfer.files]
              .filter(({ type }) =>
                ['image/jpeg', 'image/png', 'image/webp'].includes(type)
              )
              .slice(0, 4)
            if (!files.length) return
            if (files.some((file) => file.size > 4 * 1024 * 1024)) {
              toast.error(t('Reference images must be 4 MB or smaller'))
              return
            }
            upload(true)
            try {
              const attempts = await Promise.allSettled(
                files.map((file) => studio.upload(file))
              )
              const refs = attempts.flatMap((result) =>
                result.status === 'fulfilled' ? [result.value] : []
              )
              if (refs.length) add('upload', point, { refs })
              if (refs.length !== files.length) {
                toast.error(t('Could not save image'))
              }
            } finally {
              upload(false)
            }
          }}
        >
          <Background gap={19} size={1.1} className='drama-dots' />
          {minimap && (
            <MiniMap
              pannable
              zoomable
              position='bottom-right'
              ariaLabel={t('Minimap')}
            />
          )}
        </ReactFlow>
      </Context.Provider>
      <header className='drama-toolbar'>
        <div className='drama-pill drama-project-tools'>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t('Back to canvases')}
            title={t('Back to canvases')}
            disabled={locked}
            onClick={async () => {
              if (await finishSaving()) onClose()
            }}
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
            disabled={locked || saveStatus === 'saved'}
            onClick={() => void finishSaving()}
          >
            <save.icon
              className={saveStatus === 'saving' ? 'animate-spin' : undefined}
            />
            <span role='status'>{t(save.label)}</span>
          </Button>
        </div>
        <div className='drama-pill drama-run-tools'>
          <StudioQueueBadge />
          <Button
            size='sm'
            variant='outline'
            disabled={locked || !nodes.length}
            onClick={() => {
              patch({
                nodes: arrangeCanvas(
                  canvas,
                  (id) => measurements[id]?.height ?? 320
                ),
              })
              requestAnimationFrame(fit)
            }}
          >
            <LayoutGrid />
            {t('Arrange')}
          </Button>
          <Button
            size='sm'
            className='studio-primary'
            disabled={
              locked || !nodes.some(({ data }) => !isInput(nodeStage(data)))
            }
            onClick={() => plan()}
          >
            {busy ? <LoaderCircle className='animate-spin' /> : <Play />}
            {t(busy ? 'Running' : 'Run all')}
          </Button>
        </div>
      </header>
      <nav className='drama-pill drama-node-rail' aria-label={t('Node types')}>
        {[helperStages, scriptStages].map((group) => (
          <div className='drama-node-group' key={group[0]}>
            {group.map((stage) => {
              const { icon: Icon, label, tone } = dramaStages[stage]
              return (
                <Button
                  key={stage}
                  size='icon-sm'
                  className='drama-node-icon'
                  data-tone={tone}
                  aria-label={t(label)}
                  title={t(label)}
                  disabled={locked}
                  draggable={!locked}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(
                      'application/x-studio-node',
                      stage
                    )
                    event.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => add(stage)}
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
      {!nodes.length && (
        <div className='canvas-empty'>
          <span className='canvas-empty-icon'>
            <LayoutTemplate />
          </span>
          <strong>{t('Blank canvas')}</strong>
          <div>
            <Button
              size='sm'
              variant='outline'
              disabled={locked}
              onClick={() => setTemplates(true)}
            >
              <LayoutTemplate />
              {t('Start from a template')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={locked}
              onClick={() => add('upload')}
            >
              <ImagePlus />
              {t('Add image input')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={locked}
              onClick={() => add('prompt')}
            >
              <Type />
              {t('Add prompt')}
            </Button>
          </div>
        </div>
      )}
      <div
        className='drama-pill drama-viewport-tools'
        aria-label={t('Canvas controls')}
      >
        {tools.map(({ Icon, label, disabled, action, pressed }, index) => (
          <span key={label} className='drama-viewport-action'>
            {index === 1 && (
              <Button
                size='sm'
                variant='ghost'
                className='drama-zoom'
                aria-label={t('Reset zoom to 100%')}
                title={t('Reset zoom to 100%')}
                onClick={() => void flow.zoomTo(1, { duration: 150 })}
              >
                {formatNumber(
                  Math.round(zoom * 100),
                  toIntlLocale(i18n.resolvedLanguage ?? i18n.language)
                )}
                %
              </Button>
            )}
            <Button
              size='icon-sm'
              variant='ghost'
              disabled={disabled}
              aria-label={label}
              title={label}
              aria-pressed={pressed}
              onClick={action}
            >
              <Icon />
            </Button>
          </span>
        ))}
        {selected.edges.length > 0 && (
          <Button
            size='icon-sm'
            variant='ghost'
            disabled={locked}
            aria-label={t('Disconnect')}
            title={t('Disconnect')}
            onClick={() => remove([], selected.edges)}
          >
            <Unlink />
          </Button>
        )}
      </div>
      {active && activeStage && inspector && (
        <aside
          className='drama-inspector canvas-inspector'
          aria-label={t('Node inspector')}
        >
          <header>
            <div className='min-w-0 flex-1'>
              <strong>{active.data.title}</strong>
              <p>
                {t(
                  dramaStages[activeStage === 'voice' ? 'speech' : activeStage]
                    .description
                )}
              </p>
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
            value={inspector.tab}
            onValueChange={(tab) =>
              setInspector({ ...inspector, tab: tab as Tab })
            }
          >
            <TabsList variant='line'>
              <TabsTrigger value='config'>{t('Configuration')}</TabsTrigger>
              <TabsTrigger value='result'>{t('Results')}</TabsTrigger>
              <TabsTrigger value='prompt'>{t('Prompt')}</TabsTrigger>
            </TabsList>
            <TabsContent value='config'>
              <CanvasConfiguration
                id={active.id}
                data={active.data}
                context={context}
                inspector
              />
              <div className='drama-connections'>
                {canvas.edges
                  .filter(
                    (edge) =>
                      edge.source === active.id || edge.target === active.id
                  )
                  .map((edge) => {
                    const other = canvas.nodes.find(
                      ({ id }) =>
                        id ===
                        (edge.source === active.id ? edge.target : edge.source)
                    )
                    return (
                      <Button
                        key={edge.id}
                        size='xs'
                        variant='outline'
                        disabled={locked}
                        title={t('Disconnect')}
                        onClick={() => remove([], [edge.id])}
                      >
                        <Unlink />
                        {other?.data.title}
                      </Button>
                    )
                  })}
              </div>
              {!isInput(activeStage) && (
                <Button
                  size='sm'
                  className='studio-primary'
                  disabled={locked}
                  onClick={() => plan(active.id)}
                >
                  <Play />
                  {t('Run this node')}
                </Button>
              )}
            </TabsContent>
            <TabsContent value='result'>
              {isScriptStage(activeStage) && drama ? (
                <DramaOutput
                  key={active.id}
                  id={activeStage}
                  data={drama}
                  update={(patch) => {
                    if (!locked) context.changeDrama(patch)
                  }}
                />
              ) : (
                <CanvasResults
                  key={active.id}
                  ids={resultIds}
                  refs={activeStage === 'upload' ? active.data.refs : undefined}
                />
              )}
            </TabsContent>
            <TabsContent value='prompt'>
              {!resultIds.length && active.data.prompt ? (
                <div className='drama-prompt'>
                  <div className='flex justify-end'>
                    <CopyButton value={active.data.prompt} />
                  </div>
                  <pre>{active.data.prompt}</pre>
                </div>
              ) : (
                <CanvasResults key={active.id} ids={resultIds} trace />
              )}
            </TabsContent>
          </Tabs>
        </aside>
      )}
      <Dialog open={templates} onOpenChange={setTemplates}>
        <DialogContent className='canvas-template-dialog sm:max-w-2xl'>
          <DialogTitle>{t('Choose a canvas template')}</DialogTitle>
          <DialogDescription className='sr-only'>
            {t('Start from a template')}
          </DialogDescription>
          <CanvasTemplatePicker
            onSelect={(id) => {
              setTemplates(false)
              patch(newCanvas(id, t))
              requestAnimationFrame(fit)
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={codex} onOpenChange={setCodex}>
        <DialogContent className='drama-codex-dialog studio-page sm:max-w-none'>
          <DialogTitle className='sr-only'>{t('Prompt gallery')}</DialogTitle>
          <Suspense fallback={<p>{t('Loading…')}</p>}>
            {codex && (
              <PromptCodex
                active
                onUse={(terms) => {
                  const text = terms.join(', ')
                  const node = current.current.canvas.nodes.find(
                    (node) =>
                      node.id === selected.nodes[0] &&
                      nodeStage(node.data) === 'prompt'
                  )
                  if (node) {
                    changeNode(node.id, {
                      prompt: [node.data.prompt, text]
                        .filter(Boolean)
                        .join('\n')
                        .slice(0, 4000),
                    })
                  } else {
                    add('prompt', undefined, { prompt: text.slice(0, 4000) })
                  }
                  setCodex(false)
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
        title={t(
          pending?.refresh.length ? 'Run without cache' : 'Confirm workflow run'
        )}
        confirmText={t('Run')}
        handleConfirm={() => void run()}
        desc={
          <div className='space-y-2'>
            <ul className='drama-call-list'>
              {pending?.ids.map((id) => (
                <li key={id}>
                  {canvas.nodes.find((node) => node.id === id)?.data.title}
                </li>
              ))}
            </ul>
            <PriceNotice
              calls={pending ? canvasRunEstimate(canvas, pending.ids) : 0}
            />
            <p>
              {t(
                'Actual calls depend on the generated scenes, reference assets and available cached results.'
              )}
            </p>
            {!!pending?.refresh.length && (
              <p>{t('This run can charge again for existing results.')}</p>
            )}
          </div>
        }
      />
    </section>
  )
}
