import { wireHTTP } from '#pikku/http'
import { wireQueueWorker } from '#pikku/queue'
import { wireScheduler } from '#pikku/scheduler'
import {
  describeServices,
  enqueueJob,
  processJob,
  slowTick,
  tick,
} from './jobs.js'

wireHTTP({ method: 'post', route: '/enqueue', auth: false, func: enqueueJob })
wireHTTP({
  method: 'get',
  route: '/services',
  auth: false,
  func: describeServices,
})
wireQueueWorker({ name: 'jobs', func: processJob })
wireScheduler({ name: 'tick', schedule: '0 3 * * *', func: tick })
wireScheduler({ name: 'slowTick', schedule: '0 4 * * *', func: slowTick })
