import { rpcService } from '../rpc/rpc-runner.js'
import { setupTrigger } from './trigger-runner.js'
import type { TriggerInstance, TriggerInvokeOptions } from './trigger.types.js'
import type { PikkuRawWire } from '../../types/core.types.js'
import type { TriggerService } from '../../services/trigger-service.js'
import {
  getSingletonServices,
  getCreateWireServices,
  pikkuState,
} from '../../pikku-state.js'
import { traceWire, tracedLogger } from '../../trace.js'
import { runtimeStatusFor } from '../../services/runtime-status-recorder.js'

export type TriggerTarget = {
  targetType: 'rpc' | 'workflow'
  targetName: string
  startNode?: string
}

/**
 * Base class for a {@link TriggerService}: pairs registered trigger sources with
 * the triggers listening to them and owns teardown. Subclasses decide where and
 * when sources start by implementing `start`.
 */
export abstract class PikkuTriggerService implements TriggerService {
  protected activeTriggers = new Map<string, TriggerInstance>()

  abstract start(): Promise<void>

  async stop(): Promise<void> {
    const singletonServices = getSingletonServices()
    const status = runtimeStatusFor(singletonServices)
    for (const [name, instance] of this.activeTriggers) {
      try {
        await instance.teardown()
        status?.listenerStopped(name)
        singletonServices.logger.info(`Stopped trigger: ${name}`)
      } catch (error) {
        status?.listenerFailed(name, error)
        singletonServices.logger.error(
          `Error stopping trigger ${name}: ${error}`
        )
      }
    }
    this.activeTriggers.clear()
    await status?.flush()
  }

  protected getTriggerTargets(): Map<string, TriggerTarget[]> {
    const triggers = pikkuState(null, 'trigger', 'triggers')

    const triggerTargets = new Map<string, TriggerTarget[]>()

    for (const [name] of triggers) {
      const meta = pikkuState(null, 'trigger', 'meta')[name]
      if (meta) {
        if (!triggerTargets.has(name)) {
          triggerTargets.set(name, [])
        }
        triggerTargets.get(name)!.push({
          targetType: 'rpc',
          targetName: meta.pikkuFuncId,
        })
      }
    }

    return triggerTargets
  }

  protected getTriggerSources(): Map<string, { input?: unknown }> {
    return pikkuState(null, 'trigger', 'triggerSources')
  }

  protected async setupTriggerInstance(
    name: string,
    input: unknown,
    onTrigger: (data: unknown, options?: TriggerInvokeOptions) => Promise<void>
  ): Promise<TriggerInstance> {
    const status = runtimeStatusFor(getSingletonServices())
    try {
      const instance = await setupTrigger({ name, input, onTrigger })
      status?.listenerStarted(name)
      return instance
    } catch (error) {
      status?.listenerFailed(name, error)
      throw error
    }
  }

  protected async onTriggerFire(
    triggerName: string,
    targets: TriggerTarget[],
    data: unknown,
    options?: TriggerInvokeOptions
  ): Promise<void> {
    const singletonServices = getSingletonServices()
    runtimeStatusFor(singletonServices)?.listenerFired(triggerName)
    const createWireServices = getCreateWireServices()
    // The user rides on the wire, where the function runner resolves the
    // target's session and credentials from it and a started workflow records
    // it on the run.
    // One trace per event, shared by every target it fires.
    const wire: PikkuRawWire = {
      ...traceWire(),
      wireType: 'trigger',
      wireId: triggerName,
      ...(options?.pikkuUserId ? { pikkuUserId: options.pikkuUserId } : {}),
    }
    const wireServices = await createWireServices?.(singletonServices, wire)
    const services = { ...singletonServices, ...wireServices }
    const rpc = rpcService.getContextRPCService(services, wire, false)

    for (const target of targets) {
      try {
        if (target.targetType === 'workflow') {
          await rpc.startWorkflow(target.targetName, data, {
            startNode: target.startNode,
          })
          singletonServices.logger.info(
            `Trigger '${triggerName}' started workflow '${target.targetName}'`
          )
        } else {
          await rpc.invoke(target.targetName, data)
          singletonServices.logger.info(
            `Trigger '${triggerName}' invoked RPC '${target.targetName}'`
          )
        }
      } catch (error) {
        tracedLogger(singletonServices.logger, wire.traceId).error(
          `Error invoking ${target.targetType} '${target.targetName}' from trigger '${triggerName}': ${error}`
        )
      }
    }
  }
}
