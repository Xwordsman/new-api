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
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { cn } from '@/lib/utils'

export function UserInfoButton({
  username,
  sensitiveVisible = true,
  onView,
}: {
  username: string
  sensitiveVisible?: boolean
  onView: () => void
}) {
  return (
    <Button
      variant='ghost'
      size='xs'
      aria-label={sensitiveVisible ? username : '••••'}
      type='button'
      className='h-auto gap-1.5 p-0 text-left font-normal hover:bg-transparent'
      onClick={(e) => {
        e.stopPropagation()
        onView()
      }}
    >
      <Avatar className='ring-border/60 size-6 ring-1 max-sm:hidden'>
        <AvatarFallback
          className={cn(
            'text-[11px] font-semibold',
            !sensitiveVisible && 'bg-muted text-muted-foreground'
          )}
          style={sensitiveVisible ? getUserAvatarStyle(username) : undefined}
        >
          {sensitiveVisible ? getUserAvatarFallback(username) : '•'}
        </AvatarFallback>
      </Avatar>
      <TooltipProvider delay={300}>
        <Tooltip>
          <TooltipTrigger
            render={
              <span className='text-muted-foreground max-w-[100px] truncate text-sm hover:underline' />
            }
          >
            {sensitiveVisible ? username : '••••'}
          </TooltipTrigger>
          {sensitiveVisible && username.length > 12 && (
            <TooltipContent side='top'>{username}</TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>
    </Button>
  )
}
