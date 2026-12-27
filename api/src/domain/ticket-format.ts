/**
 * Formatação de referência do chamado usada em logs e notificações.
 *
 * Fica no domínio para que `notification-service` e `ticket-service` possam
 * usá-la sem um depender do outro (quebra o ciclo de import — invariante G9).
 */
export function formatTicketRef(ticket: { id: string; title: string }) {
  return `#${ticket.id.slice(0, 8)} (${ticket.title})`
}
