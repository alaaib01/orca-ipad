import React from 'react'
import { Cpu, Link2, Server } from 'lucide-react'
import { BUNDLED_HELPER_VERSION, HELPER_REL_PATH } from '@/rpc/aiSetupHelper'
import { Badge, Button } from '@/components/ui'
import { useAgentSetupStore } from './useAgentSetupStore'
import { Card, ConfirmButton } from './parts'

export function HelperTab() {
  const status = useAgentSetupStore((s) => s.status)
  const deploy = useAgentSetupStore((s) => s.deploy)
  const target = useAgentSetupStore((s) => s.target)
  const call = useAgentSetupStore((s) => s.call)
  const refresh = useAgentSetupStore((s) => s.refresh)
  const redeploy = useAgentSetupStore((s) => s.redeploy)
  const [busy, setBusy] = React.useState(false)
  if (!status || !target) return null
  const service = status.service

  const serviceAction = async (action: 'install' | 'uninstall') => {
    setBusy(true)
    try {
      await call('service', { action })
      await refresh({ quiet: true })
    } catch {
      // Banner shows the error.
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Host helper" icon={<Cpu className="w-3.5 h-3.5" />}>
        <dl className="grid grid-cols-[140px_1fr] gap-y-1.5 text-xs">
          <dt className="text-muted-foreground">Deployed at</dt>
          <dd className="font-mono truncate">{`${target.root}/${HELPER_REL_PATH}`}</dd>
          <dt className="text-muted-foreground">Version</dt>
          <dd>
            {deploy?.remoteVersion ?? '—'} (app ships {BUNDLED_HELPER_VERSION}){' '}
            {deploy?.upToDate ? <Badge variant="success">up to date</Badge> : <Badge variant="warning">differs</Badge>}
          </dd>
          <dt className="text-muted-foreground">Runs as</dt>
          <dd>
            {status.user} · Python {status.python} · {status.platform}
          </dd>
          <dt className="text-muted-foreground">Mailbox</dt>
          <dd className="font-mono truncate">{target.root}/.orca-app/ (excluded from Git)</dd>
        </dl>
        <p className="text-[11px] text-muted-foreground">
          The app writes the helper to the host when it is missing or outdated and talks to it through the mailbox folder. Without the
          service, each request opens a short-lived host terminal in this checkout that runs one request and exits.
        </p>
        <Button size="xs" variant="outline" onClick={() => void redeploy()}>
          Redeploy helper
        </Button>
      </Card>

      <Card title="Background service" icon={<Server className="w-3.5 h-3.5" />}>
        <div className="flex items-center gap-2 text-xs">
          <Badge variant={service.running ? 'success' : 'neutral'}>{service.running ? 'running' : 'not running'}</Badge>
          <Badge variant="outline">{service.kind}</Badge>
          {service.installed ? <Badge variant="outline">installed</Badge> : null}
          {service.running && service.version && service.version !== BUNDLED_HELPER_VERSION ? (
            <Badge variant="warning">running {service.version}: reinstall to update</Badge>
          ) : null}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Optional. A launchd agent (macOS) or systemd user unit (Linux) keeps the helper polling the mailbox: requests answer in well under
          a second and no host terminals open. It runs as your user and only serves this checkout.
        </p>
        <div className="flex gap-2">
          <Button size="xs" variant="primary" loading={busy} onClick={() => void serviceAction('install')}>
            {service.installed ? 'Reinstall service' : 'Install service'}
          </Button>
          <ConfirmButton label="Remove service" confirmLabel="Stop and remove" disabled={!service.installed || busy} onConfirm={() => void serviceAction('uninstall')} />
        </div>
      </Card>

      <Card title="Installed source" icon={<Link2 className="w-3.5 h-3.5" />} className="lg:col-span-2">
        <p className="text-xs">
          <code>~/.local/share/ai-setup/source</code> → <code>{status.sourceLink ?? '(not set)'}</code>{' '}
          {status.isActiveSource ? <Badge variant="success">this checkout</Badge> : <Badge variant="warning">not this checkout</Badge>}
        </p>
        <p className="text-[11px] text-muted-foreground">
          Orca&apos;s Skills &amp; Context page and the installed tools find ai-setup through this link; setup.sh sets it on install. Point it here to
          make this checkout (for example a draft worktree) the one Orca reads.
        </p>
        <ConfirmButton
          label="Use this checkout as the installed source"
          confirmLabel="Relink source"
          variant="primary"
          disabled={status.isActiveSource}
          onConfirm={() => void call('source.activate').then(() => refresh({ quiet: true })).catch(() => undefined)}
        />
      </Card>
    </div>
  )
}
