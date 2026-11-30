import { api } from "../lib/api";
import type { Notice, Ticket, TicketDetail } from "../types";
import { ENDPOINTS } from "./endpoints";

/** In-app notifications. */
export const notificationsService = {
  list() {
    return api.get<Notice[]>(ENDPOINTS.notifications.list);
  },
  markAllRead() {
    return api.post(ENDPOINTS.notifications.readAll);
  },
};

/** Partner support tickets. */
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
