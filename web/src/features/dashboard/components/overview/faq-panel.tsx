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
import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  HelpCircle,
  Tickets,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Markdown } from '@/components/ui/markdown'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useFAQ } from '@/features/dashboard/hooks/use-status-data'
import type { FAQItem } from '@/features/dashboard/types'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'
import { getDocumentationLink } from '@/lib/documentation-link'

import { PanelWrapper } from '../ui/panel-wrapper'

export function FAQPanel() {
  const { t } = useTranslation()
  const { items: list, loading } = useFAQ()
  const { status } = useStatus()
  const docs = getDocumentationLink(status)
  const showTickets = useIsSidebarModuleVisible('/tickets')

  return (
    <PanelWrapper
      tone='chart-4'
      title={
        <span className='flex items-center gap-2'>
          <IconBadge tone='chart-4' size='sm'>
            <HelpCircle />
          </IconBadge>
          {t('Help')}
        </span>
      }
      description={t('Answers for common access and billing questions')}
      loading={loading}
      empty={!list.length && !docs && !showTickets}
      emptyMessage={t('No FAQ entries available')}
      height='h-72'
      contentClassName='p-0 sm:p-0'
    >
      <ScrollArea className='h-72'>
        {!list.length && (
          <div className='grid gap-3 px-4 py-4 sm:px-5'>
            {docs && (
              <Button
                variant='outline'
                className='h-12 justify-start gap-3'
                render={
                  <a
                    href={docs.href}
                    target={docs.external ? '_blank' : undefined}
                    rel='noopener noreferrer'
                  />
                }
              >
                <BookOpen className='text-primary' />
                {t('Documentation center')}
                <ArrowUpRight className='text-muted-foreground ml-auto' />
              </Button>
            )}
            {showTickets && (
              <Button
                variant='outline'
                className='h-12 justify-start gap-3'
                render={<Link to='/tickets' search={{ view: 'mine' }} />}
              >
                <Tickets className='text-primary' />
                {t('Ticket center')}
                <ChevronRight className='text-muted-foreground ml-auto' />
              </Button>
            )}
          </div>
        )}
        <Accordion className='w-full px-4 sm:px-5'>
          {list.map((item: FAQItem, idx: number) => {
            const key = item.id ?? `faq-${idx}`
            const value = `item-${key}`
            return (
              <AccordionItem
                key={key}
                value={value}
                className='border-border/60'
              >
                <AccordionTrigger className='text-start hover:no-underline'>
                  <Markdown className='text-sm leading-relaxed font-semibold'>
                    {item.question}
                  </Markdown>
                </AccordionTrigger>
                <AccordionContent>
                  <Markdown className='text-muted-foreground/60 text-sm'>
                    {item.answer}
                  </Markdown>
                </AccordionContent>
              </AccordionItem>
            )
          })}
        </Accordion>
      </ScrollArea>
    </PanelWrapper>
  )
}
