export type OrchestraActionRequest =
  | { kind: 'run' }
  | { kind: 'task' }
  | { kind: 'message'; to?: string; subject?: string }
  | { kind: 'dispatch'; taskId: string; taskTitle: string }
  | { kind: 'gate'; gateId: string; question: string; options: string[]; initialResolution?: string }

export interface OrchestraMutationDraft {
  label: string
  description: string
  method: string
  params: Record<string, unknown>
  request: OrchestraActionRequest
}

export interface OrchestraActionField {
  name: string
  label: string
  hint?: string
  placeholder?: string
  multiline?: boolean
  optional?: boolean
}

export type OrchestraActionValues = Record<string, string>

export function orchestraActionCopy(request: OrchestraActionRequest): {
  title: string
  description: string
  fields: OrchestraActionField[]
} {
  switch (request.kind) {
    case 'run':
      return {
        title: 'Create server run',
        description:
          'Create an orchestration run bound to the selected coordinator terminal. Does not start workers automatically.',
        fields: [
          {
            name: 'objective',
            label: 'Objective',
            placeholder: 'Describe the goal of this orchestration run…',
            multiline: true,
          },
        ],
      }
    case 'task':
      return {
        title: 'Add task',
        description:
          'Add a task to this run. It becomes ready once all dependencies are completed.',
        fields: [
          {
            name: 'title',
            label: 'Task title',
            placeholder: 'e.g. Implement API endpoint',
          },
          {
            name: 'spec',
            label: 'Task instructions (spec)',
            placeholder: 'Detailed instructions for the worker agent…',
            multiline: true,
          },
          {
            name: 'deps',
            label: 'Dependency task IDs',
            hint: 'Separate task IDs with commas or newlines. Leave blank for none.',
            placeholder: 'task_1, task_2',
            multiline: true,
            optional: true,
          },
        ],
      }
    case 'message':
      return {
        title: 'Send intervention',
        description:
          'Send a high-priority status message to a single worker or session. Sending does not guarantee immediate processing.',
        fields: [
          {
            name: 'to',
            label: 'Recipient address',
            hint: 'Exact terminal handle, Nexora session address, or dispatch address. @ broadcasts are not supported.',
            placeholder: 'term_abc123',
          },
          {
            name: 'subject',
            label: 'Subject',
            placeholder: 'e.g. Course correction',
          },
          {
            name: 'body',
            label: 'Message body',
            placeholder: 'Instructions or context for the agent…',
            multiline: true,
          },
        ],
      }
    case 'dispatch':
      return {
        title: 'Dispatch task',
        description: `Send "${request.taskTitle}" to the target agent. Execution starts immediately.`,
        fields: [
          {
            name: 'to',
            label: 'Target agent handle',
            hint: 'Exact terminal handle or Nexora session address (must not be the active coordinator).',
            placeholder: 'term_worker_1',
          },
        ],
      }
    case 'gate':
      return {
        title: 'Resolve decision gate',
        description: `${request.question}\nSubmitting records your decision and unblocks the waiting task.`,
        fields: [
          {
            name: 'resolution',
            label: 'Resolution',
            placeholder: 'Choose a suggested option or enter your decision…',
            multiline: true,
          },
        ],
      }
  }
}

export function buildOrchestraMutation(
  request: OrchestraActionRequest,
  values: OrchestraActionValues,
  scope: { runId: string | null; coordinator: string }
): { ok: true; draft: OrchestraMutationDraft } | { ok: false; error: string; field?: string } {
  const from = scope.coordinator.trim()
  const run = scope.runId?.trim() ?? ''

  if (!from || from.startsWith('@')) {
    return {
      ok: false,
      error: 'Select a live coordinator terminal handle before executing write actions.',
    }
  }
  if (request.kind !== 'run' && !run) {
    return {
      ok: false,
      error: 'Select an active server run first.',
    }
  }

  const copy = orchestraActionCopy(request)
  const input: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) {
    input[k] = v.trim()
  }

  const missing = copy.fields.find((f) => !f.optional && !input[f.name])
  if (missing) {
    return {
      ok: false,
      error: `Enter ${missing.label}.`,
      field: missing.name,
    }
  }

  if (request.kind === 'dispatch' || request.kind === 'message') {
    if (input.to.startsWith('@') || /\s/.test(input.to)) {
      return {
        ok: false,
        error: 'Enter one exact recipient address without spaces. Broadcasts (@) are not supported.',
        field: 'to',
      }
    }
    if (request.kind === 'dispatch' && input.to === from) {
      return {
        ok: false,
        error: 'Cannot dispatch a task to the current coordinator terminal.',
        field: 'to',
      }
    }
  }

  const base = { label: copy.title, description: copy.description, request }

  switch (request.kind) {
    case 'run':
      return {
        ok: true,
        draft: {
          ...base,
          method: 'orchestration.runCreate',
          params: { objective: input.objective, from },
        },
      }
    case 'task': {
      const deps = [
        ...new Set(
          (input.deps ?? '')
            .split(/[,\n]/)
            .map((id) => id.trim())
            .filter(Boolean)
        ),
      ]
      if (deps.some((id) => /[\s[\]"]/.test(id))) {
        return {
          ok: false,
          error: 'Dependency task IDs must be separated by commas or newlines.',
          field: 'deps',
        }
      }
      return {
        ok: true,
        draft: {
          ...base,
          method: 'orchestration.taskCreate',
          params: {
            taskTitle: input.title,
            spec: input.spec,
            deps: JSON.stringify(deps),
            callerTerminalHandle: from,
            run,
          },
        },
      }
    }
    case 'message':
      return {
        ok: true,
        draft: {
          ...base,
          method: 'orchestration.send',
          params: {
            to: input.to,
            subject: input.subject,
            body: input.body,
            type: 'status',
            priority: 'high',
            from,
            run,
          },
        },
      }
    case 'dispatch':
      return {
        ok: true,
        draft: {
          ...base,
          method: 'orchestration.dispatch',
          params: { task: request.taskId, to: input.to, inject: true, from, run },
        },
      }
    case 'gate':
      return {
        ok: true,
        draft: {
          ...base,
          method: 'orchestration.gateResolve',
          params: { id: request.gateId, resolution: input.resolution, from, run },
        },
      }
  }
}
