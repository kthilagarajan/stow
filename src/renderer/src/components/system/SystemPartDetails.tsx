import type { SystemPart } from '@shared/types'
import { Lock } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { BIN } from '@/lib/bin'
import { formatBytes } from '@/lib/format'

// The details pane for one part of System Data: what it is, and what clears it.
export function SystemPartDetails({ part }: { part: SystemPart | null }) {
  if (!part) {
    return (
      <Card className="h-full">
        <CardHeader>
          <h2 className="font-display text-lg tracking-tight">Details</h2>
        </CardHeader>
        <CardContent>
          <p className="text-mist text-sm leading-relaxed">Select a row to read what it is, and what clears it.</p>
        </CardContent>
      </Card>
    )
  }
  return (
    <Card className="h-full">
      <CardHeader>
        <h2 className="font-display text-lg leading-tight tracking-tight">{part.title}</h2>
        <p className="font-mono text-sm">{part.bytes === null ? 'macOS does not share its size' : formatBytes(part.bytes)}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 compact:gap-3">
        {part.path && <p className="text-mist font-mono text-[11px] leading-relaxed break-all">{part.path}</p>}
        <Separator />
        <p className="text-sm leading-relaxed">{part.summary}</p>
        {part.detail && <p className="text-mist text-sm leading-relaxed">{part.detail}</p>}
        <p className="bg-fog/80 text-mist flex items-start gap-2.5 rounded-xl px-3 py-2 text-xs leading-relaxed">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          macOS looks after this itself, so Spaera will not move it to the {BIN}.
        </p>
      </CardContent>
    </Card>
  )
}
