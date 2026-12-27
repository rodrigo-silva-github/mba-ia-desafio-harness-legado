import type { TicketStatus } from '../domain/ticket'
import { statusLabels } from '../utils/format'

export default function StatusBadge({ status }: { status: TicketStatus }) {
  return <span className={`badge badge-${status}`}>{statusLabels[status] || status}</span>
}
