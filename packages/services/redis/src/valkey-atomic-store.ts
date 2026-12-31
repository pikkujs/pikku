import { createHash } from 'node:crypto'
import type { Cluster } from 'ioredis'
import {
  createAtomicStore,
  type AtomicStoreService,
  type AtomicFunction,
  type CompiledAtomicFunction,
} from '@pikku/core/services'

// Valkey isolates an invocation but cannot roll back commands after a Lua
// error. Check types, increments and the result before issuing any writes.
const runtime = `
local function integer(x)
  assert(type(x)=='number' and math.abs(x)<=9007199254740991 and x==math.floor(x),'expected safe integer')
  return x
end
local function boolean(x)
  assert(type(x)=='boolean','expected boolean condition')
  return x
end
local function text(x)
  assert(type(x)=='string','expected string')
  return x
end
local function list(x)
  assert(type(x)=='table' and #x<=64,'expected at most 64 items')
  for k in pairs(x) do assert(type(k)=='number' and k>=1 and k<=#x,'expected list') end
  return x
end
local function limit(n,maximum)
  assert(integer(n)>0 and n<=maximum,'invalid limit')
  return n
end
local function counter(raw)
  if not raw then return 0 end
  local x=integer(tonumber(raw))
  assert(raw==string.format('%.0f',x),'invalid counter')
  return x
end
-- cjson rounds large integers to 14 significant digits.
local function encode(x,arrays)
  if type(x)=='number' then return string.format('%.0f',integer(x)) end
  if type(x)~='table' then return cjson.encode(x) end
  if arrays[x] then
    if #x==0 then return '[]' end
    return cjson.encode(x)
  end
  local fields={}
  for k,v in pairs(x) do
    fields[#fields+1]=cjson.encode(text(k))..':'..encode(v,arrays)
  end
  return '{'..table.concat(fields,',')..'}'
end
local function execute(keys,args,body)
  local time=redis.call('TIME')
  local now=time[1]*1000+math.floor(time[2]/1000)
  local pending,types,fields={},{},{}
  local function stage(kind,key,field,...)
    local current=types[key] or redis.call('TYPE',key).ok
    assert(current=='none' or current==kind,'incompatible key type')
    types[key]=kind
    if kind=='hash' then
      fields[key]=fields[key] or {}
      assert(not fields[key][field],'duplicate field write')
      fields[key][field]=true
    end
    pending[#pending+1]={...}
  end
  local store,arrays={},{}
  function store.exists(k) return redis.call('EXISTS',k)==1 end
  function store.read(k,f) return redis.call('HGET',k,text(f)) or cjson.null end
  function store.get(k,f)
    return counter(redis.call('HGET',k,text(f)))
  end
  function store.remaining(k)
    local left=redis.call('PTTL',k)
    return left>0 and left or 0
  end
  function store.fieldCount(k) return redis.call('HLEN',k) end
  function store.streamLength(k) return redis.call('XLEN',k) end
  function store.counters(k,n)
    assert(store.fieldCount(k)<=limit(n,4096),'counter limit exceeded')
    local values=redis.call('HGETALL',k)
    local result={}
    for i=1,#values,2 do result[values[i]]=counter(values[i+1]) end
    return result
  end
  function store.length(value)
    if arrays[value] then return #value end
    return value['length']
  end
  function store.expired(k,n)
    local ids=redis.call('ZRANGEBYSCORE',k,'-inf',now,'LIMIT',0,limit(n,1000))
    arrays[ids]=true
    return ids
  end
  function store.active(k) return redis.call('ZCOUNT',k,'('..now,'+inf') end
  function store.lease(k,m,ttl)
    assert(integer(ttl)>0,'expected positive duration')
    stage('zset',k,m,'ZADD',k,integer(now+ttl),text(m))
  end
  function store.release(k,m) stage('zset',k,m,'ZREM',k,text(m)) end
  function store.set(k,f,v)
    if v==cjson.null then return store.del(k,f) end
    stage('hash',k,f,'HSET',k,text(f),text(v))
  end
  function store.del(k,f) stage('hash',k,f,'HDEL',k,text(f)) end
  function store.increment(k,f,v)
    local total=integer(store.get(k,f)+integer(v))
    store.set(k,f,string.format('%.0f',total))
  end
  function store.decrement(k,f,v) store.increment(k,f,-integer(v)) end
  function store.expire(k,ms)
    assert(k~=args[2],'cannot expire a protected stream')
    assert(integer(ms)>0,'expected positive duration')
    pending[#pending+1]={'PEXPIRE',k,string.format('%.0f',ms)}
  end
  function store.append(k,f,v) stage('stream',k,f,'XADD',k,'*',text(f),text(v)) end
  function store.appendFields(k,values,n)
    assert(k~=args[2],'cannot trim a protected stream')
    assert(integer(n)>0,'invalid stream length')
    local args={}
    for field,value in pairs(values) do
      assert(#args<128,'too many stream fields')
      args[#args+1]=text(field)
      args[#args+1]=type(value)=='number' and string.format('%.0f',integer(value)) or text(value)
    end
    assert(#args>0,'empty stream entry')
    stage('stream',k,false,'XADD',k,'MAXLEN','~',string.format('%.0f',n),'*',unpack(args))
  end
  local result=body(store,keys,cjson.decode(args[1]))
  local encoded=encode(result,arrays)
  for _,cmd in ipairs(pending) do assert(redis.acl_check_cmd(unpack(cmd)), 'write denied') end
  for _,cmd in ipairs(pending) do redis.call(unpack(cmd)) end
  return encoded
end
`

