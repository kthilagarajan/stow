// Low-space alerts for paired machines. The agent reports its free space a few times an hour; the
// window notes a machine once when it drops below the line, and again only after it has climbed back
// clear of it, so a machine hovering at the line does not nag.

export const ALERT_GB_CHOICES = [0, 5, 10, 20, 50] as const
export const DEFAULT_ALERT_GB = 10
const GB = 1024 ** 3

export interface SpaceReport {
  id: string
  name: string
  freeBytes: number | null
}

export function validAlertGb(value: unknown): number {
  return typeof value === 'number' && (ALERT_GB_CHOICES as readonly number[]).includes(value) ? value : DEFAULT_ALERT_GB
}

// Which machines to note now, and the machines already noted afterwards. thresholdGb 0 means off.
export function lowSpaceAlerts(
  machines: SpaceReport[],
  thresholdGb: number,
  warned: ReadonlySet<string>
): { alert: SpaceReport[]; warned: Set<string> } {
  const next = new Set<string>()
  const alert: SpaceReport[] = []
  if (thresholdGb <= 0) return { alert, warned: next }
  const line = thresholdGb * GB
  const clear = line * 1.1
  for (const machine of machines) {
    if (machine.freeBytes == null) {
      if (warned.has(machine.id)) next.add(machine.id)
      continue
    }
    if (machine.freeBytes < line) {
      next.add(machine.id)
      if (!warned.has(machine.id)) alert.push(machine)
    } else if (machine.freeBytes < clear && warned.has(machine.id)) {
      next.add(machine.id)
    }
  }
  return { alert, warned: next }
}
