/**
 * Order with Inventory Check Workflow
 * Demonstrates order creation with inventory validation
 */

import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

/**
 * Order with inventory check workflow
 *
 * Checks every item in parallel, collects the ones that are short, and only
 * creates and reserves the order when everything is available.
 */
export const orderWithInventoryCheckWorkflow = pikkuWorkflowFunc<
  {
    customerId: string
    items: Array<{ productId: string; quantity: number; price: number }>
  },
  { orderId: string; allItemsAvailable: boolean; unavailableItems: string[] }
>({
  auth: false,
  title: 'Order with Inventory Check',
  tags: ['ecommerce'],
  func: async (_services, data, { workflow }) => {
    let orderId = ''
    let allItemsAvailable = false
    const unavailableItems: string[] = []
    let checkedItem
    let order

    // Step 1: Check inventory for all items in parallel
    const inventoryChecks = await Promise.all(
      data.items.map(
        async (item) =>
          await workflow.do(
            `Check inventory for ${item.productId}`,
            'inventoryCheck',
            {
              productId: item.productId,
            }
          )
      )
    )

    // Step 2: Determine unavailable items
    for (const check of inventoryChecks) {
      checkedItem = data.items.find((i) => i.productId === check.productId)
      if (checkedItem && check.available < checkedItem.quantity) {
        unavailableItems.push(checkedItem.productId)
      }
    }

    allItemsAvailable = unavailableItems.length === 0

    // Step 3: Create order only if all items available
    if (allItemsAvailable) {
      order = await workflow.do('Create order', 'orderCreate', {
        customerId: data.customerId,
        items: data.items,
      })
      orderId = order.id

      // Reserve inventory for all items
      await Promise.all(
        data.items.map(
          async (item) =>
            await workflow.do(
              `Reserve inventory for ${item.productId}`,
              'inventoryReserve',
              {
                productId: item.productId,
                quantity: item.quantity,
                orderId,
              }
            )
        )
      )
    }

    return {
      orderId,
      allItemsAvailable,
      unavailableItems,
    }
  },
})
