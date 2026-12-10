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
      <Card title="ai-setup backend" icon={<Cpu className="w-3.5 h-3.5" />}>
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
          <dt className="text-muted-foreground">Home</dt>
          <dd className="font-mono truncate">{target.root}/ (inbox, outbox, draft, releases, backups)</dd>
        </dl>
        <p className="text-[11px] text-muted-foreground">
          The app writes the backend to the host when it is missing or outdated and talks to it through the inbox and outbox folders.
          Without the service, each request opens a short-lived host terminal that runs one request and exits. The backend keeps
          ai-setup in the agent-store database; the draft and release folders here are rebuilt from it.
        </p>
        <Button size="xs" variant="outline" onClick={() => void redeploy()}>
          Redeploy backend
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
          Optional. A launchd agent (macOS) or systemd user unit (Linux) keeps the backend polling its inbox: requests answer in well under
          a second and no host terminals open. It runs as your user.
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
          {status.store.installedRelease ? <Badge variant="success">release #{status.store.installedRelease}</Badge> : null}
        </p>
        <p className="text-[11px] text-muted-foreground">
          Nexora&apos;s Skills &amp; Context page and the installed tools find ai-setup through this link. A global install points it at the
          installed release&apos;s folder under <code>{target.root}/releases/</code>.
        </p>
      </Card>
    </div>
  )
}
