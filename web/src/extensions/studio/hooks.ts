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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import {
  studio,
  studioKey,
  type Choice,
  type Generation,
  type Source,
  type Work,
} from './api'

export function choiceKey(choice: Choice) {
  return JSON.stringify([choice.group, choice.model])
}

export function useStudioWork(id: string, initialData?: Work) {
  return useQuery({
    queryKey: [...studioKey, 'work', id],
    enabled: Boolean(id),
    initialData,
    queryFn: async ({ signal }) => {
      const work = await studio.work(id, signal)
      return work.status === 'queued' || work.status === 'archiving'
        ? studio.archive(id, signal)
        : work
    },
    refetchInterval: ({ state }) => {
      if (
        !state.data ||
        !['running', 'queued', 'archiving'].includes(state.data.status)
      ) {
        return false
      }
      return state.error ? 30_000 : 8_000
    },
    staleTime: 5_000,
    retry: false,
  })
}

export function useStudioGenerate() {
  const client = useQueryClient()
  return async (
    choice: Choice,
    source: Source,
    prompt: string,
    options: Partial<Generation> = {}
  ) => {
    const input = {
      id: crypto.randomUUID(),
      group: choice.group,
      model: choice.model,
      source,
      prompt,
      ...options,
    }
    let result: Work
    try {
      result = await studio.generate(
        choice.kind === 'image' && input.references?.length
          ? 'edit'
          : (choice.operation ?? choice.kind),
        input
      )
    } catch (error) {
      const recovered = await studio.work(input.id).catch(() => undefined)
      if (!recovered || recovered.status === 'failed') throw error
      result = recovered
    } finally {
      void client.invalidateQueries({ queryKey: [...studioKey, 'works'] })
      if (input.parent_id) {
        void client.invalidateQueries({
          queryKey: [...studioKey, 'work', input.parent_id],
        })
      }
    }
    client.setQueryData([...studioKey, 'work', result.id], result)
    return result
  }
}

export function useStudioMediaURL(id: string) {
  const [loaded, setLoaded] = useState<{ id: string; url?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    let objectURL = ''
    void studio
      .blob(id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return
        objectURL = URL.createObjectURL(blob)
        setLoaded({ id, url: objectURL })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ id })
      })
    return () => {
      controller.abort()
      if (objectURL) URL.revokeObjectURL(objectURL)
    }
  }, [id])
  return loaded?.id === id ? loaded : undefined
}
