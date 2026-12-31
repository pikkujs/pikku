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
  if type(x)~='number' or x%1~=0 or x < -9007199254740991 or x > 9007199254740991 then error('expected safe integer') end
  return x
end
local function boolean(x)
  if type(x)~='boolean' then error('expected boolean condition') end
  return x
end
local function text(x)
  if type(x)~='string' then error('expected string') end
  return x
end
local function list(x)
  assert(type(x)=='table' and #x<=64,'expected at most 64 items')
  for k in pairs(x) do
    if type(k)~='number' or k<1 or k>#x then error('expected list') end
  end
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
  if x==true then return 'true' end
  if x==false then return 'false' end
  if type(x)=='number' then return string.format('%.0f',integer(x)) end
  if type(x)~='table' then return cjson.encode(x) end
  if arrays and arrays[x] then
    if #x==0 then return '[]' end
    return cjson.encode(x)
  end
  local fields={}
  for k,v in pairs(x) do
    fields[#fields+1]=cjson.encode(text(k))..':'..encode(v,arrays)
  end
  return '{'..table.concat(fields,',')..'}'
end
local function clock(state)
  if not state.now then
    local time=redis.call('TIME')
    state.now=time[1]*1000+math.floor(time[2]/1000)
  end
  return state.now
end

local function commit(pending)
  for _,cmd in ipairs(pending) do assert(redis.acl_check_cmd(unpack(cmd)), 'write denied') end
  for _,cmd in ipairs(pending) do redis.call(unpack(cmd)) end
end

-- A successful type-specific read proves the key is absent or compatible.
-- The first staged write fixes the type even when the key was absent.
local function stage(state,kind,key,cmd)
  local current=state.types[key]
  if not current and state.reads[key]~=kind then current=redis.call('TYPE',key).ok end
  assert(not current or current=='none' or current==kind,'incompatible key type')
  state.types[key]=kind
  state.pending[#state.pending+1]=cmd
end

local function hashWrite(state,k,f,v)
  local seen=state.fields[k]
  if not seen then seen={} state.fields[k]=seen end
  assert(not seen[f],'duplicate field write')
  seen[f]=true
  if not v then
    stage(state,'hash',k,{'HDEL',k,f})
    return
  end
  local last=state.pending[#state.pending]
  if last and last[1]=='HSET' and last[2]==k and #last<130 then
    last[#last+1]=f
    last[#last+1]=v
  else
    stage(state,'hash',k,{'HSET',k,f,v})
  end
end

local store={}
function store.exists(s,k) return redis.call('EXISTS',k)==1 end
function store.read(s,k,f)
  if s then s.reads[k]='hash' end
  return redis.call('HGET',k,text(f)) or cjson.null
end
function store.get(s,k,f)
  if not s then return counter(redis.call('HGET',k,text(f))) end
  local bucket=s.counters[k]
  if not bucket then bucket={} s.counters[k]=bucket end
  local value=bucket[f]
  if value==nil then
    value=counter(redis.call('HGET',k,text(f)))
    bucket[f]=value
    s.reads[k]='hash'
  end
  return value
end
function store.remaining(s,k)
  local left=redis.call('PTTL',k)
  return left>0 and left or 0
end
function store.fieldCount(s,k) return redis.call('HLEN',k) end
function store.streamLength(s,k) return redis.call('XLEN',k) end
function store.counters(s,k,n)
  assert(store.fieldCount(s,k)<=limit(n,4096),'counter limit exceeded')
  local values=redis.call('HGETALL',k)
  local result={}
  for i=1,#values,2 do result[values[i]]=counter(values[i+1]) end
  return result
end
function store.length(s,value)
  if s.arrays and s.arrays[value] then return #value end
  return value['length']
end
function store.expired(s,k,n)
  local ids=redis.call('ZRANGEBYSCORE',k,'-inf',clock(s),'LIMIT',0,limit(n,1000))
  if not s.arrays then s.arrays={} end
  s.arrays[ids]=true
  return ids
end
function store.active(s,k)
  s.reads[k]='zset'
  return redis.call('ZCOUNT',k,'('..clock(s),'+inf')
end
function store.lease(s,k,m,ttl)
  assert(integer(ttl)>0,'expected positive duration')
  stage(s,'zset',k,{'ZADD',k,integer(clock(s)+ttl),text(m)})
end
function store.release(s,k,m) stage(s,'zset',k,{'ZREM',k,text(m)}) end
function store.set(s,k,f,v)
  if v==cjson.null then return store.del(s,k,f) end
  hashWrite(s,k,text(f),text(v))
end
function store.del(s,k,f) hashWrite(s,k,text(f),nil) end
function store.increment(s,k,f,v)
  local bucket=s.counters[k]
  local used=bucket and bucket[f]
  if not used then
    used=counter(redis.call('HGET',k,text(f)))
    s.reads[k]='hash'
  end
  local total=integer(used+integer(v))
  hashWrite(s,k,f,string.format('%.0f',total))
end
function store.decrement(s,k,f,v) store.increment(s,k,f,-integer(v)) end
function store.expire(s,k,ms)
  assert(k~=s.untrimmed,'cannot expire a protected stream')
  assert(integer(ms)>0,'expected positive duration')
  s.pending[#s.pending+1]={'PEXPIRE',k,string.format('%.0f',ms)}
end
function store.append(s,k,f,v) stage(s,'stream',k,{'XADD',k,'*',text(f),text(v)}) end
function store.appendFields(s,k,values,n)
  assert(k~=s.untrimmed,'cannot trim a protected stream')
  assert(integer(n)>0,'invalid stream length')
  local args={}
  for field,value in pairs(values) do
    assert(#args<128,'too many stream fields')
    args[#args+1]=text(field)
    args[#args+1]=type(value)=='number' and string.format('%.0f',integer(value)) or text(value)
  end
  assert(#args>0,'empty stream entry')
  stage(s,'stream',k,{'XADD',k,'MAXLEN','~',string.format('%.0f',n),'*',unpack(args)})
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

const statelessReads = new Set([
  'exists',
  'get',
  'read',
  'remaining',
  'fieldCount',
  'streamLength',
  'counters',
])

// CLI literals are double-quoted with decimal escapes. Leave them untouched
// when binding the store calls to the current invocation.
function compileOperation(lua: string) {
  const tokens = /"(?:\\.|[^"\\])*"|store\.(\w+)\(/g
  let needsState = false
  const body = lua.replace(tokens, (token, method: string | undefined) => {
    if (!method) return token
    if (!statelessReads.has(method)) needsState = true
    return token + 'state,'
  })
  const setup = needsState
    ? 'local state={reads={},counters={},types={},fields={},pending={},untrimmed=args[2]}'
    : ''
  const finish = needsState
    ? `local encoded=encode(result,state.arrays)
  if #state.pending>0 then commit(state.pending) end
  return encoded`
    : 'return encode(result)'
  return `local function body(state,keys,data)
${body}
end
local function execute(keys,args)
  ${setup}
  local result=body(${needsState ? 'state' : 'nil'},keys,cjson.decode(args[1]))
  ${finish}
end`
}

/** Use a host-owned connection. Install one immutable library for this set of operations. */
export async function createValkeyAtomicStore(
  send: Send,
  operations: readonly CompiledAtomicFunction[],
  keyPrefix = 'pikku:atomic',
  /** A logical stream reserved for untrimmed appends until delivery. */
  untrimmedStream?: string
): Promise<AtomicStoreService> {
  const programs = operations.map((op) => compileOperation(op.lua))
  const version = createHash('sha256')
    .update(runtime)
    .update(JSON.stringify(programs))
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
    code += `\ndo\n${programs[i]}\nredis.register_function('${id}',execute)\nend\n`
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
