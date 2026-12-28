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
import { useTranslation } from 'react-i18next'

import { TableId } from '@/components/table-id'
import { UserInfoButton } from '@/components/user-info-button'

import type { Assessment, RecordUser } from './api'
import { useLabels } from './use-labels'

export function RecordUsername(props: {
  user: RecordUser
  onView: (id: number) => void
}) {
  const { user_id, username } = props.user
  return (
    <div className='flex min-w-0 items-center gap-1.5'>
      {username && (
        <UserInfoButton
          username={username}
          onView={() => props.onView(user_id)}
        />
      )}
      <TableId className='text-xs' value={`#${user_id}`} />
    </div>
  )
}

export function Value({ code }: { code: string }) {
  const { labels } = useLabels()
  return labels[code] || code || '—'
}
export function Verdict({ data }: { data: Assessment }) {
  const { t } = useTranslation()
  const { number } = useLabels()
  return (
    <div className='space-y-2 text-sm'>
      <div className='flex flex-wrap gap-3'>
        {[data.verdict, data.category, data.severity, data.source]
          .filter(Boolean)
          .map((code) => (
            <span key={code}>
              <Value code={code} />
            </span>
          ))}
        {data.confidence > 0 && <span>{number(data.confidence * 100)}%</span>}
      </div>
      {data.reason && (
        <div>
          <p className='text-muted-foreground'>{t('Review reason')}</p>
          <p className='break-words'>{data.reason}</p>
        </div>
      )}
      {data.evidence && (
        <div>
          <p className='text-muted-foreground'>{t('Matched evidence')}</p>
          <blockquote className='border-l-2 pl-3 break-words'>
            {data.evidence}
          </blockquote>
        </div>
      )}
    </div>
  )
}
