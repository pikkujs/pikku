import type { IncidentAccess, IncidentTool } from '@pikku/core/incidents'
import type { VariablesService } from '@pikku/core/services'
import type { PikkuCLIConfig } from '../../../../types/config.js'
import type { CLILogger } from '../../../services/cli-logger.service.js'
import { getLeafImportPath } from '../../../utils/leaf-import-path.js'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { isDeployCodegen } from '../../../utils/is-deploy-codegen.js'

const operations: [string, IncidentAccess, string, string, string][] = [
  [
    'listIssues',
    'issues:read',
    'IncidentList',
    'IncidentPage<Issue>',
    'issues.list(data)',
  ],
  [
    'getIssue',
    'issues:read',
    'IncidentLookup',
    'Issue | null',
    'issues.get(data.id)',
  ],
  [
    'listIncidents',
    'incidents:read',
    'IncidentList',
    'IncidentPage<Incident>',
    'incidents.list(data)',
  ],
  [
    'getIncident',
    'incidents:read',
    'IncidentLookup',
    'Incident | null',
    'incidents.get(data.id)',
  ],
  [
    'resolveIssue',
    'issues:manage',
    'IncidentUpdate',
    'Issue',
    'issues.resolve(data.id, command)',
  ],
  [
    'ignoreIssue',
    'issues:manage',
    'IncidentIgnore',
    'Issue',
    'issues.ignore(data.id,command,data.until)',
  ],
  [
    'requestInvestigation',
    'investigations:request',
    'IncidentUpdate',
    'Issue',
    'issues.requestInvestigation(data.id,command)',
  ],
  [
    'declareIncident',
    'incidents:declare',
    'IncidentPromotion',
    'Incident',
    'incidents.declare(data.id,command,data.severity)',
  ],
  [
    'acknowledgeIncident',
    'incidents:respond',
    'IncidentUpdate',
    'Incident',
    'incidents.acknowledge(data.id,command)',
  ],
  [
    'resolveIncident',
    'incidents:respond',
    'IncidentUpdate',
    'Incident',
    'incidents.resolve(data.id,command)',
  ],
  [
    'escalateIncident',
    'incidents:respond',
    'IncidentPromotion',
    'Incident',
    'incidents.escalate(data.id,command,data.severity)',
  ],
  [
    'requestFix',
    'incidents:requestFix',
    'IncidentUpdate',
    'Incident',
    'incidents.requestFix(data.id,command)',
  ],
]
const tools = [
  'requestInvestigation',
  'declareIncident',
  'acknowledgeIncident',
  'escalateIncident',
  'resolveIncident',
  'requestFix',
] as const satisfies readonly IncidentTool[]

function confirmedTool(tool: IncidentTool) {
  const scope = operations.find(([name]) => name === tool)![1]
  const name = tool[0]!.toUpperCase() + tool.slice(1)
  return `export const canRunConfirmed${name}=pikkuPermission<IncidentConfirmationInput>(
 async ({incidentHost},data,{session})=>!!session?.userId && !!incidentHost &&
 await incidentHost.authorize(data,'${scope}',session) &&
 await incidentHost.authorize(data,'incidentTools:${tool}',session)
)
export const confirmed${name}=pikkuFunc<IncidentConfirmationInput,IncidentConfirmationResult>({
 description:'Execute a previously confirmed ${tool} command. Requires a current human confirmation for this target.',
 auth:true,expose:false,readonly:false,mcp:true,
 tags:['pikku','incidents'],scopes:['pikku:${scope}','pikku:incidentTools:${tool}'],
 permissions:{resource:[canRunConfirmed${name}]},
 func:async ({incidentHost},data,{session})=>incidentHost!.executeConfirmed('${tool}',data,session)
})`
}

