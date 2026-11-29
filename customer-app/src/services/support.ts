import { api } from "../lib/api";
import type { Ticket, TicketDetail } from "../types";
import { ENDPOINTS } from "./endpoints";

/** Customer support tickets. */
export const supportService = {
  listTickets() {
    return api.get<Ticket[]>(ENDPOINTS.support.tickets);
  },
  createTicket(subject: string, body: string) {
    return api.post<Ticket>(ENDPOINTS.support.tickets, { subject, body });
  },
  getTicket(id: string) {
    return api.get<TicketDetail>(ENDPOINTS.support.ticket(id));
  },
  reply(id: string, body: string) {
    return api.post<TicketDetail>(ENDPOINTS.support.reply(id), { body });
  },
};
