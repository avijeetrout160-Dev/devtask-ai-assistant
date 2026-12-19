export interface Ticket {
  id: string;
  title: string;
  status: "open" | "closed";
}

export function createTicket(id: string, title: string): Ticket {
  if (!id.trim() || !title.trim()) throw new Error("Ticket fields are required.");
  return { id: id.trim(), title: title.trim(), status: "open" };
}