export function serializeIncidentScaffold(
  leaf: (name: string) => string,
  options: { mcp?: boolean; mcpCommands?: boolean; expose?: boolean } = {}
) {
  const mcp = options.mcp === true
  const mcpCommands = options.mcpCommands === true
  const expose = options.expose === true
  const access = [
    ...new Set(operations.map(([, scope]) => scope)),
    'incidents:direct',
  ]
  const scopes = mcpCommands
    ? [...access, ...tools.map((t) => 'incidentTools:' + t)]
    : access
  const groups = [...new Set(scopes.map((id) => id.split(':')[0]))]
  const nodes = groups.map(
    (group) => `${group}: {description: 'Manage ${group}', scopes: {
 ${scopes
   .filter((s) => s.startsWith(group + ':'))
   .map((id) => `${id.split(':')[1]}: {description: 'Allow ${id}'}`)
   .join(',\n')}
 }}`
  )
  const functions = operations.map(([name, scope, input, output, call]) => {
    const read = scope.endsWith(':read')
    return `export const can${name[0].toUpperCase() + name.slice(1)} = pikkuPermission<${input}>(
 async ({incidentHost}, data, {session}) => !!session?.userId && !!incidentHost && await incidentHost.authorize(data,'${scope}',session)
)
export const ${name} = pikkuFunc<${input},${output}>({
 description: 'Run ${name} for the selected project, stage and subject.',
 auth:true, expose:${expose}, readonly:${read}, mcp:${mcp && read},
 tags:['pikku','incidents'], scopes:['pikku:${scope}'${read ? '' : ",'pikku:incidents:direct'"}],
 permissions:{resource:[can${name[0].toUpperCase() + name.slice(1)}]},
 func:async ({incidentHost},data,{session})=>{
 const bound = await incidentHost!.bind(data,session)
 ${read ? '' : 'const command={principalId:session.userId!,reason:data.reason,commandId:data.commandId,expectedVersion:data.expectedVersion}'}
 return await bound.${call}${output.endsWith('null') ? ' ?? null' : ''}
 }
})`
  })
  return `// AUTO-GENERATED by pikku CLI
import type {IncidentTarget, IncidentPage, Issue, Incident, IncidentSeverity, IncidentSubscription} from '@pikku/core/incidents'
import {defineScope,defineSystemRole} from '${leaf('scopes')}'
import {pikkuFunc,pikkuSessionlessFunc,pikkuVoidFunc} from '${leaf('function')}'
import {pikkuPermission} from '${leaf('auth')}'
import {pikkuWorkflowFunc} from '${leaf('workflow')}'
import {pikkuTriggerFunc} from '${leaf('trigger')}'
import {wireScheduler} from '${leaf('scheduler')}'

export interface IncidentList extends IncidentTarget {cursor?:string;limit?:number}
export interface IncidentLookup extends IncidentTarget {id:string}
export interface IncidentUpdate extends IncidentLookup {expectedVersion:number;commandId:string;reason:string}
export interface IncidentIgnore extends IncidentUpdate {until:number}
export interface IncidentPromotion extends IncidentUpdate {severity:IncidentSeverity}

defineScope({pikku:{displayName:'Pikku',description:'What the Pikku runtime itself offers',scopes:{${nodes.join(',\n')}}}})
defineSystemRole({
 pikkuIncidentViewer:{displayName:'Incident viewer',scopes:['pikku:issues:read','pikku:incidents:read']},
 pikkuIncidentResponder:{displayName:'Incident responder',scopes:['pikku:issues:read','pikku:incidents:read','pikku:incidents:respond','pikku:incidents:declare','pikku:incidents:direct']},
 pikkuIncidentAdmin:{displayName:'Incident administrator',scopes:[${access.map((id) => "'pikku:" + id + "'").join(',')}]}
})
${functions.join('\n')}
${
  mcpCommands
    ? `export interface IncidentConfirmationInput extends IncidentLookup {confirmationId:string}
export interface IncidentConfirmationResult {id:string;version:number}
${tools.map(confirmedTool).join('\n')}`
    : ''
}

export const incidentEvents=pikkuTriggerFunc<IncidentSubscription,{assignmentId:string}>(
 async ({incidentHost},filters,{trigger})=>incidentHost!.subscribe(filters,assignment=>trigger.invoke(assignment),trigger.name!)
)
export const pikkuClaimIncident=pikkuSessionlessFunc<{assignmentId:string},string>({
 func: async ({incidentHost},{assignmentId})=>incidentHost!.claim(assignmentId)
})
export const pikkuDispatchIncident=pikkuSessionlessFunc<{assignmentId:string; lease:string},void>({
 func: async ({incidentHost},{assignmentId,lease})=>incidentHost!.dispatch(assignmentId,lease)
})
export const pikkuIncidentResponse=pikkuWorkflowFunc<{assignmentId:string},void>({
 auth:false,
 func: async (_services,data,{workflow})=>{
   const claimed=await workflow.do('Claim incident assignment','pikkuClaimIncident',{assignmentId:data.assignmentId})
   if(claimed) await workflow.do('Deliver incident assignment','pikkuDispatchIncident',{assignmentId:data.assignmentId,lease:claimed})
 }
})
export const pikkuIncidentRecovery=pikkuVoidFunc({
 func: async ({incidentHost},_data,{rpc})=>{
   for(const assignmentId of await incidentHost!.due()){
     await rpc.startWorkflow('pikkuIncidentResponse',{assignmentId})
   }
 }
})
export const pikkuIncidentWorkflows=pikkuVoidFunc({
 func: async ({incidentHost})=>incidentHost!.pollWorkflows()
})
wireScheduler({name:'pikkuIncidentRecovery',schedule:'* * * * *',func:pikkuIncidentRecovery})
wireScheduler({name:'pikkuIncidentWorkflows',schedule:'* * * * *',func:pikkuIncidentWorkflows})
`
}

export async function writeIncidentScaffold(
  config: PikkuCLIConfig,
  logger: CLILogger,
  variables: VariablesService
) {
  const file = config.incidentsFile
  const options = config.scaffold?.incidents
  if (!file || !options || (await isDeployCodegen(variables))) return
  await writeFileInDir(
    logger,
    file,
    serializeIncidentScaffold(
      (name) => getLeafImportPath(file, name, config),
      typeof options === 'object' ? options : {}
    )
  )
}
