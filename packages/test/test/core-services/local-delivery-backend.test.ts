import { createLocalDeliveryBackend } from '@pikku/core/internal/event-hub'
import { defineEventHubDeliveryBackendTests } from '../../src/index.js'

defineEventHubDeliveryBackendTests('local', createLocalDeliveryBackend)
