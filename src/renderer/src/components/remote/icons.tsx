import { Laptop, Monitor, MonitorSmartphone, Server } from 'lucide-react'
import type { RemoteOs } from '@shared/remote/protocol'
import { cn } from '@/lib/utils'

const OS_ICON: Record<RemoteOs, typeof Laptop> = { mac: Laptop, windows: Monitor, linux: Server }

export function OsIcon({ os, className }: { os: RemoteOs; className?: string }) {
  const Icon = OS_ICON[os] ?? MonitorSmartphone
  return <Icon className={cn('text-harbor size-5 shrink-0', className)} aria-hidden />
}

export function LiveDot({ live, className }: { live: boolean; className?: string }) {
  return (
    <span className={cn('relative inline-flex size-2 shrink-0', className)} aria-hidden>
      {live && <span className="bg-kelp/40 absolute inset-0 animate-ping rounded-full motion-reduce:hidden" />}
      <span className={cn('relative size-2 rounded-full', live ? 'bg-kelp' : 'bg-mist/60')} />
    </span>
  )
}
