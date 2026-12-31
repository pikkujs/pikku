import { hitRateLimit } from './rate-limit.atomic.js'

export const atomicFunctions = [
  {
    definition: hitRateLimit,
    keys: [{ input: 'window' }, { input: 'refused' }],
    lua: 'local v1 = store.get(keys[1], "count")\nlocal v2 = store.remaining(keys[1])\nif boolean((v2 == 0)) then store.increment(keys[1], "count", integer(integer(1) - integer(v1)))\nstore.expire(keys[1], data["windowMs"])\nreturn {["allowed"] = true, ["count"] = 1, ["retryAfterMs"] = data["windowMs"]} end\nif boolean((v1 >= data["limit"])) then store.increment(keys[2], data["total"], 1)\nstore.expire(keys[2], data["keepMs"])\nreturn {["allowed"] = false, ["count"] = v1, ["retryAfterMs"] = v2} end\nstore.increment(keys[1], "count", 1)\nreturn {["allowed"] = true, ["count"] = integer(integer(v1) + integer(1)), ["retryAfterMs"] = v2}',
  },
] as const
