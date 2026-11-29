import { createLocalDeliveryBackend } from '../../../../src/wirings/channel/event-hub/local-delivery-backend.js'
import { defineEventHubDeliveryBackendTests } from '../../../../src/testing/service-tests/event-hub-delivery-backend-tests.js'

defineEventHubDeliveryBackendTests('local', createLocalDeliveryBackend)