export type Send = (command: string, args: string[]) => Promise<unknown>

/**
 * Functions are stored per primary and are not reachable through a key, so each
 * one gets its own copy: any of them may come to own the keys' slot.
 */
export function clusterSend(cluster: Cluster): Send {
  return async (command, args) => {
    if (command !== 'FUNCTION') return cluster.call(command, ...args)
    const replies = await Promise.all(
      cluster.nodes('master').map(async (node) => {
        try {
          return await node.call(command, ...args)
        } catch (error) {
          if (args[0] === 'LOAD' && /already exists/.test(String(error))) return
          throw error
        }
      })
    )
    return args[0] === 'LIST'
      ? (replies.find((reply) => Array.isArray(reply) && !reply.length) ??
          replies[0])
      : replies[0]
  }
}

/** The call never ran: this server has no such function. */
export const isMissingFunction = (error: unknown) =>
  /Function not found/i.test(String(error))

/** Use a host-owned connection. Install one immutable library for this set of operations. */
export async function createValkeyAtomicStore(
  send: Send,
  operations: readonly CompiledAtomicFunction[],
  keyPrefix = 'pikku:atomic',
  /** A logical stream reserved for untrimmed appends until delivery. */
  untrimmedStream?: string
): Promise<AtomicStoreService> {
  const version = createHash('sha256')
    .update(runtime)
    .update(JSON.stringify(operations.map((op) => op.lua)))
    .digest('hex')
    .slice(0, 24)
  const library = 'pikku_' + version
  const registered = new Map<
    AtomicFunction,
    { id: string; keys: CompiledAtomicFunction['keys'] }
  >()
  let code = `#!lua name=${library}\n${runtime}`
  for (const [i, op] of operations.entries()) {
    const id = library + '_' + i
    registered.set(op.definition, { id, keys: op.keys })
    code += `
redis.register_function('${id}',function(keys,args)
  return execute(keys,args,function(store,keys,data)
${op.lua}
  end)
end)
`
  }
  async function installed() {
    const result = await send('FUNCTION', ['LIST', 'LIBRARYNAME', library])
    return Array.isArray(result) && result.length === 1
  }
  async function install() {
    if (!operations.length || (await installed())) return
    try {
      await send('FUNCTION', ['LOAD', code])
    } catch (error) {
      // Another replica may have installed this exact version concurrently.
      if (!(await installed())) throw error
    }
  }
  await install()
  return createAtomicStore(async (operation, input) => {
    const program = registered.get(operation)
    if (!program)
      throw new Error('Unregistered atomic function: ' + operation.name)
    const keys = program.keys.map((spec) => {
      const key =
        typeof spec === 'string'
          ? spec
          : (input as Record<string, unknown>)[spec.input]
      if (typeof key !== 'string' || !key)
        throw new TypeError('Expected a non-empty atomic store key')
      return keyPrefix + ':' + key
    })
    const args = [
      program.id,
      String(keys.length),
      ...keys,
      JSON.stringify(input),
      ...(untrimmedStream ? [keyPrefix + ':' + untrimmedStream] : []),
    ]
    let reply: unknown
    try {
      reply = await send('FCALL', args)
    } catch (error) {
      // A replaced server or a new cluster primary starts without the library.
      if (!isMissingFunction(error)) throw error
      await install()
      reply = await send('FCALL', args)
    }
    if (typeof reply !== 'string') throw new Error('Invalid atomic reply')
    return JSON.parse(reply)
  })
}
