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
import { useQueryClient } from '@tanstack/react-query'
import { ChartNoAxesCombined, List, ReceiptText, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConsolePageHeader, Main } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'

import { ordersKey } from './api'
import { OrderList } from './order-list'
import { PaymentOverview } from './payment-overview'

export function Orders() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [tab, setTab] = useState('overview')
  const [day, setDay] = useState('')
  return (
    <Main className='console-page'>
      <ConsolePageHeader
        icon={ReceiptText}
        title={t('Orders')}
        eyebrow={t('Admin area')}
        description={t(
          'Revenue uses payment-time exchange rates and deducts refunds. Sale codes count at their listed price on the redemption date (UTC+8).'
        )}
        actions={
          <Button
            variant='outline'
            onClick={() =>
              void client.invalidateQueries({ queryKey: ordersKey })
            }
          >
            <RefreshCw />
            {t('Refresh')}
          </Button>
        }
      />
      <Tabs
        className='min-h-0 flex-1 gap-4 px-3 pb-4 sm:px-6 lg:px-8'
        value={tab}
        onValueChange={(value) => setTab(String(value))}
      >
        <TabsList>
          <TabsTrigger value='overview'>
            <ChartNoAxesCombined />
            {t('Payment overview')}
          </TabsTrigger>
          <TabsTrigger value='list'>
            <List />
            {t('Order list')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value='overview' className='min-h-0 overflow-y-auto p-1'>
          <PaymentOverview
            onDay={(date) => {
              setDay(date)
              setTab('list')
            }}
          />
        </TabsContent>
        <TabsContent value='list' className='min-h-0 overflow-y-auto p-1'>
          <OrderList key={day} day={day} onResetDay={() => setDay('')} />
        </TabsContent>
      </Tabs>
    </Main>
  )
}
